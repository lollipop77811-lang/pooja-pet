import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { Prisma, TenantStatus } from '@prisma/client';
import { type Job, Queue, Worker } from 'bullmq';
import { createHash } from 'crypto';
import { Redis } from 'ioredis';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { EntitlementService } from '../entitlement/entitlement.service.js';
import { TransactionalEmailService } from '../messaging/transactional-email.service.js';
import { PrismaMigrateService } from '../prisma/prisma-migrate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ChangeSubscriptionDto,
  CheckoutSubscriptionDto,
  UpdateBillingDetailsDto,
} from './dto/subscriptions.dto.js';
import {
  RazorpayClientService,
  type RazorpaySubscriptionEntity,
} from './razorpay-client.service.js';

const WEBHOOK_QUEUE_NAME = 'razorpay-webhook-events';
const GRACE_PERIOD_DAYS = 7;

export interface WebhookJobData {
  razorpayEventId: string;
}

interface RazorpayWebhookPayload {
  event?: string;
  payload?: {
    subscription?: { entity?: RazorpaySubscriptionEntity };
    payment?: { entity?: { id?: string; subscription_id?: string } };
  };
}

export interface SubscriptionReconcileMismatch {
  tenantId: string;
  subscriptionId: string;
  localStatus: TenantStatus;
  razorpayStatus: string;
  detail: string;
}

