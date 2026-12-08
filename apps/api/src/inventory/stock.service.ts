import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  type IngredientBaseUnit,
  OutboxEventStatus,
  type Prisma,
  PurchaseStatus,
  StockCountStatus,
  type StockMovement,
  StockMovementType,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { randomUUID } from 'crypto';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { computeBusinessDate } from '../orders/orders.service.js';
import { DEFAULT_OUTLET_SETTINGS } from '../outlets/dto/outlet.dto.js';
import { PrismaMigrateService } from '../prisma/prisma-migrate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateAdjustmentDto,
  CreateOpeningStockDto,
  CreatePurchaseDto,
  CreateStockCountDto,
  CreateWastageDto,
  ListPurchasesQueryDto,
  ListStockMovementsQueryDto,
  PurchaseLineInputDto,
  UpdatePurchaseDto,
  UpdateStockCountDto,
} from './dto/inventory.dto.js';
import {
  convertToBaseQty,
  costDecimal,
  formatQty,
  formatUnitCost,
  qtyDecimal,
  roundPaise,
} from './inventory-decimal.js';

function formatFriendlyUnit(
  qtyBaseStr: string,
  baseUnit: IngredientBaseUnit,
): { friendlyQty: string; friendlyUnit: string } {
  const q = new Decimal(qtyBaseStr);
  const abs = q.abs();
  if (baseUnit === 'G' && abs.gte(1000)) {
    return {
      friendlyQty: q.div(1000).toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toString(),
      friendlyUnit: 'kg',
    };
  }
  if (baseUnit === 'ML' && abs.gte(1000)) {
    return {
      friendlyQty: q.div(1000).toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toString(),
      friendlyUnit: 'litre',
    };
  }
  return {
    friendlyQty: q.toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toString(),
    friendlyUnit: baseUnit.toLowerCase(),
  };
}

