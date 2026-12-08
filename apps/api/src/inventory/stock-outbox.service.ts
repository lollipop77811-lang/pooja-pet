import {
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  OutboxEventStatus,
  type Prisma,
  StockMovementType,
} from '@prisma/client';
import { type Job, Queue, Worker } from 'bullmq';
import { Decimal } from 'decimal.js';
import { Redis } from 'ioredis';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { PrismaMigrateService } from '../prisma/prisma-migrate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  addQty,
  applyWastageBp,
  computeMovementValuePaise,
  computeWeightedAverageCost,
  costDecimal,
  formatQty,
  formatUnitCost,
  qtyDecimal,
  roundPaise,
} from './inventory-decimal.js';
import { INVENTORY_OUTBOX_EVENT_TYPES } from './stock-outbox.helper.js';

const OUTBOX_QUEUE_NAME = 'inventory-stock-outbox';
const MAX_OUTBOX_ATTEMPTS = 5;

export interface OutboxJobData {
  outboxEventId: string;
  tenantId: string;
}

export interface NotCostedEntry {
  type: 'VARIANT' | 'ADDON';
  orderItemId: string;
  targetId: string;
  name: string;
}

export interface OrderItemDeductionSnapshot {
  orderItemId: string;
  qty: number;
  ingredients: Array<{ ingredientId: string; qtyBase: string }>;
}

export interface ReconciliationMismatch {
  tenantId: string;
  outletId: string;
  ingredientId: string;
  balanceQtyBase: string;
  ledgerSumQtyBase: string;
  differenceQtyBase: string;
}

