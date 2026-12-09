import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { TenantStatus } from '@prisma/client';
import { TransactionalEmailService } from '../messaging/transactional-email.service.js';
import { PrismaMigrateService } from '../prisma/prisma-migrate.service.js';
import { RedisService } from '../redis/redis.service.js';

export const UPGRADE_URL = '/app/settings/billing';
const CACHE_TTL_SECONDS = 60;
const GRACE_PERIOD_DAYS = 7;

export interface EntitlementPlanSnapshot {
  id: string;
  code: string;
  name: string;
  maxOutlets: number;
  maxUsersPerOutlet: number;
  maxUsers: number;
  modules: string[];
}

export interface EntitlementSnapshot {
  tenantId: string;
  status: TenantStatus;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  graceEndsAt: string | null;
  outletsPurchased: number | null;
  plan: EntitlementPlanSnapshot | null;
  moduleOverrides: Record<string, boolean>;
}

function parseModules(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((v): v is string => typeof v === 'string');
  }
  if (raw && typeof raw === 'object') {
    return Object.entries(raw as Record<string, unknown>)
      .filter(([, enabled]) => Boolean(enabled))
      .map(([k]) => k);
  }
  return [];
}

@Injectable()
export class EntitlementService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EntitlementService.name);
  private expiryTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly ownerPrisma: PrismaMigrateService,
    private readonly redis: RedisService,
    @Optional() private readonly transactionalEmail?: TransactionalEmailService,
  ) {}

  onModuleInit(): void {
    if (process.env.DISABLE_TRIAL_EXPIRY_JOB === 'true') {
      return;
    }
    this.expiryTimer = setInterval(() => {
      void this.processTrialAndGraceExpiries().catch((err: unknown) => {
        this.logger.warn(`Trial/grace expiry job failed: ${String(err)}`);
      });
    }, 60 * 60_000);
    this.expiryTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.expiryTimer) {
      clearInterval(this.expiryTimer);
      this.expiryTimer = null;
    }
  }

  private cacheKey(tenantId: string): string {
    return `entitlement:${tenantId}`;
  }

  async clearCache(tenantId: string): Promise<void> {
    try {
      await this.redis.del(this.cacheKey(tenantId));
    } catch {
      // Redis cache clear is best-effort
    }
  }

  async getEntitlements(tenantId: string): Promise<EntitlementSnapshot> {
    const key = this.cacheKey(tenantId);
    try {
      const cached = await this.redis.get(key);
      if (cached) {
        return JSON.parse(cached) as EntitlementSnapshot;
      }
    } catch {
      // Fall back to DB if Redis is unavailable
    }

    const [tenant, outlets, flags] = await Promise.all([
      this.ownerPrisma.tenant.findUnique({
        where: { id: tenantId },
        include: { plan: true },
      }),
      this.ownerPrisma.outlet.findMany({
        where: { tenantId, archivedAt: null },
        select: { businessType: true },
      }),
      this.ownerPrisma.featureFlag.findMany({
        where: {
          OR: [{ targetTenantId: tenantId }, { targetTenantId: null }],
        },
      }),
    ]);

    if (!tenant) {
      throw new NotFoundException('Tenant not found');
    }

    const businessTypes = new Set(outlets.map((o) => o.businessType));
    const moduleOverrides: Record<string, boolean> = {};
    // Apply business-type flags first, then tenant-specific flags take precedence
    for (const f of flags) {
      if (!f.targetTenantId && f.businessType && businessTypes.has(f.businessType)) {
        moduleOverrides[f.module] = f.enabled;
      }
    }
    for (const f of flags) {
      if (f.targetTenantId === tenantId) {
        moduleOverrides[f.module] = f.enabled;
      }
    }

    const snapshot: EntitlementSnapshot = {
      tenantId: tenant.id,
      status: tenant.status,
      trialEndsAt: tenant.trialEndsAt?.toISOString() ?? null,
      currentPeriodEnd: tenant.currentPeriodEnd?.toISOString() ?? null,
      graceEndsAt: tenant.graceEndsAt?.toISOString() ?? null,
      outletsPurchased: tenant.outletsPurchased ?? null,
      plan: tenant.plan
        ? {
            id: tenant.plan.id,
            code: tenant.plan.code,
            name: tenant.plan.name,
            maxOutlets: tenant.plan.maxOutlets,
            maxUsersPerOutlet: tenant.plan.maxUsersPerOutlet,
            maxUsers: tenant.plan.maxUsers,
            modules: parseModules(tenant.plan.modules),
          }
        : null,
      moduleOverrides,
    };

    try {
      await this.redis.set(
        key,
        JSON.stringify(snapshot),
        'EX',
        CACHE_TTL_SECONDS,
      );
    } catch {
      // Ignore Redis write failure
    }

    return snapshot;
  }

  async isReadOnly(tenantId: string): Promise<boolean> {
    const snapshot = await this.getEntitlements(tenantId);
    return (
      snapshot.status === TenantStatus.SUSPENDED ||
      snapshot.status === TenantStatus.CANCELLED
    );
  }

  async hasModule(tenantId: string, moduleName: string): Promise<boolean> {
    const snapshot = await this.getEntitlements(tenantId);
    if (
      snapshot.moduleOverrides &&
      Object.prototype.hasOwnProperty.call(snapshot.moduleOverrides, moduleName)
    ) {
      return Boolean(snapshot.moduleOverrides[moduleName]);
    }
    if (!snapshot.plan) return false;
    return snapshot.plan.modules.includes(moduleName);
  }

  async assertModule(tenantId: string, moduleName: string): Promise<void> {
    const allowed = await this.hasModule(tenantId, moduleName);
    if (!allowed) {
      throw new ForbiddenException({
        code: 'MODULE_NOT_IN_PLAN',
        message: `The "${moduleName}" module is not included in your current plan.`,
        upgradeUrl: UPGRADE_URL,
      });
    }
  }

  async canCreateOutlet(tenantId: string): Promise<{
    allowed: boolean;
    current: number;
    limit: number;
    planName: string | null;
  }> {
    const snapshot = await this.getEntitlements(tenantId);
    if (!snapshot.plan) {
      return { allowed: false, current: 0, limit: 0, planName: null };
    }

    const limit =
      snapshot.outletsPurchased !== null
        ? Math.min(snapshot.plan.maxOutlets, snapshot.outletsPurchased)
        : snapshot.plan.maxOutlets;

    const current = await this.ownerPrisma.outlet.count({
      where: { tenantId, archivedAt: null },
    });

    return {
      allowed: current < limit,
      current,
      limit,
      planName: snapshot.plan.name,
    };
  }

  async assertCanCreateOutlet(tenantId: string): Promise<void> {
    const check = await this.canCreateOutlet(tenantId);
    if (!check.planName) {
      throw new ForbiddenException({
        code: 'PLAN_LIMIT',
        message: 'Tenant has no active plan assigned.',
        upgradeUrl: UPGRADE_URL,
      });
    }
    if (!check.allowed) {
      throw new ForbiddenException({
        code: 'PLAN_LIMIT',
        message: `Outlet limit reached: your ${check.planName} plan allows a maximum of ${check.limit} outlet(s).`,
        upgradeUrl: UPGRADE_URL,
      });
    }
  }

  async canCreateUser(tenantId: string): Promise<{
    allowed: boolean;
    current: number;
    limit: number;
    planName: string | null;
  }> {
    const snapshot = await this.getEntitlements(tenantId);
    if (!snapshot.plan) {
      return { allowed: false, current: 0, limit: 0, planName: null };
    }

    const [activeOutlets, activeUsers] = await Promise.all([
      this.ownerPrisma.outlet.count({ where: { tenantId, archivedAt: null } }),
      this.ownerPrisma.appUser.count({ where: { tenantId, archivedAt: null } }),
    ]);

    const effectiveOutlets = Math.max(1, activeOutlets);
    const limit = effectiveOutlets * snapshot.plan.maxUsersPerOutlet;

    return {
      allowed: activeUsers < limit,
      current: activeUsers,
      limit,
      planName: snapshot.plan.name,
    };
  }

  async assertCanCreateUser(tenantId: string): Promise<void> {
    const check = await this.canCreateUser(tenantId);
    if (!check.planName) {
      throw new ForbiddenException({
        code: 'PLAN_LIMIT',
        message: 'Tenant has no active plan assigned.',
        upgradeUrl: UPGRADE_URL,
      });
    }
    if (!check.allowed) {
      throw new ForbiddenException({
        code: 'PLAN_LIMIT',
        message: `User limit reached: your ${check.planName} plan allows a maximum of ${check.limit} active user(s).`,
        upgradeUrl: UPGRADE_URL,
      });
    }
  }

  async validatePlanChange(
    tenantId: string,
    newPlanId: string,
    newOutletsPurchased?: number | null,
  ): Promise<void> {
    const newPlan = await this.ownerPrisma.plan.findFirst({
      where: { id: newPlanId, archivedAt: null },
    });
    if (!newPlan) {
      throw new NotFoundException('Target plan not found');
    }

    const [activeOutlets, activeUsers] = await Promise.all([
      this.ownerPrisma.outlet.count({ where: { tenantId, archivedAt: null } }),
      this.ownerPrisma.appUser.count({ where: { tenantId, archivedAt: null } }),
    ]);

    const newOutletLimit =
      newOutletsPurchased !== undefined && newOutletsPurchased !== null
        ? Math.min(newPlan.maxOutlets, newOutletsPurchased)
        : newPlan.maxOutlets;

    const effectiveOutlets = Math.max(1, Math.min(activeOutlets, newOutletLimit));
    const newUserLimit = effectiveOutlets * newPlan.maxUsersPerOutlet;

    const toArchive: string[] = [];
    if (activeOutlets > newOutletLimit) {
      toArchive.push(
        `Archive ${activeOutlets - newOutletLimit} outlet(s) (currently ${activeOutlets}, ${newPlan.name} allows ${newOutletLimit})`,
      );
    }
    if (activeUsers > newUserLimit) {
      toArchive.push(
        `Archive ${activeUsers - newUserLimit} user(s) (currently ${activeUsers}, ${newPlan.name} allows ${newUserLimit})`,
      );
    }

    if (toArchive.length > 0) {
      throw new BadRequestException({
        code: 'DOWNGRADE_BLOCKED',
        message: `Cannot switch to ${newPlan.name} plan while usage exceeds limits: ${toArchive.join('; ')}.`,
        toArchive,
      });
    }
  }

  async changeTenantPlan(
    tenantId: string,
    newPlanId: string,
    newOutletsPurchased?: number | null,
  ) {
    await this.validatePlanChange(tenantId, newPlanId, newOutletsPurchased);
    const updated = await this.ownerPrisma.tenant.update({
      where: { id: tenantId },
      data: {
        planId: newPlanId,
        ...(newOutletsPurchased !== undefined
          ? { outletsPurchased: newOutletsPurchased }
          : {}),
      },
    });
    await this.clearCache(tenantId);
    return updated;
  }

  async markPaymentFailed(tenantId: string, now = new Date()): Promise<void> {
    const graceEndsAt = new Date(
      now.getTime() + GRACE_PERIOD_DAYS * 24 * 60 * 60_000,
    );
    await this.ownerPrisma.tenant.update({
      where: { id: tenantId },
      data: {
        status: TenantStatus.PAST_DUE,
        graceEndsAt,
      },
    });
    await this.clearCache(tenantId);
  }

  async processTrialAndGraceExpiries(now = new Date()): Promise<{
    suspendedTrials: number;
    suspendedGrace: number;
    trialEndingNotified: number;
  }> {
    const expiredTrials = await this.ownerPrisma.tenant.findMany({
      where: {
        status: { in: [TenantStatus.TRIAL, TenantStatus.TRIALING] },
        trialEndsAt: { lte: now },
      },
      select: { id: true },
    });

    const expiredGrace = await this.ownerPrisma.tenant.findMany({
      where: {
        status: TenantStatus.PAST_DUE,
        graceEndsAt: { lte: now },
      },
      select: { id: true },
    });

    const allIds = [
      ...expiredTrials.map((t) => t.id),
      ...expiredGrace.map((t) => t.id),
    ];

    if (allIds.length > 0) {
      await this.ownerPrisma.tenant.updateMany({
        where: { id: { in: allIds } },
        data: { status: TenantStatus.SUSPENDED },
      });
      await Promise.all(allIds.map((id) => this.clearCache(id)));
    }

    let trialEndingNotified = 0;
    if (this.transactionalEmail) {
      const threeDaysOut = new Date(now.getTime() + 3 * 24 * 60 * 60_000);
      const endingSoon = await this.ownerPrisma.tenant.findMany({
        where: {
          status: { in: [TenantStatus.TRIAL, TenantStatus.TRIALING] },
          trialEndsAt: { gt: now, lte: threeDaysOut },
        },
        select: { id: true, name: true, trialEndsAt: true },
      });

      const dashboardUrl =
        process.env.DASHBOARD_URL || 'http://localhost:3001';
      for (const t of endingSoon) {
        const dedupKey = `trial-ending-email:${t.id}`;
        const alreadySent = await this.redis.get(dedupKey).catch(() => null);
        if (alreadySent) continue;

        const owner = await this.ownerPrisma.appUser.findFirst({
          where: { tenantId: t.id, archivedAt: null },
          orderBy: { createdAt: 'asc' },
          select: { email: true },
        });
        if (!owner?.email) continue;

        const daysLeft = Math.max(
          1,
          Math.ceil(
            ((t.trialEndsAt?.getTime() ?? now.getTime()) - now.getTime()) /
              (24 * 60 * 60_000),
          ),
        );
        await this.transactionalEmail
          .sendTrialEnding(owner.email, {
            businessName: t.name,
            daysLeft,
            upgradeUrl: `${dashboardUrl}/app/settings/subscription`,
          })
          .catch(() => undefined);
        await this.redis
          .set(dedupKey, '1', 'EX', 4 * 24 * 60 * 60)
          .catch(() => undefined);
        trialEndingNotified += 1;
      }
    }

    return {
      suspendedTrials: expiredTrials.length,
      suspendedGrace: expiredGrace.length,
      trialEndingNotified,
    };
  }
}