@Injectable()
export class StockService implements OnModuleInit, OnModuleDestroy {
  private dailyAlertTimer: NodeJS.Timeout | null = null;
  private lastAlertDateIst: string | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly ownerPrisma: PrismaMigrateService,
    private readonly auditService: AuditService,
  ) {}

  onModuleInit(): void {
    // Check every minute if it is 09:00 IST and daily low-stock notifications haven't run today
    this.dailyAlertTimer = setInterval(() => {
      const nowIst = new Date(Date.now() + 330 * 60_000);
      const istHour = nowIst.getUTCHours();
      const istDate = nowIst.toISOString().slice(0, 10);
      if (istHour === 9 && this.lastAlertDateIst !== istDate) {
        this.lastAlertDateIst = istDate;
        void this.runDailyLowStockNotifications(istDate).catch(() => undefined);
      }
    }, 60_000);
    this.dailyAlertTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.dailyAlertTimer) {
      clearInterval(this.dailyAlertTimer);
      this.dailyAlertTimer = null;
    }
  }

  async listPurchases(user: AuthenticatedUser, query: ListPurchasesQueryDto) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, query.outletId);
      return tx.purchase.findMany({
        where: {
          tenantId: user.tenantId,
          outletId: query.outletId,
          ...(query.status ? { status: query.status } : {}),
        },
        include: {
          supplier: { select: { id: true, name: true } },
          lines: {
            include: {
              ingredient: { select: { id: true, name: true, baseUnit: true } },
              unit: { select: { id: true, name: true, factor: true } },
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }],
      });
    });
  }

  async getPurchase(user: AuthenticatedUser, id: string) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const purchase = await tx.purchase.findFirst({
        where: { id, tenantId: user.tenantId },
        include: {
          supplier: true,
          lines: {
            include: {
              ingredient: { select: { id: true, name: true, baseUnit: true } },
              unit: { select: { id: true, name: true, factor: true } },
            },
          },
        },
      });
      if (!purchase) throw new NotFoundException('Purchase not found');
      await this.assertOutletAccess(tx, user, purchase.outletId);
      return purchase;
    });
  }

  async createPurchase(
    user: AuthenticatedUser,
    dto: CreatePurchaseDto,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const outlet = await this.assertOutletAccess(tx, user, dto.outletId);
      const supplier = await tx.supplier.findFirst({
        where: { id: dto.supplierId, tenantId: user.tenantId, archivedAt: null },
      });
      if (!supplier) throw new NotFoundException('Supplier not found');

      const prepared = await this.preparePurchaseLines(tx, user.tenantId, dto.lines);
      const otherChargesPaise = dto.otherChargesPaise ?? 0;
      const subtotalPaise = prepared.reduce((s, l) => s + l.lineSubtotalPaise, 0);
      const taxPaise = prepared.reduce((s, l) => s + l.lineTaxPaise, 0);
      const totalPaise = subtotalPaise + taxPaise + otherChargesPaise;

      const startHour = this.parseBusinessDayStartHour(outlet.settings);
      const businessDate = computeBusinessDate(new Date(), startHour);

      const created = await tx.purchase.create({
        data: {
          tenantId: user.tenantId,
          outletId: outlet.id,
          supplierId: supplier.id,
          invoiceNo: dto.invoiceNo.trim(),
          invoiceDate: dto.invoiceDate,
          businessDate,
          status: PurchaseStatus.DRAFT,
          subtotalPaise,
          taxPaise,
          otherChargesPaise,
          totalPaise,
          notes: dto.notes?.trim() || null,
          createdBy: user.userId,
          lines: {
            create: prepared.map((l) => ({
              ingredientId: l.ingredientId,
              unitId: l.unitId,
              qty: l.qty,
              qtyBase: l.qtyBase,
              unitPricePaise: l.unitPricePaise,
              taxRateBp: l.taxRateBp,
              lineTotalPaise: l.lineTotalPaise,
            })),
          },
        },
        include: { lines: true },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'PURCHASE_DRAFT_CREATED',
        entityType: 'purchase',
        entityId: created.id,
        metadata: { outletId: outlet.id, totalPaise },
        ip,
        tx,
      });

      return created;
    });
  }

  async updatePurchase(
    user: AuthenticatedUser,
    id: string,
    dto: UpdatePurchaseDto,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.purchase.findFirst({
        where: { id, tenantId: user.tenantId },
        include: { lines: true },
      });
      if (!existing) throw new NotFoundException('Purchase not found');
      await this.assertOutletAccess(tx, user, existing.outletId);

      if (existing.status !== PurchaseStatus.DRAFT) {
        throw new ConflictException('Only DRAFT purchases can be updated');
      }

      if (dto.supplierId) {
        const sup = await tx.supplier.findFirst({
          where: { id: dto.supplierId, tenantId: user.tenantId, archivedAt: null },
        });
        if (!sup) throw new NotFoundException('Supplier not found');
      }

      let subtotalPaise = existing.subtotalPaise;
      let taxPaise = existing.taxPaise;
      const otherChargesPaise = dto.otherChargesPaise ?? existing.otherChargesPaise;

      if (dto.lines) {
        const prepared = await this.preparePurchaseLines(tx, user.tenantId, dto.lines);
        subtotalPaise = prepared.reduce((s, l) => s + l.lineSubtotalPaise, 0);
        taxPaise = prepared.reduce((s, l) => s + l.lineTaxPaise, 0);

        await tx.purchaseLine.deleteMany({
          where: { purchaseId: existing.id, tenantId: user.tenantId },
        });
        await tx.purchaseLine.createMany({
          data: prepared.map((l) => ({
            tenantId: user.tenantId,
            purchaseId: existing.id,
            ingredientId: l.ingredientId,
            unitId: l.unitId,
            qty: l.qty,
            qtyBase: l.qtyBase,
            unitPricePaise: l.unitPricePaise,
            taxRateBp: l.taxRateBp,
            lineTotalPaise: l.lineTotalPaise,
          })),
        });
      }

      const totalPaise = subtotalPaise + taxPaise + otherChargesPaise;
      const updated = await tx.purchase.update({
        where: { id: existing.id },
        data: {
          ...(dto.supplierId ? { supplierId: dto.supplierId } : {}),
          ...(dto.invoiceNo ? { invoiceNo: dto.invoiceNo.trim() } : {}),
          ...(dto.invoiceDate ? { invoiceDate: dto.invoiceDate } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
          subtotalPaise,
          taxPaise,
          otherChargesPaise,
          totalPaise,
        },
        include: { lines: true },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'PURCHASE_DRAFT_UPDATED',
        entityType: 'purchase',
        entityId: updated.id,
        metadata: { totalPaise },
        ip,
        tx,
      });

      return updated;
    });
  }

  /**
   * Posts a DRAFT purchase in ONE transaction:
   * - Splits otherChargesPaise proportionally across lines by line subtotal (excl. GST).
   * - Note for CA review: GST paid is recorded in purchase.taxPaise / totalPaise and
   *   excluded from stock cost, as 5%-GST restaurants generally cannot claim ITC.
   * - Creates one PURCHASE stock_movement per line and updates stock_balance WAC.
   */
  async postPurchase(user: AuthenticatedUser, id: string, ip: string) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const purchase = await tx.purchase.findFirst({
        where: { id, tenantId: user.tenantId },
        include: { lines: { orderBy: { createdAt: 'asc' } } },
      });
      if (!purchase) throw new NotFoundException('Purchase not found');
      await this.assertOutletAccess(tx, user, purchase.outletId);

      if (purchase.status !== PurchaseStatus.DRAFT) {
        throw new ConflictException(`Purchase is already ${purchase.status}`);
      }
      if (purchase.lines.length === 0) {
        throw new BadRequestException('Purchase has no lines');
      }

      // Compute each line's pre-tax subtotal = round(qty * unitPricePaise)
      const lineSubtotals = purchase.lines.map((l) =>
        roundPaise(new Decimal(l.qty.toString()).times(l.unitPricePaise)),
      );
      const totalSubtotal = lineSubtotals.reduce((s, v) => s + v, 0);

      // Proportional other charges split across lines
      const otherShares: number[] = [];
      let allocatedOther = 0;
      for (let i = 0; i < purchase.lines.length; i += 1) {
        if (i === purchase.lines.length - 1) {
          otherShares.push(purchase.otherChargesPaise - allocatedOther);
        } else {
          const share =
            totalSubtotal > 0
              ? Math.round((purchase.otherChargesPaise * lineSubtotals[i]) / totalSubtotal)
              : Math.round(purchase.otherChargesPaise / purchase.lines.length);
          otherShares.push(share);
          allocatedOther += share;
        }
      }

      for (let i = 0; i < purchase.lines.length; i += 1) {
        const line = purchase.lines[i];
        const qtyBase = qtyDecimal(line.qtyBase.toString());
        if (qtyBase.lte(0)) {
          throw new BadRequestException('Line qtyBase must be greater than 0');
        }

        // Stock cost excludes GST (CA review note: standard 5% restaurant non-ITC treatment)
        const lineStockCostPaise = lineSubtotals[i] + otherShares[i];
        const unitCost = costDecimal(new Decimal(lineStockCostPaise).div(qtyBase));

        await tx.stockMovement.create({
          data: {
            tenantId: user.tenantId,
            outletId: purchase.outletId,
            ingredientId: line.ingredientId,
            type: StockMovementType.PURCHASE,
            qtyBase: formatQty(qtyBase),
            unitCostPaise: formatUnitCost(unitCost),
            valuePaise: lineStockCostPaise,
            referenceType: 'PURCHASE',
            referenceId: line.id,
            businessDate: purchase.businessDate,
            reason: `Purchase ${purchase.invoiceNo}`,
            createdBy: user.userId,
          },
        });

        await this.applyStockDeltaInTx(tx, {
          tenantId: user.tenantId,
          outletId: purchase.outletId,
          ingredientId: line.ingredientId,
          deltaQtyBase: qtyBase,
          deltaValuePaise: lineStockCostPaise,
          incomingUnitCost: unitCost,
        });
      }

      const posted = await tx.purchase.update({
        where: { id: purchase.id },
        data: {
          status: PurchaseStatus.POSTED,
          postedBy: user.userId,
          postedAt: new Date(),
        },
        include: { lines: true },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'PURCHASE_POSTED',
        entityType: 'purchase',
        entityId: posted.id,
        metadata: {
          outletId: purchase.outletId,
          invoiceNo: purchase.invoiceNo,
          totalPaise: purchase.totalPaise,
        },
        ip,
        tx,
      });

      return posted;
    });
  }

  async cancelPurchase(user: AuthenticatedUser, id: string, ip: string) {
    if (user.role !== 'Owner' && user.role !== 'Manager') {
      throw new ForbiddenException('Only Owner or Manager can cancel a posted purchase');
    }

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const purchase = await tx.purchase.findFirst({
        where: { id, tenantId: user.tenantId },
        include: { lines: true },
      });
      if (!purchase) throw new NotFoundException('Purchase not found');
      await this.assertOutletAccess(tx, user, purchase.outletId);

      if (purchase.status !== PurchaseStatus.POSTED) {
        throw new ConflictException('Only POSTED purchases can be cancelled');
      }

      const lineIds = purchase.lines.map((l) => l.id);
      const origMovements = await tx.stockMovement.findMany({
        where: {
          tenantId: user.tenantId,
          referenceType: 'PURCHASE',
          referenceId: { in: lineIds },
          type: StockMovementType.PURCHASE,
        },
      });

      const warnings: string[] = [];
      for (const mov of origMovements) {
        const revQty = qtyDecimal(mov.qtyBase.toString()).neg();
        const revVal = -mov.valuePaise;

        await tx.stockMovement.create({
          data: {
            tenantId: user.tenantId,
            outletId: purchase.outletId,
            ingredientId: mov.ingredientId,
            type: StockMovementType.ADJUSTMENT,
            qtyBase: formatQty(revQty),
            unitCostPaise: formatUnitCost(mov.unitCostPaise.toString()),
            valuePaise: revVal,
            referenceType: 'PURCHASE_CANCEL',
            referenceId: mov.referenceId,
            businessDate: purchase.businessDate,
            reason: `Cancel purchase ${purchase.invoiceNo}`,
            createdBy: user.userId,
          },
        });

        const updatedBalance = await this.applyStockDeltaInTx(tx, {
          tenantId: user.tenantId,
          outletId: purchase.outletId,
          ingredientId: mov.ingredientId,
          deltaQtyBase: revQty,
          deltaValuePaise: revVal,
          incomingUnitCost: costDecimal(mov.unitCostPaise.toString()),
        });

        if (new Decimal(updatedBalance.qtyBase.toString()).lt(0)) {
          warnings.push(
            `Ingredient ${mov.ingredientId} balance is negative (${updatedBalance.qtyBase.toString()}) after purchase cancellation`,
          );
        }
      }

      const cancelled = await tx.purchase.update({
        where: { id: purchase.id },
        data: { status: PurchaseStatus.CANCELLED },
        include: { lines: true },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'PURCHASE_CANCELLED',
        entityType: 'purchase',
        entityId: cancelled.id,
        metadata: { outletId: purchase.outletId, warnings },
        ip,
        tx,
      });

      return { purchase: cancelled, warnings };
    });
  }

  async recordOpeningStock(
    user: AuthenticatedUser,
    dto: CreateOpeningStockDto,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const outlet = await this.assertOutletAccess(tx, user, dto.outletId);
      const startHour = this.parseBusinessDayStartHour(outlet.settings);
      const businessDate = computeBusinessDate(new Date(), startHour);

      const createdMovements = [];
      for (const line of dto.lines) {
        const unit = await tx.ingredientUnit.findFirst({
          where: {
            id: line.unitId,
            tenantId: user.tenantId,
            ingredientId: line.ingredientId,
          },
        });
        if (!unit) {
          throw new NotFoundException(
            `Unit ${line.unitId} not found for ingredient ${line.ingredientId}`,
          );
        }

        const qtyDec = qtyDecimal(line.qty);
        if (qtyDec.lte(0)) {
          throw new BadRequestException('Opening stock qty must be greater than 0');
        }
        const qtyBase = convertToBaseQty(qtyDec, unit.factor.toString());
        const totalCostPaise = roundPaise(qtyDec.times(line.unitCostPaise));
        const unitCostPerBase = costDecimal(new Decimal(totalCostPaise).div(qtyBase));

        const existingOpening = await tx.stockMovement.findFirst({
          where: {
            tenantId: user.tenantId,
            outletId: outlet.id,
            ingredientId: line.ingredientId,
            type: StockMovementType.OPENING,
          },
        });
        if (existingOpening) {
          throw new ConflictException(
            `Opening stock already recorded for ingredient ${line.ingredientId} at this outlet`,
          );
        }

        const mov = await tx.stockMovement.create({
          data: {
            tenantId: user.tenantId,
            outletId: outlet.id,
            ingredientId: line.ingredientId,
            type: StockMovementType.OPENING,
            qtyBase: formatQty(qtyBase),
            unitCostPaise: formatUnitCost(unitCostPerBase),
            valuePaise: totalCostPaise,
            referenceType: 'OPENING',
            referenceId: `${outlet.id}:${line.ingredientId}`,
            businessDate,
            reason: 'Opening stock',
            createdBy: user.userId,
          },
        });
        createdMovements.push(mov);

        await this.applyStockDeltaInTx(tx, {
          tenantId: user.tenantId,
          outletId: outlet.id,
          ingredientId: line.ingredientId,
          deltaQtyBase: qtyBase,
          deltaValuePaise: totalCostPaise,
          incomingUnitCost: unitCostPerBase,
        });
      }

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'OPENING_STOCK_RECORDED',
        entityType: 'outlet',
        entityId: outlet.id,
        metadata: { count: createdMovements.length },
        ip,
        tx,
      });

      return { outletId: outlet.id, movements: createdMovements };
    });
  }

  async getStockBalances(user: AuthenticatedUser, outletId: string) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);

      const [ingredients, balances, outletConfigs] = await Promise.all([
        tx.ingredient.findMany({
          where: { tenantId: user.tenantId, archivedAt: null },
          orderBy: [{ category: 'asc' }, { name: 'asc' }],
        }),
        tx.stockBalance.findMany({
          where: { tenantId: user.tenantId, outletId },
        }),
        tx.ingredientOutlet.findMany({
          where: { tenantId: user.tenantId, outletId },
        }),
      ]);

      const balMap = new Map(balances.map((b) => [b.ingredientId, b]));
      const cfgMap = new Map(outletConfigs.map((c) => [c.ingredientId, c]));

      return ingredients.map((ing) => {
        const bal = balMap.get(ing.id);
        const cfg = cfgMap.get(ing.id);
        const qtyBaseStr = bal ? bal.qtyBase.toString() : '0.000';
        const qtyDec = new Decimal(qtyBaseStr);
        const reorderStr = cfg ? cfg.reorderLevel.toString() : '0.000';
        const reorderDec = new Decimal(reorderStr);
        const isTracked = cfg ? cfg.isTracked : true;

        let status: 'NEGATIVE' | 'LOW' | 'OK' = 'OK';
        if (qtyDec.lt(0)) {
          status = 'NEGATIVE';
        } else if (isTracked && reorderDec.gt(0) && qtyDec.lte(reorderDec)) {
          status = 'LOW';
        }

        const { friendlyQty, friendlyUnit } = formatFriendlyUnit(qtyBaseStr, ing.baseUnit);

        return {
          ingredientId: ing.id,
          name: ing.name,
          sku: ing.sku,
          category: ing.category,
          baseUnit: ing.baseUnit,
          qtyBase: formatQty(qtyDec),
          friendlyQty,
          friendlyUnit,
          avgCostPaise: bal ? formatUnitCost(bal.avgCostPaise.toString()) : '0.0000',
          valuePaise: bal ? bal.valuePaise : 0,
          reorderLevel: formatQty(reorderDec),
          isTracked,
          status,
        };
      });
    });
  }

  private async preparePurchaseLines(
    tx: Prisma.TransactionClient,
    tenantId: string,
    lines: PurchaseLineInputDto[],
  ) {
    const result: Array<{
      ingredientId: string;
      unitId: string;
      qty: string;
      qtyBase: string;
      unitPricePaise: number;
      taxRateBp: number;
      lineSubtotalPaise: number;
      lineTaxPaise: number;
      lineTotalPaise: number;
    }> = [];

    for (const l of lines) {
      const qtyDec = qtyDecimal(l.qty);
      if (qtyDec.lte(0)) {
        throw new BadRequestException('Purchase line qty must be greater than 0');
      }

      const unit = await tx.ingredientUnit.findFirst({
        where: { id: l.unitId, tenantId, ingredientId: l.ingredientId },
        include: { ingredient: { select: { archivedAt: true } } },
      });
      if (!unit || unit.ingredient.archivedAt !== null) {
        throw new NotFoundException(
          `Unit ${l.unitId} not found for active ingredient ${l.ingredientId}`,
        );
      }

      const qtyBaseDec = convertToBaseQty(qtyDec, unit.factor.toString());
      const taxRateBp = l.taxRateBp ?? 0;
      const lineSubtotalPaise = roundPaise(qtyDec.times(l.unitPricePaise));
      const lineTaxPaise = roundPaise(
        new Decimal(lineSubtotalPaise).times(taxRateBp).div(10_000),
      );

      result.push({
        ingredientId: l.ingredientId,
        unitId: l.unitId,
        qty: formatQty(qtyDec),
        qtyBase: formatQty(qtyBaseDec),
        unitPricePaise: l.unitPricePaise,
        taxRateBp,
        lineSubtotalPaise,
        lineTaxPaise,
        lineTotalPaise: lineSubtotalPaise + lineTaxPaise,
      });
    }
    return result;
  }

  private async applyStockDeltaInTx(
    tx: Prisma.TransactionClient,
    params: {
      tenantId: string;
      outletId: string;
      ingredientId: string;
      deltaQtyBase: Decimal;
      deltaValuePaise: number;
      incomingUnitCost: Decimal;
    },
  ) {
    const existing = await tx.stockBalance.findUnique({
      where: {
        outletId_ingredientId: {
          outletId: params.outletId,
          ingredientId: params.ingredientId,
        },
      },
    });

    const oldQty = existing ? qtyDecimal(existing.qtyBase.toString()) : qtyDecimal(0);
    const oldAvg = existing ? costDecimal(existing.avgCostPaise.toString()) : costDecimal(0);
    const oldVal = existing ? existing.valuePaise : 0;

    const newQty = oldQty.plus(params.deltaQtyBase).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
    const newVal = oldVal + params.deltaValuePaise;

    let newAvg: Decimal;
    if (newQty.lte(0)) {
      newAvg = costDecimal(0);
    } else if (params.deltaQtyBase.gt(0)) {
      if (oldQty.lte(0)) {
        newAvg = params.incomingUnitCost;
      } else {
        // Weighted average: (oldQty * oldAvg + deltaQty * incomingUnitCost) / newQty
        const numerator = oldQty
          .times(oldAvg)
          .plus(params.deltaQtyBase.times(params.incomingUnitCost));
        newAvg = numerator.div(newQty).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
      }
    } else {
      newAvg = oldAvg;
    }

    return tx.stockBalance.upsert({
      where: {
        outletId_ingredientId: {
          outletId: params.outletId,
          ingredientId: params.ingredientId,
        },
      },
      update: {
        qtyBase: formatQty(newQty),
        avgCostPaise: formatUnitCost(newAvg),
        valuePaise: newVal,
      },
      create: {
        tenantId: params.tenantId,
        outletId: params.outletId,
        ingredientId: params.ingredientId,
        qtyBase: formatQty(newQty),
        avgCostPaise: formatUnitCost(newAvg),
        valuePaise: newVal,
      },
    });
  }

  private parseBusinessDayStartHour(raw: Prisma.JsonValue): number {
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const h = (raw as Record<string, unknown>).businessDayStartHour;
      if (typeof h === 'number' && Number.isInteger(h) && h >= 0 && h <= 23) {
        return h;
      }
    }
    return DEFAULT_OUTLET_SETTINGS.businessDayStartHour;
  }

  private async assertOutletAccess(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    outletId: string,
  ): Promise<{ id: string; settings: Prisma.JsonValue }> {
    const outlet = await tx.outlet.findFirst({
      where: { id: outletId, tenantId: user.tenantId, archivedAt: null },
      select: { id: true, settings: true },
    });
    if (!outlet) throw new NotFoundException('Outlet not found');

    const canAccessAll =
      user.role === 'Owner' || user.permissions.includes('outlet.manage');
    if (!canAccessAll) {
      const assignment = await tx.userOutlet.findUnique({
        where: { userId_outletId: { userId: user.userId, outletId } },
      });
      if (!assignment) {
        throw new ForbiddenException('You are not assigned to this outlet');
      }
    }
    return outlet;
  }

  async recordWastage(
    user: AuthenticatedUser,
    dto: CreateWastageDto,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const outlet = await this.assertOutletAccess(tx, user, dto.outletId);
      const businessDate = computeBusinessDate(
        new Date(),
        this.parseBusinessDayStartHour(outlet.settings),
      );
      const batchId = randomUUID();
      const movements: StockMovement[] = [];

      for (const line of dto.lines) {
        const unit = await tx.ingredientUnit.findFirst({
          where: {
            id: line.unitId,
            tenantId: user.tenantId,
            ingredientId: line.ingredientId,
          },
          include: { ingredient: { select: { archivedAt: true } } },
        });
        if (!unit || unit.ingredient.archivedAt !== null) {
          throw new NotFoundException(
            `Unit ${line.unitId} not found for active ingredient ${line.ingredientId}`,
          );
        }

        const qtyDec = qtyDecimal(line.qty);
        if (qtyDec.lte(0)) {
          throw new BadRequestException('Wastage qty must be greater than 0');
        }
        const qtyBase = convertToBaseQty(qtyDec, unit.factor.toString());

        const bal = await tx.stockBalance.findUnique({
          where: {
            outletId_ingredientId: {
              outletId: outlet.id,
              ingredientId: line.ingredientId,
            },
          },
        });
        const avgCost = bal ? costDecimal(bal.avgCostPaise.toString()) : costDecimal(0);
        const valuePaise = -roundPaise(qtyBase.times(avgCost));
        const signedQty = qtyBase.neg();

        const mov = await tx.stockMovement.create({
          data: {
            tenantId: user.tenantId,
            outletId: outlet.id,
            ingredientId: line.ingredientId,
            type: StockMovementType.WASTAGE,
            qtyBase: formatQty(signedQty),
            unitCostPaise: formatUnitCost(avgCost),
            valuePaise,
            referenceType: 'WASTAGE',
            referenceId: `${batchId}:${line.ingredientId}:${movements.length}`,
            businessDate,
            reason: line.notes ? `${line.reason}: ${line.notes.trim()}` : line.reason,
            createdBy: user.userId,
          },
        });
        movements.push(mov);

        await this.applyStockDeltaInTx(tx, {
          tenantId: user.tenantId,
          outletId: outlet.id,
          ingredientId: line.ingredientId,
          deltaQtyBase: signedQty,
          deltaValuePaise: valuePaise,
          incomingUnitCost: avgCost,
        });
      }

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'STOCK_WASTAGE_RECORDED',
        entityType: 'outlet',
        entityId: outlet.id,
        metadata: { batchId, count: movements.length },
        ip,
        tx,
      });

      return { outletId: outlet.id, movements };
    });
  }

  async recordAdjustment(
    user: AuthenticatedUser,
    dto: CreateAdjustmentDto,
    ip: string,
  ) {
    if (user.role !== 'Owner' && user.role !== 'Manager') {
      throw new ForbiddenException('Only Owner or Manager can record manual stock adjustments');
    }

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const outlet = await this.assertOutletAccess(tx, user, dto.outletId);
      const businessDate = computeBusinessDate(
        new Date(),
        this.parseBusinessDayStartHour(outlet.settings),
      );
      const batchId = randomUUID();
      const movements: StockMovement[] = [];

      for (const line of dto.lines) {
        const unit = await tx.ingredientUnit.findFirst({
          where: {
            id: line.unitId,
            tenantId: user.tenantId,
            ingredientId: line.ingredientId,
          },
          include: { ingredient: { select: { archivedAt: true } } },
        });
        if (!unit || unit.ingredient.archivedAt !== null) {
          throw new NotFoundException(
            `Unit ${line.unitId} not found for active ingredient ${line.ingredientId}`,
          );
        }

        const deltaDec = qtyDecimal(line.qtyDelta);
        if (deltaDec.eq(0)) {
          throw new BadRequestException('Adjustment qtyDelta cannot be 0');
        }
        const deltaBase = convertToBaseQty(deltaDec, unit.factor.toString());

        const bal = await tx.stockBalance.findUnique({
          where: {
            outletId_ingredientId: {
              outletId: outlet.id,
              ingredientId: line.ingredientId,
            },
          },
        });
        const avgCost = bal ? costDecimal(bal.avgCostPaise.toString()) : costDecimal(0);
        const valuePaise = roundPaise(deltaBase.times(avgCost));

        const mov = await tx.stockMovement.create({
          data: {
            tenantId: user.tenantId,
            outletId: outlet.id,
            ingredientId: line.ingredientId,
            type: StockMovementType.ADJUSTMENT,
            qtyBase: formatQty(deltaBase),
            unitCostPaise: formatUnitCost(avgCost),
            valuePaise,
            referenceType: 'MANUAL_ADJUSTMENT',
            referenceId: `${batchId}:${line.ingredientId}:${movements.length}`,
            businessDate,
            reason: line.reason.trim(),
            createdBy: user.userId,
          },
        });
        movements.push(mov);

        await this.applyStockDeltaInTx(tx, {
          tenantId: user.tenantId,
          outletId: outlet.id,
          ingredientId: line.ingredientId,
          deltaQtyBase: deltaBase,
          deltaValuePaise: valuePaise,
          incomingUnitCost: avgCost,
        });
      }

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'STOCK_ADJUSTMENT_RECORDED',
        entityType: 'outlet',
        entityId: outlet.id,
        metadata: { batchId, count: movements.length },
        ip,
        tx,
      });

      return { outletId: outlet.id, movements };
    });
  }

  async listStockCounts(user: AuthenticatedUser, outletId: string) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);
      return tx.stockCount.findMany({
        where: { tenantId: user.tenantId, outletId },
        include: {
          lines: {
            include: { ingredient: { select: { id: true, name: true, baseUnit: true } } },
          },
        },
        orderBy: { createdAt: 'desc' },
      });
    });
  }

  async createStockCount(
    user: AuthenticatedUser,
    dto: CreateStockCountDto,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const outlet = await this.assertOutletAccess(tx, user, dto.outletId);
      const businessDate = computeBusinessDate(
        new Date(),
        this.parseBusinessDayStartHour(outlet.settings),
      );

      const [ingredients, configs, balances] = await Promise.all([
        tx.ingredient.findMany({
          where: { tenantId: user.tenantId, archivedAt: null, isActive: true },
          orderBy: { name: 'asc' },
        }),
        tx.ingredientOutlet.findMany({
          where: { tenantId: user.tenantId, outletId: outlet.id },
        }),
        tx.stockBalance.findMany({
          where: { tenantId: user.tenantId, outletId: outlet.id },
        }),
      ]);

      const cfgMap = new Map(configs.map((c) => [c.ingredientId, c]));
      const balMap = new Map(balances.map((b) => [b.ingredientId, b]));
      const tracked = ingredients.filter((ing) => cfgMap.get(ing.id)?.isTracked ?? true);

      const created = await tx.stockCount.create({
        data: {
          tenantId: user.tenantId,
          outletId: outlet.id,
          businessDate,
          status: StockCountStatus.DRAFT,
          countedBy: user.userId,
          notes: dto.notes?.trim() || null,
          lines: {
            create: tracked.map((ing) => {
              const bal = balMap.get(ing.id);
              const sys = bal ? formatQty(bal.qtyBase.toString()) : '0.000';
              return {
                ingredientId: ing.id,
                systemQty: sys,
                countedQty: sys,
                differenceQty: '0.000',
              };
            }),
          },
        },
        include: {
          lines: {
            include: { ingredient: { select: { id: true, name: true, baseUnit: true } } },
          },
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'STOCK_COUNT_DRAFT_CREATED',
        entityType: 'stock_count',
        entityId: created.id,
        metadata: { outletId: outlet.id, lineCount: created.lines.length },
        ip,
        tx,
      });

      return created;
    });
  }

  async updateStockCount(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateStockCountDto,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const count = await tx.stockCount.findFirst({
        where: { id, tenantId: user.tenantId },
        include: { lines: true },
      });
      if (!count) throw new NotFoundException('Stock count not found');
      await this.assertOutletAccess(tx, user, count.outletId);

      if (count.status !== StockCountStatus.DRAFT) {
        throw new ConflictException('Only DRAFT stock counts can be updated');
      }

      if (dto.lines) {
        const lineByIng = new Map(count.lines.map((l) => [l.ingredientId, l]));
        for (const input of dto.lines) {
          const existingLine = lineByIng.get(input.ingredientId);
          if (!existingLine) {
            throw new NotFoundException(
              `Ingredient ${input.ingredientId} is not in this stock count`,
            );
          }

          let countedDec = qtyDecimal(input.countedQty);
          if (countedDec.lt(0)) {
            throw new BadRequestException('countedQty cannot be negative');
          }
          if (input.unitId) {
            const unit = await tx.ingredientUnit.findFirst({
              where: {
                id: input.unitId,
                tenantId: user.tenantId,
                ingredientId: input.ingredientId,
              },
            });
            if (!unit) {
              throw new NotFoundException(
                `Unit ${input.unitId} not found for ingredient ${input.ingredientId}`,
              );
            }
            countedDec = convertToBaseQty(countedDec, unit.factor.toString());
          }

          const sysDec = qtyDecimal(existingLine.systemQty.toString());
          const diffDec = countedDec.minus(sysDec).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
          await tx.stockCountLine.update({
            where: { id: existingLine.id },
            data: {
              countedQty: formatQty(countedDec),
              differenceQty: formatQty(diffDec),
            },
          });
        }
      }

      return tx.stockCount.update({
        where: { id: count.id },
        data: dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {},
        include: {
          lines: {
            include: { ingredient: { select: { id: true, name: true, baseUnit: true } } },
          },
        },
      });
    });
  }

  /**
   * Posts a DRAFT stock count in ONE transaction.
   * Compares countedQty against the CURRENT system qty at posting time (not the draft snapshot)
   * and returns both draftSystemQty and postedSystemQty when they differ.
   */
  async postStockCount(user: AuthenticatedUser, id: string, ip: string) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const count = await tx.stockCount.findFirst({
        where: { id, tenantId: user.tenantId },
        include: { lines: true },
      });
      if (!count) throw new NotFoundException('Stock count not found');
      await this.assertOutletAccess(tx, user, count.outletId);

      if (count.status !== StockCountStatus.DRAFT) {
        throw new ConflictException(`Stock count is already ${count.status}`);
      }

      const balances = await tx.stockBalance.findMany({
        where: {
          tenantId: user.tenantId,
          outletId: count.outletId,
          ingredientId: { in: count.lines.map((l) => l.ingredientId) },
        },
      });
      const balMap = new Map(balances.map((b) => [b.ingredientId, b]));

      const lineComparisons: Array<{
        ingredientId: string;
        draftSystemQty: string;
        postedSystemQty: string;
        countedQty: string;
        differenceQty: string;
        systemQtyChanged: boolean;
      }> = [];

      for (const line of count.lines) {
        const bal = balMap.get(line.ingredientId);
        const draftSys = qtyDecimal(line.systemQty.toString());
        const currentSys = bal ? qtyDecimal(bal.qtyBase.toString()) : qtyDecimal(0);
        const counted = qtyDecimal(line.countedQty.toString());
        const diff = counted.minus(currentSys).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
        const systemQtyChanged = !draftSys.eq(currentSys);

        await tx.stockCountLine.update({
          where: { id: line.id },
          data: {
            systemQty: formatQty(currentSys),
            differenceQty: formatQty(diff),
          },
        });

        lineComparisons.push({
          ingredientId: line.ingredientId,
          draftSystemQty: formatQty(draftSys),
          postedSystemQty: formatQty(currentSys),
          countedQty: formatQty(counted),
          differenceQty: formatQty(diff),
          systemQtyChanged,
        });

        if (!diff.eq(0)) {
          const avgCost = bal ? costDecimal(bal.avgCostPaise.toString()) : costDecimal(0);
          const valuePaise = roundPaise(diff.times(avgCost));

          await tx.stockMovement.create({
            data: {
              tenantId: user.tenantId,
              outletId: count.outletId,
              ingredientId: line.ingredientId,
              type: StockMovementType.COUNT,
              qtyBase: formatQty(diff),
              unitCostPaise: formatUnitCost(avgCost),
              valuePaise,
              referenceType: 'STOCK_COUNT',
              referenceId: `${count.id}:${line.ingredientId}`,
              businessDate: count.businessDate,
              reason: count.notes ?? 'Stock count variance',
              createdBy: user.userId,
            },
          });

          await this.applyStockDeltaInTx(tx, {
            tenantId: user.tenantId,
            outletId: count.outletId,
            ingredientId: line.ingredientId,
            deltaQtyBase: diff,
            deltaValuePaise: valuePaise,
            incomingUnitCost: avgCost,
          });
        }
      }

      const posted = await tx.stockCount.update({
        where: { id: count.id },
        data: {
          status: StockCountStatus.POSTED,
          postedBy: user.userId,
          postedAt: new Date(),
        },
        include: { lines: true },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'STOCK_COUNT_POSTED',
        entityType: 'stock_count',
        entityId: posted.id,
        metadata: { outletId: count.outletId, lines: lineComparisons.length },
        ip,
        tx,
      });

      return { stockCount: posted, comparisons: lineComparisons };
    });
  }

  async getLowStockAlerts(user: AuthenticatedUser, outletId: string) {
    const balances = await this.getStockBalances(user, outletId);
    return balances.filter(
      (b) => b.status === 'NEGATIVE' || b.status === 'LOW',
    );
  }

  async listInAppNotifications(user: AuthenticatedUser, outletId?: string) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      if (outletId) {
        await this.assertOutletAccess(tx, user, outletId);
      }
      const rows = await tx.outboxEvent.findMany({
        where: {
          tenantId: user.tenantId,
          type: 'LOW_STOCK_NOTIFICATION',
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      if (!outletId) return rows;
      return rows.filter((r) => {
        const p = r.payload as Record<string, unknown> | null;
        return p?.outletId === outletId;
      });
    });
  }

  /**
   * Daily 09:00 IST low-stock check: creates an in-app notification (outbox_event)
   * for Owners and Managers for each outlet that has LOW or NEGATIVE stock.
   */
  async runDailyLowStockNotifications(businessDateIst?: string): Promise<number> {
    const dateStr =
      businessDateIst ??
      new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

    const outlets = await this.ownerPrisma.outlet.findMany({
      where: { archivedAt: null },
      select: { id: true, tenantId: true, name: true },
    });

    let createdCount = 0;
    for (const outlet of outlets) {
      const [ingredients, balances, configs] = await Promise.all([
        this.ownerPrisma.ingredient.findMany({
          where: { tenantId: outlet.tenantId, archivedAt: null },
          select: { id: true, name: true, baseUnit: true },
        }),
        this.ownerPrisma.stockBalance.findMany({
          where: { tenantId: outlet.tenantId, outletId: outlet.id },
        }),
        this.ownerPrisma.ingredientOutlet.findMany({
          where: { tenantId: outlet.tenantId, outletId: outlet.id },
        }),
      ]);

      const balMap = new Map(balances.map((b) => [b.ingredientId, b]));
      const cfgMap = new Map(configs.map((c) => [c.ingredientId, c]));

      const alerts: Array<{
        ingredientId: string;
        name: string;
        qtyBase: string;
        reorderLevel: string;
        status: 'LOW' | 'NEGATIVE';
      }> = [];

      for (const ing of ingredients) {
        const bal = balMap.get(ing.id);
        const cfg = cfgMap.get(ing.id);
        const qtyDec = new Decimal(bal ? bal.qtyBase.toString() : '0');
        const reorderDec = new Decimal(cfg ? cfg.reorderLevel.toString() : '0');
        const isTracked = cfg ? cfg.isTracked : true;

        if (qtyDec.lt(0)) {
          alerts.push({
            ingredientId: ing.id,
            name: ing.name,
            qtyBase: formatQty(qtyDec),
            reorderLevel: formatQty(reorderDec),
            status: 'NEGATIVE',
          });
        } else if (isTracked && reorderDec.gt(0) && qtyDec.lte(reorderDec)) {
          alerts.push({
            ingredientId: ing.id,
            name: ing.name,
            qtyBase: formatQty(qtyDec),
            reorderLevel: formatQty(reorderDec),
            status: 'LOW',
          });
        }
      }

      if (alerts.length > 0) {
        await this.ownerPrisma.outboxEvent.create({
          data: {
            tenantId: outlet.tenantId,
            type: 'LOW_STOCK_NOTIFICATION',
            status: OutboxEventStatus.DONE,
            processedAt: new Date(),
            payload: {
              outletId: outlet.id,
              outletName: outlet.name,
              businessDate: dateStr,
              recipients: ['Owner', 'Manager'],
              alerts,
            } as unknown as Prisma.InputJsonValue,
          },
        });
        createdCount += 1;
      }
    }

    return createdCount;
  }

  async getMovementsLedger(
    user: AuthenticatedUser,
    query: ListStockMovementsQueryDto,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, query.outletId);

      // Compute starting balance before `from` if `from` is provided
      const priorRunning = new Map<string, { qty: Decimal; value: number }>();
      if (query.from) {
        const priorMovements = await tx.stockMovement.findMany({
          where: {
            tenantId: user.tenantId,
            outletId: query.outletId,
            ...(query.ingredientId ? { ingredientId: query.ingredientId } : {}),
            businessDate: { lt: query.from },
          },
          select: { ingredientId: true, qtyBase: true, valuePaise: true },
        });
        for (const pm of priorMovements) {
          const cur = priorRunning.get(pm.ingredientId) ?? {
            qty: new Decimal(0),
            value: 0,
          };
          cur.qty = cur.qty.plus(pm.qtyBase.toString());
          cur.value += pm.valuePaise;
          priorRunning.set(pm.ingredientId, cur);
        }
      }

      const movements = await tx.stockMovement.findMany({
        where: {
          tenantId: user.tenantId,
          outletId: query.outletId,
          ...(query.ingredientId ? { ingredientId: query.ingredientId } : {}),
          ...(query.from || query.to
            ? {
                businessDate: {
                  ...(query.from ? { gte: query.from } : {}),
                  ...(query.to ? { lte: query.to } : {}),
                },
              }
            : {}),
        },
        include: {
          ingredient: { select: { id: true, name: true, baseUnit: true } },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });

      return movements.map((m) => {
        const cur = priorRunning.get(m.ingredientId) ?? {
          qty: new Decimal(0),
          value: 0,
        };
        cur.qty = cur.qty.plus(m.qtyBase.toString()).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
        cur.value += m.valuePaise;
        priorRunning.set(m.ingredientId, cur);

        return {
          id: m.id,
          outletId: m.outletId,
          ingredientId: m.ingredientId,
          ingredientName: m.ingredient.name,
          baseUnit: m.ingredient.baseUnit,
          type: m.type,
          qtyBase: formatQty(m.qtyBase.toString()),
          unitCostPaise: formatUnitCost(m.unitCostPaise.toString()),
          valuePaise: m.valuePaise,
          runningQtyBase: formatQty(cur.qty),
          runningValuePaise: cur.value,
          referenceType: m.referenceType,
          referenceId: m.referenceId,
          businessDate: m.businessDate,
          reason: m.reason,
          createdBy: m.createdBy,
          createdAt: m.createdAt,
        };
      });
    });
  }
}