@Injectable()
export class StockOutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StockOutboxService.name);
  private redisConnection: Redis | null = null;
  private queue: Queue<OutboxJobData> | null = null;
  private worker: Worker<OutboxJobData> | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private reconcileTimer: NodeJS.Timeout | null = null;
  private lastReconcileDateIst: string | null = null;
  private isDispatching = false;
  private workerRunning = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly ownerPrisma: PrismaMigrateService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (process.env.DISABLE_OUTBOX_WORKER !== 'true') {
      await this.startWorker();
    }

    // Nightly reconciliation check at 02:00 IST
    this.reconcileTimer = setInterval(() => {
      const nowIst = new Date(Date.now() + 330 * 60_000);
      const istHour = nowIst.getUTCHours();
      const istDate = nowIst.toISOString().slice(0, 10);
      if (istHour === 2 && this.lastReconcileDateIst !== istDate) {
        this.lastReconcileDateIst = istDate;
        void this.runNightlyReconciliation().catch((err: unknown) => {
          this.logger.error('Nightly stock reconciliation failed', String(err));
        });
      }
    }, 60_000);
    this.reconcileTimer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
    await this.stopWorker();
  }

  isWorkerRunning(): boolean {
    return this.workerRunning;
  }

  async startWorker(): Promise<void> {
    if (this.workerRunning) {
      return;
    }

    const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
    this.redisConnection = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });
    this.redisConnection.on('error', (err) => {
      this.logger.warn(`Outbox Redis warning: ${err.message}`);
    });

    this.queue = new Queue<OutboxJobData>(OUTBOX_QUEUE_NAME, {
      connection: this.redisConnection,
      defaultJobOptions: {
        attempts: MAX_OUTBOX_ATTEMPTS,
        backoff: {
          type: 'exponential',
          delay: 1000,
        },
        removeOnComplete: 200,
        removeOnFail: 200,
      },
    });

    this.worker = new Worker<OutboxJobData>(
      OUTBOX_QUEUE_NAME,
      async (job: Job<OutboxJobData>) => {
        await this.processSingleOutboxEvent(job.data.outboxEventId, job.data.tenantId);
      },
      {
        connection: this.redisConnection,
        concurrency: 1, // Preserve FIFO order
      },
    );

    this.worker.on('failed', (job, err) => {
      if (job) {
        this.logger.warn(
          `Outbox job ${job.id ?? ''} failed (attempt ${job.attemptsMade}): ${err.message}`,
        );
      }
    });

    this.workerRunning = true;

    this.pollTimer = setInterval(() => {
      void this.dispatchPendingEventsToQueue().catch(() => undefined);
    }, 2_000);
    this.pollTimer.unref();

    await this.dispatchPendingEventsToQueue().catch(() => undefined);
  }

  async stopWorker(): Promise<void> {
    this.workerRunning = false;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.worker) {
      await this.worker.close().catch(() => undefined);
      this.worker = null;
    }
    if (this.queue) {
      await this.queue.close().catch(() => undefined);
      this.queue = null;
    }
    if (this.redisConnection) {
      if (
        this.redisConnection.status === 'ready' ||
        this.redisConnection.status === 'connect' ||
        this.redisConnection.status === 'connecting'
      ) {
        await this.redisConnection.quit().catch(() => undefined);
      } else {
        this.redisConnection.disconnect();
      }
      this.redisConnection = null;
    }
  }

  async dispatchPendingEventsToQueue(): Promise<number> {
    if (!this.workerRunning || !this.queue || this.isDispatching) {
      return 0;
    }
    this.isDispatching = true;
    try {
      const pending = await this.ownerPrisma.outboxEvent.findMany({
        where: {
          status: OutboxEventStatus.PENDING,
          type: {
            in: [
              INVENTORY_OUTBOX_EVENT_TYPES.INVOICE_ISSUED,
              INVENTORY_OUTBOX_EVENT_TYPES.CREDIT_NOTE_ISSUED,
            ],
          },
        },
        orderBy: { createdAt: 'asc' },
        take: 100,
        select: { id: true, tenantId: true },
      });

      for (const evt of pending) {
        await this.queue.add(
          'process-outbox-event',
          { outboxEventId: evt.id, tenantId: evt.tenantId },
          { jobId: `outbox-${evt.id}` },
        );
      }
      return pending.length;
    } finally {
      this.isDispatching = false;
    }
  }

  /**
   * Synchronously drains all PENDING inventory outbox events in creation order.
   * Useful for deterministic catch-up after worker restart and integration tests.
   */
  async processPendingOutboxEvents(tenantId?: string): Promise<number> {
    const pending = await this.ownerPrisma.outboxEvent.findMany({
      where: {
        ...(tenantId ? { tenantId } : {}),
        status: OutboxEventStatus.PENDING,
        type: {
          in: [
            INVENTORY_OUTBOX_EVENT_TYPES.INVOICE_ISSUED,
            INVENTORY_OUTBOX_EVENT_TYPES.CREDIT_NOTE_ISSUED,
          ],
        },
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true, tenantId: true },
    });

    let processed = 0;
    for (const evt of pending) {
      try {
        await this.processSingleOutboxEvent(evt.id, evt.tenantId);
        processed += 1;
      } catch {
        // Failure is recorded on the outbox_event row by processSingleOutboxEvent
      }
    }
    return processed;
  }

  async processSingleOutboxEvent(outboxEventId: string, tenantId: string): Promise<void> {
    const event = await this.ownerPrisma.outboxEvent.findFirst({
      where: { id: outboxEventId, tenantId },
    });
    if (!event || event.status === OutboxEventStatus.DONE) {
      return;
    }

    try {
      let resultMeta: Record<string, unknown> = {};
      if (event.type === INVENTORY_OUTBOX_EVENT_TYPES.INVOICE_ISSUED) {
        const payload = event.payload as { invoiceId?: string };
        if (!payload.invoiceId) {
          throw new Error('Missing invoiceId in INVOICE_ISSUED outbox payload');
        }
        resultMeta = await this.handleInvoiceIssued(tenantId, payload.invoiceId);
      } else if (event.type === INVENTORY_OUTBOX_EVENT_TYPES.CREDIT_NOTE_ISSUED) {
        const payload = event.payload as { creditNoteId?: string };
        if (!payload.creditNoteId) {
          throw new Error('Missing creditNoteId in CREDIT_NOTE_ISSUED outbox payload');
        }
        resultMeta = await this.handleCreditNoteIssued(tenantId, payload.creditNoteId);
      } else {
        return;
      }

      const existingPayload =
        event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
          ? (event.payload as Record<string, unknown>)
          : {};

      await this.ownerPrisma.outboxEvent.update({
        where: { id: event.id },
        data: {
          status: OutboxEventStatus.DONE,
          processedAt: new Date(),
          lastError: null,
          attempts: event.attempts + 1,
          payload: {
            ...existingPayload,
            ...resultMeta,
          } as unknown as Prisma.InputJsonValue,
        },
      });
    } catch (err) {
      const nextAttempts = event.attempts + 1;
      const message = err instanceof Error ? err.message : String(err);
      await this.ownerPrisma.outboxEvent.update({
        where: { id: event.id },
        data: {
          attempts: nextAttempts,
          lastError: message,
          ...(nextAttempts >= MAX_OUTBOX_ATTEMPTS
            ? { status: OutboxEventStatus.FAILED }
            : {}),
        },
      });
      throw err;
    }
  }

  async listOutboxEvents(
    user: AuthenticatedUser,
    status?: OutboxEventStatus,
  ) {
    return this.prisma.withTenant(user.tenantId, (tx) =>
      tx.outboxEvent.findMany({
        where: {
          tenantId: user.tenantId,
          type: {
            in: [
              INVENTORY_OUTBOX_EVENT_TYPES.INVOICE_ISSUED,
              INVENTORY_OUTBOX_EVENT_TYPES.CREDIT_NOTE_ISSUED,
            ],
          },
          ...(status ? { status } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
    );
  }

  async retryOutboxEvent(user: AuthenticatedUser, eventId: string) {
    const updated = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.outboxEvent.findFirst({
        where: { id: eventId, tenantId: user.tenantId },
      });
      if (!existing) {
        throw new NotFoundException('Outbox event not found');
      }
      return tx.outboxEvent.update({
        where: { id: existing.id },
        data: {
          status: OutboxEventStatus.PENDING,
          attempts: 0,
          lastError: null,
          processedAt: null,
        },
      });
    });

    await this.processSingleOutboxEvent(updated.id, user.tenantId).catch(() => undefined);

    return this.prisma.withTenant(user.tenantId, (tx) =>
      tx.outboxEvent.findUniqueOrThrow({ where: { id: updated.id } }),
    );
  }

  async runNightlyReconciliation(): Promise<{
    checkedCount: number;
    mismatches: ReconciliationMismatch[];
  }> {
    const [balances, movementSums] = await Promise.all([
      this.ownerPrisma.stockBalance.findMany({
        select: {
          tenantId: true,
          outletId: true,
          ingredientId: true,
          qtyBase: true,
        },
      }),
      this.ownerPrisma.stockMovement.groupBy({
        by: ['tenantId', 'outletId', 'ingredientId'],
        _sum: { qtyBase: true },
      }),
    ]);

    const balanceMap = new Map(
      balances.map((b) => [
        `${b.tenantId}:${b.outletId}:${b.ingredientId}`,
        qtyDecimal(b.qtyBase.toString()),
      ]),
    );
    const sumMap = new Map(
      movementSums.map((m) => [
        `${m.tenantId}:${m.outletId}:${m.ingredientId}`,
        qtyDecimal(m._sum.qtyBase?.toString() ?? '0'),
      ]),
    );

    const allKeys = new Set([...balanceMap.keys(), ...sumMap.keys()]);
    const mismatches: ReconciliationMismatch[] = [];

    for (const key of allKeys) {
      const [tenantId, outletId, ingredientId] = key.split(':');
      const bal = balanceMap.get(key) ?? qtyDecimal(0);
      const sum = sumMap.get(key) ?? qtyDecimal(0);
      const diff = bal.minus(sum).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
      if (!diff.isZero()) {
        mismatches.push({
          tenantId,
          outletId,
          ingredientId,
          balanceQtyBase: formatQty(bal),
          ledgerSumQtyBase: formatQty(sum),
          differenceQtyBase: formatQty(diff),
        });
      }
    }

    if (mismatches.length > 0) {
      this.reportReconciliationToSentry(mismatches);
    }

    return { checkedCount: allKeys.size, mismatches };
  }

  private reportReconciliationToSentry(mismatches: ReconciliationMismatch[]): void {
    const message = `Stock reconciliation detected ${mismatches.length} mismatch(es)`;
    this.logger.error(message, JSON.stringify(mismatches));
    if (process.env.SENTRY_DSN) {
      // Structured hook for Sentry transport when SENTRY_DSN is configured
      this.logger.error(`[Sentry] ${message}`, JSON.stringify(mismatches));
    }
  }

  private async handleInvoiceIssued(
    tenantId: string,
    invoiceId: string,
  ): Promise<Record<string, unknown>> {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: { id: invoiceId, tenantId },
        include: {
          order: {
            include: {
              items: {
                where: { status: 'ACTIVE' },
                orderBy: { sortOrder: 'asc' },
              },
            },
          },
        },
      });
      if (!invoice) {
        throw new Error(`Invoice ${invoiceId} not found`);
      }

      const activeItems = invoice.order.items;
      const variantIds = Array.from(new Set(activeItems.map((i) => i.variantId)));
      const addonIds = Array.from(
        new Set(
          activeItems.flatMap((i) =>
            this.extractAddonSnapshots(i.addons).map((a) => a.id),
          ),
        ),
      );

      const [variantRecipes, addonRecipes] = await Promise.all([
        variantIds.length > 0
          ? tx.recipe.findMany({
              where: { tenantId, variantId: { in: variantIds } },
              include: { lines: true },
            })
          : Promise.resolve([]),
        addonIds.length > 0
          ? tx.recipe.findMany({
              where: { tenantId, addonId: { in: addonIds } },
              include: { lines: true },
            })
          : Promise.resolve([]),
      ]);

      const variantRecipeMap = new Map(
        variantRecipes.map((r) => [r.variantId as string, r]),
      );
      const addonRecipeMap = new Map(
        addonRecipes.map((r) => [r.addonId as string, r]),
      );

      const notCosted: NotCostedEntry[] = [];
      const orderItemSnapshots: OrderItemDeductionSnapshot[] = [];
      const ingredientTotals = new Map<string, Decimal>();

      for (const item of activeItems) {
        const itemIngredientTotals = new Map<string, Decimal>();
        const vRecipe = variantRecipeMap.get(item.variantId);
        if (!vRecipe || vRecipe.lines.length === 0) {
          notCosted.push({
            type: 'VARIANT',
            orderItemId: item.id,
            targetId: item.variantId,
            name: `${item.itemName} (${item.variantName})`,
          });
        } else {
          for (const line of vRecipe.lines) {
            const perPortion = applyWastageBp(line.qtyBase.toString(), line.wastageBp);
            const totalForLine = perPortion
              .times(item.qty)
              .toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
            itemIngredientTotals.set(
              line.ingredientId,
              (itemIngredientTotals.get(line.ingredientId) ?? new Decimal(0)).plus(totalForLine),
            );
            ingredientTotals.set(
              line.ingredientId,
              (ingredientTotals.get(line.ingredientId) ?? new Decimal(0)).plus(totalForLine),
            );
          }
        }

        const addons = this.extractAddonSnapshots(item.addons);
        for (const addon of addons) {
          const aRecipe = addonRecipeMap.get(addon.id);
          if (!aRecipe || aRecipe.lines.length === 0) {
            notCosted.push({
              type: 'ADDON',
              orderItemId: item.id,
              targetId: addon.id,
              name: addon.name,
            });
          } else {
            for (const line of aRecipe.lines) {
              const perPortion = applyWastageBp(line.qtyBase.toString(), line.wastageBp);
              const totalForLine = perPortion
                .times(item.qty)
                .toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
              itemIngredientTotals.set(
                line.ingredientId,
                (itemIngredientTotals.get(line.ingredientId) ?? new Decimal(0)).plus(totalForLine),
              );
              ingredientTotals.set(
                line.ingredientId,
                (ingredientTotals.get(line.ingredientId) ?? new Decimal(0)).plus(totalForLine),
              );
            }
          }
        }

        orderItemSnapshots.push({
          orderItemId: item.id,
          qty: item.qty,
          ingredients: Array.from(itemIngredientTotals.entries()).map(([ingredientId, q]) => ({
            ingredientId,
            qtyBase: formatQty(q),
          })),
        });
      }

      let movementsCreated = 0;
      for (const [ingredientId, deductDec] of ingredientTotals.entries()) {
        if (deductDec.lte(0)) continue;

        const existingMovement = await tx.stockMovement.findUnique({
          where: {
            referenceType_referenceId_ingredientId_type: {
              referenceType: 'INVOICE',
              referenceId: invoice.id,
              ingredientId,
              type: StockMovementType.SALE,
            },
          },
        });
        if (existingMovement) {
          continue;
        }

        const bal = await tx.stockBalance.findUnique({
          where: {
            outletId_ingredientId: {
              outletId: invoice.outletId,
              ingredientId,
            },
          },
        });

        const avgCost = bal ? costDecimal(bal.avgCostPaise.toString()) : costDecimal(0);
        const movementQty = qtyDecimal(deductDec).neg();
        const movementValuePaise = computeMovementValuePaise(movementQty, avgCost);

        await tx.stockMovement.create({
          data: {
            tenantId,
            outletId: invoice.outletId,
            ingredientId,
            type: StockMovementType.SALE,
            qtyBase: formatQty(movementQty),
            unitCostPaise: formatUnitCost(avgCost),
            valuePaise: movementValuePaise,
            referenceType: 'INVOICE',
            referenceId: invoice.id,
            businessDate: invoice.businessDate,
            reason: JSON.stringify({
              invoiceNumber: invoice.invoiceNumber,
              deductedQtyBase: formatQty(deductDec),
            }),
            createdBy: invoice.order.createdBy,
          },
        });

        const newQty = addQty(bal?.qtyBase.toString() ?? '0', movementQty);
        const newValuePaise = roundPaise(newQty.times(avgCost));

        await tx.stockBalance.upsert({
          where: {
            outletId_ingredientId: {
              outletId: invoice.outletId,
              ingredientId,
            },
          },
          update: {
            qtyBase: formatQty(newQty),
            valuePaise: newValuePaise,
          },
          create: {
            tenantId,
            outletId: invoice.outletId,
            ingredientId,
            qtyBase: formatQty(newQty),
            avgCostPaise: formatUnitCost(avgCost),
            valuePaise: newValuePaise,
          },
        });
        movementsCreated += 1;
      }

      return {
        notCosted,
        orderItemSnapshots,
        movementsCreated,
      };
    });
  }

  private async handleCreditNoteIssued(
    tenantId: string,
    creditNoteId: string,
  ): Promise<Record<string, unknown>> {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const creditNote = await tx.creditNote.findFirst({
        where: { id: creditNoteId, tenantId },
        include: {
          invoice: {
            include: {
              order: {
                include: { items: true },
              },
            },
          },
        },
      });
      if (!creditNote) {
        throw new Error(`CreditNote ${creditNoteId} not found`);
      }

      const [originalSaleMovements, originalInvoiceOutbox] = await Promise.all([
        tx.stockMovement.findMany({
          where: {
            tenantId,
            referenceType: 'INVOICE',
            referenceId: creditNote.invoiceId,
            type: StockMovementType.SALE,
          },
        }),
        tx.outboxEvent.findFirst({
          where: {
            tenantId,
            type: INVENTORY_OUTBOX_EVENT_TYPES.INVOICE_ISSUED,
            status: OutboxEventStatus.DONE,
            payload: { path: ['invoiceId'], equals: creditNote.invoiceId },
          },
        }),
      ]);

      const originalCostMap = new Map(
        originalSaleMovements.map((m) => [m.ingredientId, costDecimal(m.unitCostPaise.toString())]),
      );

      const snapshotList =
        originalInvoiceOutbox &&
        typeof originalInvoiceOutbox.payload === 'object' &&
        originalInvoiceOutbox.payload !== null &&
        !Array.isArray(originalInvoiceOutbox.payload) &&
        Array.isArray(
          (originalInvoiceOutbox.payload as { orderItemSnapshots?: unknown }).orderItemSnapshots,
        )
          ? ((originalInvoiceOutbox.payload as unknown as {
              orderItemSnapshots: OrderItemDeductionSnapshot[];
            }).orderItemSnapshots)
          : [];
      const snapshotByOrderItem = new Map(
        snapshotList.map((s) => [s.orderItemId, s]),
      );

      const orderItemById = new Map(
        creditNote.invoice.order.items.map((i) => [i.id, i]),
      );

      const cnLines = Array.isArray(creditNote.lines)
        ? (creditNote.lines as Array<{
            orderItemId?: string;
            qty?: number;
            addons?: unknown;
          }>)
        : [];

      const reversalTotals = new Map<string, Decimal>();

      for (const cnLine of cnLines) {
        const creditedQty = typeof cnLine.qty === 'number' ? cnLine.qty : 0;
        if (creditedQty <= 0) continue;

        const snap = cnLine.orderItemId
          ? snapshotByOrderItem.get(cnLine.orderItemId)
          : undefined;
        if (snap && snap.qty > 0) {
          const ratio = new Decimal(creditedQty).div(snap.qty);
          for (const ing of snap.ingredients) {
            const revQty = new Decimal(ing.qtyBase)
              .times(ratio)
              .toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
            reversalTotals.set(
              ing.ingredientId,
              (reversalTotals.get(ing.ingredientId) ?? new Decimal(0)).plus(revQty),
            );
          }
          continue;
        }

        // Fallback if no snapshot exists: compute from current recipe for the orderItem
        const orderItem = cnLine.orderItemId
          ? orderItemById.get(cnLine.orderItemId)
          : undefined;
        if (!orderItem) continue;

        const vRecipe = await tx.recipe.findFirst({
          where: { tenantId, variantId: orderItem.variantId },
          include: { lines: true },
        });
        if (vRecipe) {
          for (const line of vRecipe.lines) {
            const q = applyWastageBp(line.qtyBase.toString(), line.wastageBp)
              .times(creditedQty)
              .toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
            reversalTotals.set(
              line.ingredientId,
              (reversalTotals.get(line.ingredientId) ?? new Decimal(0)).plus(q),
            );
          }
        }
        const addons = this.extractAddonSnapshots(cnLine.addons ?? orderItem.addons);
        for (const addon of addons) {
          const aRecipe = await tx.recipe.findFirst({
            where: { tenantId, addonId: addon.id },
            include: { lines: true },
          });
          if (aRecipe) {
            for (const line of aRecipe.lines) {
              const q = applyWastageBp(line.qtyBase.toString(), line.wastageBp)
                .times(creditedQty)
                .toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
              reversalTotals.set(
                line.ingredientId,
                (reversalTotals.get(line.ingredientId) ?? new Decimal(0)).plus(q),
              );
            }
          }
        }
      }

      let movementsCreated = 0;
      for (const [ingredientId, reversalDec] of reversalTotals.entries()) {
        if (reversalDec.lte(0)) continue;

        const existingMovement = await tx.stockMovement.findUnique({
          where: {
            referenceType_referenceId_ingredientId_type: {
              referenceType: 'CREDIT_NOTE',
              referenceId: creditNote.id,
              ingredientId,
              type: StockMovementType.SALE_REVERSAL,
            },
          },
        });
        if (existingMovement) {
          continue;
        }

        const bal = await tx.stockBalance.findUnique({
          where: {
            outletId_ingredientId: {
              outletId: creditNote.outletId,
              ingredientId,
            },
          },
        });

        const unitCost =
          originalCostMap.get(ingredientId) ??
          (bal ? costDecimal(bal.avgCostPaise.toString()) : costDecimal(0));
        const movementQty = qtyDecimal(reversalDec);
        const movementValuePaise = computeMovementValuePaise(movementQty, unitCost);

        await tx.stockMovement.create({
          data: {
            tenantId,
            outletId: creditNote.outletId,
            ingredientId,
            type: StockMovementType.SALE_REVERSAL,
            qtyBase: formatQty(movementQty),
            unitCostPaise: formatUnitCost(unitCost),
            valuePaise: movementValuePaise,
            referenceType: 'CREDIT_NOTE',
            referenceId: creditNote.id,
            businessDate: creditNote.businessDate,
            reason: JSON.stringify({
              creditNoteNumber: creditNote.number,
              invoiceId: creditNote.invoiceId,
              reversedQtyBase: formatQty(movementQty),
            }),
            createdBy: creditNote.createdBy,
          },
        });

        const updated = computeWeightedAverageCost({
          currentQtyBase: bal?.qtyBase.toString() ?? '0',
          currentAvgCostPaise: bal?.avgCostPaise.toString() ?? formatUnitCost(unitCost),
          addedQtyBase: movementQty,
          addedTotalCostPaise: movementValuePaise,
        });

        await tx.stockBalance.upsert({
          where: {
            outletId_ingredientId: {
              outletId: creditNote.outletId,
              ingredientId,
            },
          },
          update: {
            qtyBase: updated.newQtyBase,
            avgCostPaise: updated.newAvgCostPaise,
            valuePaise: updated.newValuePaise,
          },
          create: {
            tenantId,
            outletId: creditNote.outletId,
            ingredientId,
            qtyBase: updated.newQtyBase,
            avgCostPaise: updated.newAvgCostPaise,
            valuePaise: updated.newValuePaise,
          },
        });
        movementsCreated += 1;
      }

      return { movementsCreated };
    });
  }

  private extractAddonSnapshots(raw: unknown): Array<{ id: string; name: string }> {
    if (!Array.isArray(raw)) return [];
    const result: Array<{ id: string; name: string }> = [];
    for (const item of raw) {
      if (item && typeof item === 'object' && 'id' in item && typeof item.id === 'string') {
        result.push({
          id: item.id,
          name: 'name' in item && typeof item.name === 'string' ? item.name : '',
        });
      }
    }
    return result;
  }
}