@Injectable()
export class SubscriptionsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SubscriptionsService.name);
  private queueConnection: Redis | null = null;
  private workerConnection: Redis | null = null;
  private queue: Queue<WebhookJobData> | null = null;
  private worker: Worker<WebhookJobData> | null = null;
  private reconcileTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly ownerPrisma: PrismaMigrateService,
    private readonly auditService: AuditService,
    private readonly entitlementService: EntitlementService,
    private readonly razorpayClient: RazorpayClientService,
    @Optional() private readonly transactionalEmail?: TransactionalEmailService,
  ) {}

  onModuleInit(): void {
    if (process.env.DISABLE_SUBSCRIPTION_WORKER === 'true') {
      return;
    }

    const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
    this.queueConnection = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });
    this.workerConnection = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });

    this.queue = new Queue<WebhookJobData>(WEBHOOK_QUEUE_NAME, {
      connection: this.queueConnection,
    });

    this.worker = new Worker<WebhookJobData>(
      WEBHOOK_QUEUE_NAME,
      async (job: Job<WebhookJobData>) => {
        await this.processWebhookEvent(job.data.razorpayEventId);
      },
      { connection: this.workerConnection },
    );

    this.worker.on('failed', (job, err) => {
      this.logger.warn(
        `Webhook job ${job?.id ?? 'unknown'} failed: ${String(err)}`,
      );
    });

    // Nightly subscription reconciliation (every 24h)
    this.reconcileTimer = setInterval(() => {
      void this.reconcileActiveSubscriptions().catch((err: unknown) => {
        this.logger.warn(`Subscription reconciliation failed: ${String(err)}`);
      });
    }, 24 * 60 * 60_000);
    this.reconcileTimer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
    await this.worker?.close();
    await this.queue?.close();
    await this.workerConnection?.quit().catch(() => undefined);
    await this.queueConnection?.quit().catch(() => undefined);
  }

  // ======================== 1. SUPER ADMIN PLAN SYNC ========================

  async syncPlanToRazorpay(planId: string, adminId: string, ip: string) {
    const plan = await this.ownerPrisma.plan.findFirst({
      where: { id: planId, archivedAt: null },
    });
    if (!plan) {
      throw new NotFoundException('Plan not found');
    }

    const amount = plan.pricePerOutletPaise || plan.priceMonthlyPaise;
    if (amount <= 0) {
      throw new BadRequestException(
        'Cannot sync a zero-price plan to Razorpay',
      );
    }

    const rzpPlan = await this.razorpayClient.createPlan({
      period: plan.billingPeriod === 'YEARLY' ? 'yearly' : 'monthly',
      interval: 1,
      item: {
        name: plan.name,
        amount,
        currency: 'INR',
        description: `${plan.name} (${plan.billingPeriod})`,
      },
    });

    const updated = await this.ownerPrisma.plan.update({
      where: { id: plan.id },
      data: { razorpayPlanId: rzpPlan.id },
    });

    this.logger.log(
      `Admin ${adminId} (${ip}) synced plan ${plan.code} -> Razorpay ${rzpPlan.id}`,
    );

    return updated;
  }

  // ======================== 2. OWNER CHECKOUT ========================

  async createCheckout(
    user: AuthenticatedUser,
    dto: CheckoutSubscriptionDto,
    ip: string,
  ) {
    const [plan, tenant, ownerUser] = await Promise.all([
      this.ownerPrisma.plan.findFirst({
        where: { id: dto.planId, archivedAt: null },
      }),
      this.ownerPrisma.tenant.findUniqueOrThrow({
        where: { id: user.tenantId },
      }),
      this.ownerPrisma.appUser.findFirstOrThrow({
        where: { id: user.userId, tenantId: user.tenantId },
      }),
    ]);

    if (!plan) {
      throw new NotFoundException('Plan not found');
    }
    if (!plan.razorpayPlanId) {
      throw new BadRequestException(
        'Selected plan is not synced to Razorpay yet',
      );
    }
    if (dto.outlets > plan.maxOutlets) {
      throw new BadRequestException(
        `${plan.name} plan allows at most ${plan.maxOutlets} outlet(s)`,
      );
    }

    let customerId = tenant.razorpayCustomerId;
    if (!customerId) {
      const customer = await this.razorpayClient.createCustomer({
        name: tenant.name,
        email: ownerUser.email ?? undefined,
        contact: ownerUser.phone ?? undefined,
        notes: { tenantId: tenant.id },
      });
      customerId = customer.id;
      await this.ownerPrisma.tenant.update({
        where: { id: tenant.id },
        data: { razorpayCustomerId: customerId },
      });
    }

    const rzpSub = await this.razorpayClient.createSubscription({
      planId: plan.razorpayPlanId,
      quantity: dto.outlets,
      totalCount: plan.billingPeriod === 'YEARLY' ? 10 : 120,
      customerNotify: 1,
      notes: {
        tenantId: tenant.id,
        internalPlanId: plan.id,
        outlets: String(dto.outlets),
      },
    });

    // Store subscription reference only; NEVER activate or change plan on checkout alone (Rule 53)
    await this.ownerPrisma.tenant.update({
      where: { id: tenant.id },
      data: { razorpaySubscriptionId: rzpSub.id },
    });

    await this.prisma.withTenant(user.tenantId, (tx) =>
      this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SUBSCRIPTION_CHECKOUT_CREATED',
        entityType: 'tenant',
        entityId: user.tenantId,
        ip,
        metadata: {
          planId: plan.id,
          outlets: dto.outlets,
          razorpaySubscriptionId: rzpSub.id,
        },
      }),
    );

    return {
      subscriptionId: rzpSub.id,
      keyId: this.razorpayClient.getKeyId(),
      planId: plan.id,
      outlets: dto.outlets,
      supportsCards: true,
      supportsUpiAutoPay: true,
    };
  }

  // ======================== 3. WEBHOOK INGEST & PROCESSOR ========================

  async ingestWebhook(params: {
    rawBody: string;
    signature: string;
    headerEventId?: string;
  }): Promise<{ ok: true; eventId: string; duplicate?: boolean }> {
    const secret = this.razorpayClient.getWebhookSecret();
    const valid = this.razorpayClient.verifyWebhookSignature(
      params.rawBody,
      params.signature,
      secret,
    );
    if (!valid) {
      throw new BadRequestException('Invalid Razorpay webhook signature');
    }

    const parsed = JSON.parse(params.rawBody) as RazorpayWebhookPayload;
    const eventType = parsed.event ?? 'unknown';
    const eventId =
      params.headerEventId ||
      createHash('sha256').update(params.rawBody).digest('hex');

    const subscriptionId =
      parsed.payload?.subscription?.entity?.id ??
      parsed.payload?.payment?.entity?.subscription_id ??
      null;

    try {
      const created = await this.ownerPrisma.razorpayEvent.create({
        data: {
          eventId,
          eventType,
          subscriptionId,
          payload: parsed as unknown as Prisma.InputJsonValue,
        },
      });

      if (this.queue) {
        await this.queue.add(
          'process-razorpay-event',
          { razorpayEventId: created.id },
          { attempts: 5, backoff: { type: 'exponential', delay: 1000 } },
        );
      } else {
        await this.processWebhookEvent(created.id);
      }

      return { ok: true, eventId };
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        return { ok: true, eventId, duplicate: true };
      }
      throw err;
    }
  }

  async processWebhookEvent(razorpayEventId: string): Promise<void> {
    const evt = await this.ownerPrisma.razorpayEvent.findUnique({
      where: { id: razorpayEventId },
    });
    if (!evt || evt.processedAt) {
      return;
    }

    const payload = evt.payload as unknown as RazorpayWebhookPayload;
    const payloadSub = payload.payload?.subscription?.entity;
    const subscriptionId =
      evt.subscriptionId ??
      payloadSub?.id ??
      payload.payload?.payment?.entity?.subscription_id ??
      null;

    if (!subscriptionId) {
      await this.ownerPrisma.razorpayEvent.update({
        where: { id: evt.id },
        data: { processedAt: new Date(), error: 'No subscription_id in payload' },
      });
      return;
    }

    const tenant = await this.ownerPrisma.tenant.findFirst({
      where: {
        OR: [
          { razorpaySubscriptionId: subscriptionId },
          ...(payloadSub?.notes?.tenantId
            ? [{ id: payloadSub.notes.tenantId }]
            : []),
        ],
      },
    });

    if (!tenant) {
      await this.ownerPrisma.razorpayEvent.update({
        where: { id: evt.id },
        data: {
          processedAt: new Date(),
          error: `Tenant not found for subscription ${subscriptionId}`,
        },
      });
      return;
    }

    try {
      // Confirm live state from Razorpay before updating tenant (Requirement 4)
      const fetchedSub =
        await this.razorpayClient.fetchSubscription(subscriptionId);
      const now = new Date();
      const periodEnd = fetchedSub.current_end
        ? new Date(fetchedSub.current_end * 1000)
        : payloadSub?.current_end
          ? new Date(payloadSub.current_end * 1000)
          : tenant.currentPeriodEnd;
      const periodStart = fetchedSub.current_start
        ? new Date(fetchedSub.current_start * 1000)
        : now;

      const matchedPlan = fetchedSub.plan_id
        ? await this.ownerPrisma.plan.findFirst({
            where: { razorpayPlanId: fetchedSub.plan_id, archivedAt: null },
          })
        : null;

      const eventType = evt.eventType;
      const updateData: Prisma.TenantUncheckedUpdateInput = {
        razorpaySubscriptionId: subscriptionId,
      };

      if (
        eventType === 'subscription.activated' ||
        eventType === 'subscription.charged'
      ) {
        // Out-of-order guard: do not reactivate if live Razorpay state is cancelled/halted/completed
        if (
          fetchedSub.status === 'active' ||
          fetchedSub.status === 'authenticated'
        ) {
          updateData.status = TenantStatus.ACTIVE;
          updateData.graceEndsAt = null;
          if (periodEnd) updateData.currentPeriodEnd = periodEnd;
          if (matchedPlan) {
            updateData.planId = matchedPlan.id;
            updateData.outletsPurchased =
              fetchedSub.quantity ?? tenant.outletsPurchased ?? 1;
            if (tenant.pendingPlanId === matchedPlan.id) {
              updateData.pendingPlanId = null;
              updateData.pendingOutlets = null;
            }
          }
        }
      } else if (
        eventType === 'subscription.pending' ||
        eventType === 'payment.failed'
      ) {
        if (
          fetchedSub.status !== 'cancelled' &&
          fetchedSub.status !== 'completed' &&
          tenant.status !== TenantStatus.SUSPENDED &&
          tenant.status !== TenantStatus.CANCELLED
        ) {
          updateData.status = TenantStatus.PAST_DUE;
          if (!tenant.graceEndsAt) {
            updateData.graceEndsAt = new Date(
              now.getTime() + GRACE_PERIOD_DAYS * 24 * 60 * 60_000,
            );
          }
        }
      } else if (eventType === 'subscription.halted') {
        if (fetchedSub.status === 'halted') {
          if (tenant.graceEndsAt && tenant.graceEndsAt > now) {
            updateData.status = TenantStatus.PAST_DUE;
          } else {
            updateData.status = TenantStatus.SUSPENDED;
          }
        }
      } else if (eventType === 'subscription.cancelled') {
        if (fetchedSub.status === 'cancelled') {
          if (periodEnd && periodEnd > now) {
            updateData.cancelAtPeriodEnd = true;
            updateData.currentPeriodEnd = periodEnd;
          } else {
            updateData.status = TenantStatus.CANCELLED;
            updateData.cancelAtPeriodEnd = false;
          }
        }
      } else if (eventType === 'subscription.completed') {
        if (fetchedSub.status === 'completed') {
          updateData.status = TenantStatus.CANCELLED;
          updateData.cancelAtPeriodEnd = false;
        }
      }

      if (Object.keys(updateData).length > 1 || updateData.status !== undefined) {
        await this.ownerPrisma.tenant.update({
          where: { id: tenant.id },
          data: updateData,
        });
        await this.entitlementService.clearCache(tenant.id);

        await this.prisma.withTenant(tenant.id, (tx) =>
          this.auditService.record({
            tx,
            tenantId: tenant.id,
            action: 'SUBSCRIPTION_WEBHOOK_PROCESSED',
            entityType: 'tenant',
            entityId: tenant.id,
            metadata: {
              eventId: evt.eventId,
              eventType,
              subscriptionId,
              liveStatus: fetchedSub.status,
              newTenantStatus: updateData.status ?? tenant.status,
            },
          }),
        );

        if (
          updateData.status === TenantStatus.PAST_DUE &&
          this.transactionalEmail
        ) {
          const owner = await this.ownerPrisma.appUser.findFirst({
            where: { tenantId: tenant.id, archivedAt: null },
            orderBy: { createdAt: 'asc' },
            select: { email: true },
          });
          if (owner?.email) {
            const dashboardUrl =
              process.env.DASHBOARD_URL || 'http://localhost:3001';
            await this.transactionalEmail
              .sendPaymentFailed(owner.email, {
                businessName: tenant.name,
                graceDaysLeft: GRACE_PERIOD_DAYS,
                updatePaymentUrl: `${dashboardUrl}/app/settings/subscription`,
              })
              .catch(() => undefined);
          }
        }
      }

      if (
        eventType === 'subscription.charged' &&
        (fetchedSub.status === 'active' || fetchedSub.status === 'authenticated')
      ) {
        const paymentId = payload.payload?.payment?.entity?.id ?? evt.eventId;
        const outlets =
          fetchedSub.quantity ??
          (updateData.outletsPurchased as number | undefined) ??
          tenant.outletsPurchased ??
          1;
        const planName = matchedPlan?.name ?? 'Subscription';
        const baseAmountPaise =
          (matchedPlan?.pricePerOutletPaise || matchedPlan?.priceMonthlyPaise || 0) *
          outlets;
        const periodLabel = periodEnd
          ? `${periodStart.toISOString().slice(0, 10)} to ${periodEnd.toISOString().slice(0, 10)}`
          : periodStart.toISOString().slice(0, 10);

        const invoice = await this.issuePlatformInvoice({
          tenantId: tenant.id,
          plan: planName,
          outlets,
          period: periodLabel,
          amountPaise: baseAmountPaise,
          customerGstin: tenant.billingGstin ?? null,
          customerLegalName: tenant.billingLegalName ?? tenant.name,
          customerState: tenant.billingState ?? null,
          razorpayPaymentId: paymentId,
        });

        if (this.transactionalEmail) {
          const owner = await this.ownerPrisma.appUser.findFirst({
            where: { tenantId: tenant.id, archivedAt: null },
            orderBy: { createdAt: 'asc' },
            select: { email: true },
          });
          if (owner?.email) {
            await this.transactionalEmail
              .sendPaymentReceived(owner.email, {
                businessName: tenant.name,
                invoiceNumber: invoice.number,
                planName,
                totalRupees: `₹${(invoice.totalPaise / 100).toFixed(2)}`,
                period: periodLabel,
              })
              .catch(() => undefined);
          }
        }
      }

      await this.ownerPrisma.razorpayEvent.update({
        where: { id: evt.id },
        data: { processedAt: new Date(), error: null },
      });
    } catch (err) {
      await this.ownerPrisma.razorpayEvent.update({
        where: { id: evt.id },
        data: { error: err instanceof Error ? err.message : String(err) },
      });
      throw err;
    }
  }

  // ======================== 5. CHANGE & CANCEL ========================

  async changeSubscription(
    user: AuthenticatedUser,
    dto: ChangeSubscriptionDto,
    ip: string,
  ) {
    const tenant = await this.ownerPrisma.tenant.findUniqueOrThrow({
      where: { id: user.tenantId },
      include: { plan: true },
    });

    if (!tenant.razorpaySubscriptionId || !tenant.plan) {
      throw new BadRequestException('No active Razorpay subscription found');
    }

    const targetPlan = dto.planId
      ? await this.ownerPrisma.plan.findFirst({
          where: { id: dto.planId, archivedAt: null },
        })
      : tenant.plan;
    if (!targetPlan || !targetPlan.razorpayPlanId) {
      throw new NotFoundException('Target plan not found or not synced to Razorpay');
    }

    const targetOutlets = dto.outlets ?? tenant.outletsPurchased ?? 1;
    if (targetOutlets > targetPlan.maxOutlets) {
      throw new BadRequestException(
        `${targetPlan.name} plan allows at most ${targetPlan.maxOutlets} outlet(s)`,
      );
    }

    const currentOutlets = tenant.outletsPurchased ?? 1;
    const currentPrice =
      (tenant.plan.pricePerOutletPaise || tenant.plan.priceMonthlyPaise) *
      currentOutlets;
    const newPrice =
      (targetPlan.pricePerOutletPaise || targetPlan.priceMonthlyPaise) *
      targetOutlets;

    const isUpgrade =
      newPrice >= currentPrice && targetPlan.maxOutlets >= tenant.plan.maxOutlets;

    if (isUpgrade) {
      await this.razorpayClient.updateSubscription(
        tenant.razorpaySubscriptionId,
        {
          plan_id: targetPlan.razorpayPlanId,
          quantity: targetOutlets,
          schedule_change_at: 'now',
        },
      );

      const updated = await this.ownerPrisma.tenant.update({
        where: { id: tenant.id },
        data: {
          planId: targetPlan.id,
          outletsPurchased: targetOutlets,
          pendingPlanId: null,
          pendingOutlets: null,
        },
      });
      await this.entitlementService.clearCache(tenant.id);

      await this.prisma.withTenant(tenant.id, (tx) =>
        this.auditService.record({
          tx,
          tenantId: tenant.id,
          userId: user.userId,
          action: 'SUBSCRIPTION_UPGRADED',
          entityType: 'tenant',
          entityId: tenant.id,
          ip,
          metadata: { planId: targetPlan.id, outlets: targetOutlets },
        }),
      );

      return { mode: 'IMMEDIATE_UPGRADE', tenant: updated };
    }

    // Downgrade: validate current usage against new limits first (Prompt 5 / Requirement 5)
    await this.entitlementService.validatePlanChange(
      tenant.id,
      targetPlan.id,
      targetOutlets,
    );

    await this.razorpayClient.updateSubscription(
      tenant.razorpaySubscriptionId,
      {
        plan_id: targetPlan.razorpayPlanId,
        quantity: targetOutlets,
        schedule_change_at: 'cycle_end',
      },
    );

    const updated = await this.ownerPrisma.tenant.update({
      where: { id: tenant.id },
      data: {
        pendingPlanId: targetPlan.id,
        pendingOutlets: targetOutlets,
      },
    });
    await this.entitlementService.clearCache(tenant.id);

    await this.prisma.withTenant(tenant.id, (tx) =>
      this.auditService.record({
        tx,
        tenantId: tenant.id,
        userId: user.userId,
        action: 'SUBSCRIPTION_DOWNGRADE_SCHEDULED',
        entityType: 'tenant',
        entityId: tenant.id,
        ip,
        metadata: {
          pendingPlanId: targetPlan.id,
          pendingOutlets: targetOutlets,
          effectiveAt: tenant.currentPeriodEnd,
        },
      }),
    );

    return { mode: 'SCHEDULED_AT_PERIOD_END', tenant: updated };
  }

  async cancelSubscription(user: AuthenticatedUser, ip: string) {
    const tenant = await this.ownerPrisma.tenant.findUniqueOrThrow({
      where: { id: user.tenantId },
    });

    if (!tenant.razorpaySubscriptionId) {
      throw new BadRequestException('No active Razorpay subscription found');
    }

    await this.razorpayClient.cancelSubscription(
      tenant.razorpaySubscriptionId,
      true,
    );

    const updated = await this.ownerPrisma.tenant.update({
      where: { id: tenant.id },
      data: { cancelAtPeriodEnd: true },
    });
    await this.entitlementService.clearCache(tenant.id);

    await this.prisma.withTenant(tenant.id, (tx) =>
      this.auditService.record({
        tx,
        tenantId: tenant.id,
        userId: user.userId,
        action: 'SUBSCRIPTION_CANCEL_SCHEDULED',
        entityType: 'tenant',
        entityId: tenant.id,
        ip,
        metadata: {
          razorpaySubscriptionId: tenant.razorpaySubscriptionId,
          effectiveAt: tenant.currentPeriodEnd,
        },
      }),
    );

    return updated;
  }

  // ======================== 6. NIGHTLY RECONCILIATION ========================

  async reconcileActiveSubscriptions(): Promise<SubscriptionReconcileMismatch[]> {
    const tenants = await this.ownerPrisma.tenant.findMany({
      where: {
        razorpaySubscriptionId: { not: null },
        status: { in: [TenantStatus.ACTIVE, TenantStatus.PAST_DUE] },
      },
    });

    const mismatches: SubscriptionReconcileMismatch[] = [];
    for (const tenant of tenants) {
      if (!tenant.razorpaySubscriptionId) continue;
      try {
        const live = await this.razorpayClient.fetchSubscription(
          tenant.razorpaySubscriptionId,
        );
        const expectedStatus =
          live.status === 'active'
            ? TenantStatus.ACTIVE
            : live.status === 'pending'
              ? TenantStatus.PAST_DUE
              : live.status === 'halted'
                ? TenantStatus.SUSPENDED
                : live.status === 'cancelled' || live.status === 'completed'
                  ? TenantStatus.CANCELLED
                  : tenant.status;

        if (expectedStatus !== tenant.status) {
          const detail = `Local status ${tenant.status} differs from Razorpay ${live.status}`;
          this.logger.warn(
            `Reconcile mismatch for tenant ${tenant.id} (${tenant.razorpaySubscriptionId}): ${detail}`,
          );
          mismatches.push({
            tenantId: tenant.id,
            subscriptionId: tenant.razorpaySubscriptionId,
            localStatus: tenant.status,
            razorpayStatus: live.status,
            detail,
          });
        }
      } catch (err) {
        this.logger.warn(
          `Reconcile fetch failed for tenant ${tenant.id}: ${String(err)}`,
        );
      }
    }

    return mismatches;
  }

  // ======================== 7. SUBSCRIPTION STATUS, BILLING & PLATFORM INVOICES ========================

  async listPublicPlans() {
    const plans = await this.ownerPrisma.plan.findMany({
      where: { archivedAt: null, isPublic: true },
      orderBy: [{ sortOrder: 'asc' }, { pricePerOutletPaise: 'asc' }],
      select: {
        id: true,
        code: true,
        name: true,
        pricePerOutletPaise: true,
        priceMonthlyPaise: true,
        billingPeriod: true,
        maxOutlets: true,
        maxUsersPerOutlet: true,
        maxUsers: true,
        modules: true,
        sortOrder: true,
      },
    });

    return {
      trialDays: 14,
      plans,
    };
  }

  async getSubscriptionStatus(user: AuthenticatedUser) {
    const [tenant, outletsUsed, availablePlans, invoices] = await Promise.all([
      this.ownerPrisma.tenant.findUniqueOrThrow({
        where: { id: user.tenantId },
        include: { plan: true },
      }),
      this.ownerPrisma.outlet.count({
        where: { tenantId: user.tenantId, archivedAt: null },
      }),
      this.ownerPrisma.plan.findMany({
        where: { archivedAt: null, isPublic: true },
        orderBy: [{ sortOrder: 'asc' }, { pricePerOutletPaise: 'asc' }],
      }),
      this.prisma.withTenant(user.tenantId, (tx) =>
        tx.platformInvoice.findMany({
          where: { tenantId: user.tenantId },
          orderBy: { issuedAt: 'desc' },
        }),
      ),
    ]);

    return {
      status: tenant.status,
      trialEndsAt: tenant.trialEndsAt,
      currentPeriodEnd: tenant.currentPeriodEnd,
      graceEndsAt: tenant.graceEndsAt,
      outletsPurchased: tenant.outletsPurchased,
      outletsUsed,
      cancelAtPeriodEnd: tenant.cancelAtPeriodEnd,
      pendingPlanId: tenant.pendingPlanId,
      pendingOutlets: tenant.pendingOutlets,
      billingLegalName: tenant.billingLegalName,
      billingGstin: tenant.billingGstin,
      billingState: tenant.billingState,
      plan: tenant.plan,
      availablePlans,
      invoices,
    };
  }

  async updateBillingDetails(
    user: AuthenticatedUser,
    dto: UpdateBillingDetailsDto,
    ip: string,
  ) {
    const updated = await this.ownerPrisma.tenant.update({
      where: { id: user.tenantId },
      data: {
        ...(dto.billingLegalName !== undefined
          ? { billingLegalName: dto.billingLegalName?.trim() || null }
          : {}),
        ...(dto.billingGstin !== undefined
          ? { billingGstin: dto.billingGstin?.trim().toUpperCase() || null }
          : {}),
        ...(dto.billingState !== undefined
          ? { billingState: dto.billingState?.trim() || null }
          : {}),
      },
      select: {
        id: true,
        billingLegalName: true,
        billingGstin: true,
        billingState: true,
      },
    });

    await this.prisma.withTenant(user.tenantId, (tx) =>
      this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'BILLING_DETAILS_UPDATED',
        entityType: 'tenant',
        entityId: user.tenantId,
        ip,
        metadata: {
          billingLegalName: updated.billingLegalName,
          billingGstin: updated.billingGstin,
          billingState: updated.billingState,
        },
      }),
    );

    return updated;
  }

  async listPlatformInvoices(user: AuthenticatedUser) {
    return this.prisma.withTenant(user.tenantId, (tx) =>
      tx.platformInvoice.findMany({
        where: { tenantId: user.tenantId },
        orderBy: { issuedAt: 'desc' },
      }),
    );
  }

  async getPlatformInvoicePdf(
    user: AuthenticatedUser,
    invoiceId: string,
  ): Promise<{ buffer: Buffer; fileName: string }> {
    const inv = await this.prisma.withTenant(user.tenantId, (tx) =>
      tx.platformInvoice.findFirst({
        where: { id: invoiceId, tenantId: user.tenantId },
      }),
    );
    if (!inv) {
      throw new NotFoundException('Platform invoice not found');
    }

    const companyName =
      process.env.PLATFORM_LEGAL_NAME || 'Pooja POS Technologies Pvt. Ltd.';
    const companyAddress =
      process.env.PLATFORM_ADDRESS || 'Indiranagar, Bengaluru, Karnataka 560038';
    const companyGstin = process.env.PLATFORM_GSTIN || '29AABCP1234F1Z5';
    const companyState = process.env.PLATFORM_STATE || 'Karnataka';

    const fmt = (paise: number) => `Rs.${(paise / 100).toFixed(2)}`;
    const lines: Array<{ text: string; bold?: boolean }> = [
      { text: `TAX INVOICE - ${inv.number}`, bold: true },
      { text: `From: ${companyName}` },
      { text: `Address: ${companyAddress}` },
      { text: `GSTIN: ${companyGstin} | State: ${companyState}` },
      { text: '-'.repeat(85) },
      { text: `Bill To: ${inv.customerLegalName ?? 'Customer'}` },
      { text: `Customer GSTIN: ${inv.customerGstin ?? 'Unregistered'}` },
      { text: `Customer State: ${inv.customerState ?? 'N/A'}` },
      { text: `Invoice Date: ${inv.issuedAt.toISOString().slice(0, 10)} | FY: ${inv.financialYear}` },
      { text: `Payment Ref: ${inv.razorpayPaymentId ?? 'N/A'}` },
      { text: '-'.repeat(85) },
      { text: `Plan: ${inv.plan} (${inv.outlets} outlet(s))` },
      { text: `Billing Period: ${inv.period}` },
      { text: `Base Amount: ${fmt(inv.amountPaise)}` },
      ...(inv.igstPaise > 0
        ? [{ text: `IGST (${(inv.gstRateBp / 100).toFixed(0)}%): ${fmt(inv.igstPaise)}` }]
        : [
            { text: `CGST (${(inv.gstRateBp / 200).toFixed(0)}%): ${fmt(inv.cgstPaise)}` },
            { text: `SGST (${(inv.gstRateBp / 200).toFixed(0)}%): ${fmt(inv.sgstPaise)}` },
          ]),
      { text: '-'.repeat(85) },
      { text: `Total Paid: ${fmt(inv.totalPaise)}`, bold: true },
    ];

    const streamOps: string[] = ['BT'];
    let y = 760;
    for (const line of lines) {
      const font = line.bold ? '/F2' : '/F1';
      const escaped = line.text
        .replace(/[^\x20-\x7E]/g, ' ')
        .replaceAll('\\', '\\\\')
        .replaceAll('(', '\\(')
        .replaceAll(')', '\\)');
      streamOps.push(`${font} 9 Tf 1 0 0 1 36 ${y} Tm (${escaped}) Tj`);
      y -= 16;
    }
    streamOps.push('ET');
    const streamStr = streamOps.join('\n');

    const objects: string[] = [];
    objects[1] = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
    objects[2] = '2 0 obj\n<< /Type /Pages /Kids [5 0 R] /Count 1 >>\nendobj\n';
    objects[3] =
      '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n';
    objects[4] =
      '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>\nendobj\n';
    objects[5] =
      '5 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 6 0 R >>\nendobj\n';
    objects[6] =
      `6 0 obj\n<< /Length ${Buffer.byteLength(streamStr, 'ascii')} >>\nstream\n${streamStr}\nendstream\nendobj\n`;

    let pdf = '%PDF-1.4\n';
    const offsets: number[] = [0];
    for (let id = 1; id < objects.length; id += 1) {
      offsets[id] = Buffer.byteLength(pdf, 'ascii');
      pdf += objects[id];
    }
    const xrefOffset = Buffer.byteLength(pdf, 'ascii');
    pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
    for (let id = 1; id < objects.length; id += 1) {
      pdf += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

    return {
      buffer: Buffer.from(pdf, 'ascii'),
      fileName: `platform-invoice-${inv.number}.pdf`,
    };
  }

  private async issuePlatformInvoice(params: {
    tenantId: string;
    plan: string;
    outlets: number;
    period: string;
    amountPaise: number;
    customerGstin: string | null;
    customerLegalName: string | null;
    customerState: string | null;
    razorpayPaymentId: string;
  }) {
    const existing = await this.ownerPrisma.platformInvoice.findUnique({
      where: { razorpayPaymentId: params.razorpayPaymentId },
    });
    if (existing) {
      return existing;
    }

    const now = new Date();
    const istDate = new Date(now.getTime() + 330 * 60_000);
    const istYear = istDate.getUTCFullYear();
    const istMonth = istDate.getUTCMonth() + 1; // 1..12
    const fyStart = istMonth >= 4 ? istYear : istYear - 1;
    const fyEnd = (fyStart + 1) % 100;
    const financialYear = `${fyStart}-${String(fyEnd).padStart(2, '0')}`;
    const fyShort = `${String(fyStart % 100).padStart(2, '0')}${String(fyEnd).padStart(2, '0')}`;

    const gstRateBp = 1800;
    const gstPaise = Number(
      (BigInt(params.amountPaise) * BigInt(gstRateBp) * 2n + 10000n) / 20000n,
    );
    const platformState = (
      process.env.PLATFORM_STATE || 'Karnataka'
    ).trim().toLowerCase();
    const custState = params.customerState?.trim().toLowerCase() ?? '';
    const isInterState = Boolean(custState) && custState !== platformState;

    const cgstPaise = isInterState ? 0 : Math.floor(gstPaise / 2);
    const sgstPaise = isInterState ? 0 : gstPaise - cgstPaise;
    const igstPaise = isInterState ? gstPaise : 0;
    const totalPaise = params.amountPaise + cgstPaise + sgstPaise + igstPaise;

    return this.ownerPrisma.$transaction(async (tx) => {
      const seqRow = await tx.platformInvoiceSequence.upsert({
        where: { financialYear },
        create: { financialYear, lastSeq: 1 },
        update: { lastSeq: { increment: 1 } },
      });
      const number = `PLT${fyShort}-${String(seqRow.lastSeq).padStart(5, '0')}`;

      return tx.platformInvoice.create({
        data: {
          tenantId: params.tenantId,
          number,
          financialYear,
          issuedAt: now,
          plan: params.plan,
          outlets: params.outlets,
          period: params.period,
          amountPaise: params.amountPaise,
          gstRateBp,
          cgstPaise,
          sgstPaise,
          igstPaise,
          totalPaise,
          customerGstin: params.customerGstin,
          customerLegalName: params.customerLegalName,
          customerState: params.customerState,
          razorpayPaymentId: params.razorpayPaymentId,
        },
      });
    });
  }
}
