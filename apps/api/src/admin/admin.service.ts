import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  type Plan,
  type Prisma,
  SuperAdminRole,
  TenantStatus,
} from '@prisma/client';
import * as argon2 from 'argon2';
import { randomUUID } from 'crypto';
import { maskPhone } from '../audit/audit.service.js';
import { RateLimiterService } from '../auth/rate-limiter.service.js';
import { EntitlementService } from '../entitlement/entitlement.service.js';
import { PrismaAdminService } from '../prisma/prisma-admin.service.js';
import { PrismaMigrateService } from '../prisma/prisma-migrate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';
import {
  ADMIN_IDLE_TIMEOUT_SECONDS,
  type AdminLoginResponse,
  type AuthenticatedSuperAdmin,
  type PaginatedAdminTenantsResponse,
  SUPER_ADMIN_JWT_AUDIENCE,
  type SuperAdminJwtPayload,
  getSuperAdminJwtSecret,
} from './admin.types.js';
import type {
  AdminAuditLogsQueryDto,
  AdminChangePlanDto,
  AdminLoginDto,
  CreateAdminPlanDto,
  CreateFeatureFlagDto,
  ExtendTrialDto,
  GetAdminTenantsQueryDto,
  ImpersonateTenantDto,
  SuspendTenantDto,
  UpdateAdminPlanDto,
  VerifyTotpChallengeDto,
} from './dto/admin.dto.js';
import {
  buildOtpAuthUri,
  generateBackupCodes,
  generateBase32Secret,
  verifyTotpCode,
} from './totp.util.js';

function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  const visible = local.slice(0, 2);
  return `${visible}***@${domain}`;
}

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly prismaAdmin: PrismaAdminService,
    private readonly ownerPrisma: PrismaMigrateService,
    private readonly jwtService: JwtService,
    private readonly rateLimiter: RateLimiterService,
    private readonly redis: RedisService,
    private readonly entitlementService: EntitlementService,
  ) {}

  private async writeAdminAudit(params: {
    adminId: string;
    action: string;
    targetType: string;
    targetId?: string | null;
    targetTenantId?: string | null;
    metadata?: Record<string, unknown>;
    ip?: string | null;
  }): Promise<void> {
    await this.ownerPrisma.adminAuditLog.create({
      data: {
        adminId: params.adminId,
        action: params.action,
        targetType: params.targetType,
        targetId: params.targetId ?? null,
        targetTenantId: params.targetTenantId ?? null,
        metadata: (params.metadata ?? {}) as Prisma.InputJsonValue,
        ipAddress: params.ip ?? null,
      },
    });
  }

  private async verifySecondFactor(
    admin: {
      id: string;
      totpSecret: string | null;
      backupCodesHash: Prisma.JsonValue;
    },
    code: string,
  ): Promise<boolean> {
    if (admin.totpSecret && verifyTotpCode(admin.totpSecret, code)) {
      return true;
    }

    const hashes = Array.isArray(admin.backupCodesHash)
      ? (admin.backupCodesHash as string[])
      : [];
    const normalized = code.trim().toUpperCase();
    for (let i = 0; i < hashes.length; i += 1) {
      if (await argon2.verify(hashes[i], normalized)) {
        const remaining = [...hashes.slice(0, i), ...hashes.slice(i + 1)];
        await this.ownerPrisma.superAdmin.update({
          where: { id: admin.id },
          data: { backupCodesHash: remaining },
        });
        return true;
      }
    }
    return false;
  }

  private async issueAdminSession(
    admin: {
      id: string;
      email: string;
      role: SuperAdminRole;
      totpEnabled: boolean;
    },
    ip: string,
  ): Promise<AdminLoginResponse> {
    const jti = randomUUID();
    try {
      await this.redis.set(
        `admin:session:${jti}`,
        admin.id,
        'EX',
        ADMIN_IDLE_TIMEOUT_SECONDS,
      );
    } catch {
      // Redis best-effort
    }

    const accessToken = await this.jwtService.signAsync(
      {
        sub: admin.id,
        adminId: admin.id,
        email: admin.email,
        role: admin.role,
        jti,
        tokenType: 'super_admin',
      } satisfies SuperAdminJwtPayload,
      {
        secret: getSuperAdminJwtSecret(),
        audience: SUPER_ADMIN_JWT_AUDIENCE,
        expiresIn: '8h',
      },
    );

    await this.writeAdminAudit({
      adminId: admin.id,
      action: 'ADMIN_LOGIN',
      targetType: 'super_admin',
      targetId: admin.id,
      ip,
    });

    return {
      accessToken,
      admin: {
        id: admin.id,
        email: admin.email,
        role: admin.role,
        totpEnabled: admin.totpEnabled,
      },
    };
  }

  // ======================== AUTH & TOTP ========================

  async login(dto: AdminLoginDto, ip: string): Promise<AdminLoginResponse> {
    const email = dto.email.trim().toLowerCase();
    await this.rateLimiter.checkAdminLoginRateLimit(email, ip);

    const admin = await this.prisma.superAdmin.findUnique({
      where: { email },
    });

    if (!admin) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const passwordMatches = await argon2.verify(admin.passwordHash, dto.password);
    if (!passwordMatches) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (admin.totpEnabled) {
      const secondFactor = dto.totpCode || dto.backupCode;
      if (!secondFactor) {
        const challengeToken = await this.jwtService.signAsync(
          {
            sub: admin.id,
            adminId: admin.id,
            email: admin.email,
            role: admin.role,
            tokenType: 'super_admin_totp_challenge',
          } satisfies SuperAdminJwtPayload,
          {
            secret: getSuperAdminJwtSecret(),
            audience: SUPER_ADMIN_JWT_AUDIENCE,
            expiresIn: '5m',
          },
        );
        return {
          requiresTotp: true,
          challengeToken,
          admin: {
            id: admin.id,
            email: admin.email,
            role: admin.role,
            totpEnabled: true,
          },
        };
      }

      const valid = await this.verifySecondFactor(admin, secondFactor);
      if (!valid) {
        throw new UnauthorizedException('Invalid TOTP or backup code');
      }
    }

    return this.issueAdminSession(admin, ip);
  }

  async verifyTotpChallenge(
    dto: VerifyTotpChallengeDto,
    ip: string,
  ): Promise<AdminLoginResponse> {
    let payload: SuperAdminJwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<SuperAdminJwtPayload>(
        dto.challengeToken,
        {
          secret: getSuperAdminJwtSecret(),
          audience: SUPER_ADMIN_JWT_AUDIENCE,
        },
      );
    } catch {
      throw new UnauthorizedException('Invalid or expired TOTP challenge');
    }

    if (payload.tokenType !== 'super_admin_totp_challenge') {
      throw new UnauthorizedException('Invalid challenge token');
    }

    const admin = await this.prisma.superAdmin.findUnique({
      where: { id: payload.adminId },
    });
    if (!admin) {
      throw new UnauthorizedException('Admin not found');
    }

    const valid = await this.verifySecondFactor(admin, dto.code);
    if (!valid) {
      throw new UnauthorizedException('Invalid TOTP or backup code');
    }

    return this.issueAdminSession(admin, ip);
  }

  async enrollTotp(adminId: string, ip: string) {
    const admin = await this.ownerPrisma.superAdmin.findUniqueOrThrow({
      where: { id: adminId },
    });
    const secret = generateBase32Secret();
    const backupCodes = generateBackupCodes(8);
    const backupHashes = await Promise.all(
      backupCodes.map((c) => argon2.hash(c)),
    );

    await this.ownerPrisma.superAdmin.update({
      where: { id: adminId },
      data: {
        totpSecret: secret,
        totpEnabled: false,
        backupCodesHash: backupHashes,
      },
    });

    await this.writeAdminAudit({
      adminId,
      action: 'ADMIN_TOTP_ENROLLED',
      targetType: 'super_admin',
      targetId: adminId,
      ip,
    });

    return {
      secret,
      otpauthUrl: buildOtpAuthUri(admin.email, secret),
      backupCodes,
    };
  }

  async confirmTotp(adminId: string, code: string, ip: string) {
    const admin = await this.ownerPrisma.superAdmin.findUniqueOrThrow({
      where: { id: adminId },
    });
    if (!admin.totpSecret) {
      throw new BadRequestException('TOTP enrolment not started');
    }
    if (!verifyTotpCode(admin.totpSecret, code)) {
      throw new BadRequestException('Invalid TOTP code');
    }

    await this.ownerPrisma.superAdmin.update({
      where: { id: adminId },
      data: { totpEnabled: true },
    });

    await this.writeAdminAudit({
      adminId,
      action: 'ADMIN_TOTP_ENABLED',
      targetType: 'super_admin',
      targetId: adminId,
      ip,
    });

    return { totpEnabled: true };
  }

  // ======================== DASHBOARD ========================

  async getPlatformDashboard() {
    const now = new Date();
    const monthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    );
    const eightWeeksAgo = new Date(now.getTime() - 56 * 86_400_000);

    const [
      tenants,
      activeOutlets,
      failedEventsThisMonth,
      activationCounts,
    ] = await Promise.all([
      this.prismaAdmin.tenant.findMany({
        include: { plan: true },
      }),
      this.prismaAdmin.outlet.count({
        where: { archivedAt: null },
      }),
      this.prismaAdmin.razorpayEvent.count({
        where: {
          eventType: 'payment.failed',
          createdAt: { gte: monthStart },
        },
      }),
      this.ownerPrisma.activationEvent.groupBy({
        by: ['eventType'],
        _count: { _all: true },
      }),
    ]);

    let mrrPaise = 0;
    let activePaidCount = 0;
    let trialCount = 0;
    let pastDueCount = 0;
    let churnedThisMonth = 0;

    const weekCounts = new Map<string, number>();
    for (const t of tenants) {
      if (t.status === TenantStatus.ACTIVE) {
        activePaidCount += 1;
        const unitPrice =
          t.plan?.pricePerOutletPaise || t.plan?.priceMonthlyPaise || 0;
        const outlets = t.outletsPurchased ?? 1;
        mrrPaise += unitPrice * outlets;
      } else if (
        t.status === TenantStatus.TRIAL ||
        t.status === TenantStatus.TRIALING
      ) {
        trialCount += 1;
      } else if (t.status === TenantStatus.PAST_DUE) {
        pastDueCount += 1;
      } else if (
        (t.status === TenantStatus.CANCELLED ||
          t.status === TenantStatus.SUSPENDED) &&
        t.updatedAt >= monthStart
      ) {
        churnedThisMonth += 1;
      }

      if (t.createdAt >= eightWeeksAgo) {
        const d = t.createdAt;
        const day = d.getUTCDay();
        const monday = new Date(
          Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((day + 6) % 7)),
        );
        const weekKey = monday.toISOString().slice(0, 10);
        weekCounts.set(weekKey, (weekCounts.get(weekKey) ?? 0) + 1);
      }
    }

    const totalEver = tenants.length;
    const trialToPaidConversionPercent =
      totalEver > 0 ? Math.round((activePaidCount * 100) / totalEver) : 0;

    const signupsPerWeek = [...weekCounts.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([weekStart, count]) => ({ weekStart, count }));

    const activationMap = new Map(
      activationCounts.map((row) => [row.eventType, row._count._all]),
    );

    return {
      totalTenants: totalEver,
      activePaidTenants: activePaidCount,
      trialTenants: trialCount,
      activeOutlets,
      mrrPaise,
      trialToPaidConversionPercent,
      churnedThisMonth,
      failedPayments: pastDueCount + failedEventsThisMonth,
      signupsPerWeek,
      activationFunnel: {
        signup: activationMap.get('SIGNUP') ?? 0,
        wizardFinished: activationMap.get('WIZARD_FINISHED') ?? 0,
        firstBill: activationMap.get('FIRST_BILL') ?? 0,
        firstDayClosed: activationMap.get('FIRST_DAY_CLOSED') ?? 0,
      },
    };
  }

  // ======================== TENANTS LIST & DETAIL ========================

  async listTenants(query: GetAdminTenantsQueryDto): Promise<PaginatedAdminTenantsResponse> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const search = query.search?.trim();

    const where: Prisma.TenantWhereInput = search
      ? {
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            {
              users: {
                some: {
                  archivedAt: null,
                  phone: { contains: search },
                },
              },
            },
          ],
        }
      : {};

    const [rows, total] = await Promise.all([
      this.prismaAdmin.tenant.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          plan: {
            select: {
              code: true,
              name: true,
            },
          },
          _count: {
            select: {
              outlets: {
                where: { archivedAt: null },
              },
            },
          },
          users: {
            where: {
              archivedAt: null,
              phone: { not: null },
            },
            orderBy: { createdAt: 'asc' },
            take: 1,
            select: {
              phone: true,
            },
          },
        },
      }),
      this.prismaAdmin.tenant.count({ where }),
    ]);

    const items = rows.map((row) => ({
      id: row.id,
      name: row.name,
      status: row.status,
      plan: row.plan ? { code: row.plan.code, name: row.plan.name } : null,
      outletCount: row._count.outlets,
      ownerPhone: row.users[0]?.phone ? maskPhone(row.users[0].phone) : null,
      createdAt: row.createdAt,
    }));

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async getTenantDetail(tenantId: string) {
    const sevenDaysAgo = new Date(Date.now() - 7 * 86_400_000);

    const tenant = await this.prismaAdmin.tenant.findUnique({
      where: { id: tenantId },
      include: {
        plan: true,
        outlets: {
          where: { archivedAt: null },
          select: { id: true, name: true, code: true, businessType: true, createdAt: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!tenant) {
      throw new NotFoundException('Tenant not found');
    }

    const [
      ownerUser,
      usersCount,
      billsLast7DaysCount,
      lastAudit,
      platformInvoices,
      subscriptionEvents,
      openTickets,
      activationEvents,
    ] = await Promise.all([
      this.prismaAdmin.appUser.findFirst({
        where: { tenantId, archivedAt: null },
        orderBy: { createdAt: 'asc' },
        select: { id: true, name: true, phone: true, email: true, lastLoginAt: true },
      }),
      this.prismaAdmin.appUser.count({
        where: { tenantId, archivedAt: null },
      }),
      this.ownerPrisma.invoice.count({
        where: { tenantId, issuedAt: { gte: sevenDaysAgo } },
      }),
      this.ownerPrisma.auditLog.findFirst({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true, action: true },
      }),
      this.prismaAdmin.platformInvoice.findMany({
        where: { tenantId },
        orderBy: { issuedAt: 'desc' },
      }),
      tenant.razorpaySubscriptionId
        ? this.prismaAdmin.razorpayEvent.findMany({
            where: { subscriptionId: tenant.razorpaySubscriptionId },
            orderBy: { createdAt: 'desc' },
            take: 20,
            select: {
              id: true,
              eventId: true,
              eventType: true,
              processedAt: true,
              error: true,
              createdAt: true,
            },
          })
        : Promise.resolve([]),
      this.prismaAdmin.supportTicket.findMany({
        where: { tenantId, status: 'OPEN' },
        orderBy: { createdAt: 'desc' },
      }),
      this.ownerPrisma.activationEvent.findMany({
        where: { tenantId },
        orderBy: { occurredAt: 'asc' },
        select: { id: true, eventType: true, occurredAt: true, metadata: true },
      }),
    ]);

    return {
      tenant: {
        id: tenant.id,
        name: tenant.name,
        status: tenant.status,
        trialEndsAt: tenant.trialEndsAt,
        currentPeriodEnd: tenant.currentPeriodEnd,
        graceEndsAt: tenant.graceEndsAt,
        outletsPurchased: tenant.outletsPurchased,
        cancelAtPeriodEnd: tenant.cancelAtPeriodEnd,
        billingLegalName: tenant.billingLegalName,
        billingGstin: tenant.billingGstin,
        billingState: tenant.billingState,
        createdAt: tenant.createdAt,
      },
      ownerContact: ownerUser
        ? {
            name: ownerUser.name,
            phoneMasked: ownerUser.phone ? maskPhone(ownerUser.phone) : null,
            emailMasked: maskEmail(ownerUser.email),
          }
        : null,
      outlets: tenant.outlets,
      usersCount,
      plan: tenant.plan,
      subscriptionEvents,
      platformInvoices,
      lastActivityAt: lastAudit?.createdAt ?? ownerUser?.lastLoginAt ?? tenant.updatedAt,
      billsLast7DaysCount,
      openTickets,
      activationEvents,
    };
  }

  async revealOwnerContact(tenantId: string, adminId: string, ip: string) {
    const ownerUser = await this.prismaAdmin.appUser.findFirst({
      where: { tenantId, archivedAt: null },
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, phone: true, email: true },
    });
    if (!ownerUser) {
      throw new NotFoundException('Owner contact not found');
    }

    await this.writeAdminAudit({
      adminId,
      action: 'OWNER_CONTACT_REVEALED',
      targetType: 'app_user',
      targetId: ownerUser.id,
      targetTenantId: tenantId,
      ip,
    });

    return {
      name: ownerUser.name,
      phone: ownerUser.phone,
      email: ownerUser.email,
    };
  }

  // ======================== TENANT ACTIONS ========================

  async extendTrial(
    tenantId: string,
    dto: ExtendTrialDto,
    adminId: string,
    adminRole: SuperAdminRole,
    ip: string,
  ) {
    if (adminRole === SuperAdminRole.SUPPORT && dto.days > 14) {
      throw new ForbiddenException(
        'SUPPORT role can extend trial by at most 14 days',
      );
    }

    const tenant = await this.ownerPrisma.tenant.findUnique({
      where: { id: tenantId },
    });
    if (!tenant) {
      throw new NotFoundException('Tenant not found');
    }

    const base =
      tenant.trialEndsAt && tenant.trialEndsAt.getTime() > Date.now()
        ? tenant.trialEndsAt.getTime()
        : Date.now();
    const newTrialEndsAt = new Date(base + dto.days * 86_400_000);

    const updated = await this.ownerPrisma.tenant.update({
      where: { id: tenantId },
      data: {
        trialEndsAt: newTrialEndsAt,
        ...(tenant.status === TenantStatus.SUSPENDED
          ? { status: TenantStatus.TRIALING }
          : {}),
      },
    });
    await this.entitlementService.clearCache(tenantId);

    await this.writeAdminAudit({
      adminId,
      action: 'TRIAL_EXTENDED',
      targetType: 'tenant',
      targetId: tenantId,
      targetTenantId: tenantId,
      metadata: { days: dto.days, newTrialEndsAt: newTrialEndsAt.toISOString() },
      ip,
    });

    return updated;
  }

  async changeTenantPlan(
    tenantId: string,
    dto: AdminChangePlanDto,
    adminId: string,
    ip: string,
  ) {
    const [tenant, plan] = await Promise.all([
      this.ownerPrisma.tenant.findUnique({ where: { id: tenantId } }),
      this.ownerPrisma.plan.findFirst({
        where: { id: dto.planId, archivedAt: null },
      }),
    ]);
    if (!tenant) throw new NotFoundException('Tenant not found');
    if (!plan) throw new NotFoundException('Plan not found');

    const updated = await this.ownerPrisma.tenant.update({
      where: { id: tenantId },
      data: {
        planId: plan.id,
        ...(dto.outlets !== undefined ? { outletsPurchased: dto.outlets } : {}),
        pendingPlanId: null,
        pendingOutlets: null,
      },
    });
    await this.entitlementService.clearCache(tenantId);

    await this.writeAdminAudit({
      adminId,
      action: 'TENANT_PLAN_CHANGED',
      targetType: 'tenant',
      targetId: tenantId,
      targetTenantId: tenantId,
      metadata: {
        previousPlanId: tenant.planId,
        newPlanId: plan.id,
        outlets: dto.outlets ?? null,
        note: dto.note,
      },
      ip,
    });

    return updated;
  }

  async suspendTenant(
    tenantId: string,
    dto: SuspendTenantDto,
    adminId: string,
    ip: string,
  ) {
    const tenant = await this.ownerPrisma.tenant.findUnique({
      where: { id: tenantId },
    });
    if (!tenant) throw new NotFoundException('Tenant not found');

    const updated = await this.ownerPrisma.tenant.update({
      where: { id: tenantId },
      data: { status: TenantStatus.SUSPENDED },
    });
    await this.entitlementService.clearCache(tenantId);

    await this.writeAdminAudit({
      adminId,
      action: 'TENANT_SUSPENDED',
      targetType: 'tenant',
      targetId: tenantId,
      targetTenantId: tenantId,
      metadata: { reason: dto.reason ?? null },
      ip,
    });

    return updated;
  }

  async unsuspendTenant(tenantId: string, adminId: string, ip: string) {
    const tenant = await this.ownerPrisma.tenant.findUnique({
      where: { id: tenantId },
    });
    if (!tenant) throw new NotFoundException('Tenant not found');

    const nextStatus = tenant.razorpaySubscriptionId
      ? TenantStatus.ACTIVE
      : TenantStatus.TRIALING;

    const updated = await this.ownerPrisma.tenant.update({
      where: { id: tenantId },
      data: { status: nextStatus, graceEndsAt: null },
    });
    await this.entitlementService.clearCache(tenantId);

    await this.writeAdminAudit({
      adminId,
      action: 'TENANT_UNSUSPENDED',
      targetType: 'tenant',
      targetId: tenantId,
      targetTenantId: tenantId,
      metadata: { nextStatus },
      ip,
    });

    return updated;
  }

  async resetOwnerOtpLockout(tenantId: string, adminId: string, ip: string) {
    const owners = await this.prismaAdmin.appUser.findMany({
      where: { tenantId, archivedAt: null, phone: { not: null } },
      orderBy: { createdAt: 'asc' },
      take: 1,
      select: { id: true, phone: true },
    });
    if (owners.length === 0) {
      throw new NotFoundException('No owner user found for tenant');
    }

    for (const owner of owners) {
      if (owner.phone) {
        const keys = await this.redis.keys(`*${owner.phone}*`).catch(() => []);
        if (keys.length > 0) {
          await this.redis.del(...keys).catch(() => undefined);
        }
      }
    }

    await this.writeAdminAudit({
      adminId,
      action: 'OWNER_OTP_LOCKOUT_RESET',
      targetType: 'tenant',
      targetId: tenantId,
      targetTenantId: tenantId,
      ip,
    });

    return { reset: true, ownerCount: owners.length };
  }

  async impersonateTenant(
    tenantId: string,
    dto: ImpersonateTenantDto,
    admin: AuthenticatedSuperAdmin,
    ip: string,
  ) {
    if (admin.role === SuperAdminRole.SUPPORT && dto.mode === 'FULL') {
      throw new ForbiddenException(
        'SUPPORT role may only impersonate in READ_ONLY mode',
      );
    }

    const tenant = await this.ownerPrisma.tenant.findUnique({
      where: { id: tenantId },
    });
    if (!tenant) {
      throw new NotFoundException('Tenant not found');
    }

    const targetUser = dto.userId
      ? await this.ownerPrisma.appUser.findFirst({
          where: {
            id: dto.userId,
            tenantId,
            archivedAt: null,
            status: 'ACTIVE',
          },
          include: { role: { select: { name: true } } },
        })
      : await this.ownerPrisma.appUser.findFirst({
          where: {
            tenantId,
            archivedAt: null,
            status: 'ACTIVE',
          },
          orderBy: { createdAt: 'asc' },
          include: { role: { select: { name: true } } },
        });

    if (!targetUser) {
      throw new NotFoundException('Target customer user not found');
    }

    const expiresAt = new Date(Date.now() + 30 * 60_000);
    const reason = dto.reason.trim();
    const accessToken = await this.jwtService.signAsync(
      {
        userId: targetUser.id,
        tenantId,
        role: targetUser.role.name,
        permissions: [],
        impersonatedBy: admin.adminId,
        impersonatedByName: admin.email,
        impersonationMode: dto.mode,
        impersonationReason: reason,
        impersonationExpiresAt: expiresAt.toISOString(),
      },
      {
        secret: process.env.JWT_SECRET,
        expiresIn: '30m',
      },
    );

    await Promise.all([
      this.writeAdminAudit({
        adminId: admin.adminId,
        action: 'IMPERSONATION_STARTED',
        targetType: 'app_user',
        targetId: targetUser.id,
        targetTenantId: tenantId,
        metadata: { mode: dto.mode, reason },
        ip,
      }),
      this.ownerPrisma.auditLog.create({
        data: {
          tenant: { connect: { id: tenantId } },
          user: { connect: { id: targetUser.id } },
          action: 'SUPPORT_SESSION_STARTED',
          entityType: 'tenant',
          entityId: tenantId,
          ip,
          metadata: {
            message: `Support viewed your account: ${reason}`,
            impersonatedBy: admin.adminId,
            adminEmail: admin.email,
            mode: dto.mode,
            reason,
          },
        },
      }),
    ]);

    return {
      accessToken,
      expiresAt: expiresAt.toISOString(),
      mode: dto.mode,
      reason,
      user: {
        id: targetUser.id,
        name: targetUser.name,
        role: targetUser.role.name,
      },
    };
  }

  // ======================== PLANS CRUD ========================

  async listPlans(): Promise<Plan[]> {
    return this.prismaAdmin.plan.findMany({
      where: { archivedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { pricePerOutletPaise: 'asc' }],
    });
  }

  async createPlan(dto: CreateAdminPlanDto, adminId: string, ip: string) {
    const existing = await this.ownerPrisma.plan.findUnique({
      where: { code: dto.code.trim() },
    });
    if (existing) {
      throw new ConflictException(`Plan code "${dto.code}" already exists`);
    }

    const created = await this.ownerPrisma.plan.create({
      data: {
        code: dto.code.trim(),
        name: dto.name.trim(),
        pricePerOutletPaise: dto.pricePerOutletPaise,
        priceMonthlyPaise: dto.pricePerOutletPaise,
        billingPeriod: dto.billingPeriod ?? 'MONTHLY',
        maxOutlets: dto.maxOutlets,
        maxUsersPerOutlet: dto.maxUsersPerOutlet,
        maxUsers: dto.maxOutlets * dto.maxUsersPerOutlet,
        modules: dto.modules,
        isPublic: dto.isPublic ?? true,
        sortOrder: dto.sortOrder ?? 0,
      },
    });

    await this.writeAdminAudit({
      adminId,
      action: 'PLAN_CREATED',
      targetType: 'plan',
      targetId: created.id,
      metadata: { code: created.code, name: created.name },
      ip,
    });

    return created;
  }

  async updatePlan(
    planId: string,
    dto: UpdateAdminPlanDto,
    adminId: string,
    ip: string,
  ) {
    const existing = await this.ownerPrisma.plan.findUnique({
      where: { id: planId },
    });
    if (!existing) throw new NotFoundException('Plan not found');

    const maxOutlets = dto.maxOutlets ?? existing.maxOutlets;
    const maxUsersPerOutlet = dto.maxUsersPerOutlet ?? existing.maxUsersPerOutlet;

    const updated = await this.ownerPrisma.plan.update({
      where: { id: planId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.pricePerOutletPaise !== undefined
          ? {
              pricePerOutletPaise: dto.pricePerOutletPaise,
              priceMonthlyPaise: dto.pricePerOutletPaise,
            }
          : {}),
        ...(dto.billingPeriod !== undefined ? { billingPeriod: dto.billingPeriod } : {}),
        maxOutlets,
        maxUsersPerOutlet,
        maxUsers: maxOutlets * maxUsersPerOutlet,
        ...(dto.modules !== undefined ? { modules: dto.modules } : {}),
        ...(dto.isPublic !== undefined ? { isPublic: dto.isPublic } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      },
    });

    // Clear entitlement cache for all tenants on this plan
    const tenantsOnPlan = await this.prismaAdmin.tenant.findMany({
      where: { planId },
      select: { id: true },
    });
    await Promise.all(
      tenantsOnPlan.map((t) => this.entitlementService.clearCache(t.id)),
    );

    await this.writeAdminAudit({
      adminId,
      action: 'PLAN_UPDATED',
      targetType: 'plan',
      targetId: planId,
      metadata: { code: updated.code },
      ip,
    });

    return updated;
  }

  // ======================== FEATURE FLAGS ========================

  async listFeatureFlags() {
    return this.prismaAdmin.featureFlag.findMany({
      orderBy: { createdAt: 'desc' },
    });
  }

  async createFeatureFlag(
    dto: CreateFeatureFlagDto,
    adminId: string,
    ip: string,
  ) {
    if (!dto.targetTenantId && !dto.businessType) {
      throw new BadRequestException(
        'Provide either targetTenantId or businessType',
      );
    }

    const flag = await this.ownerPrisma.featureFlag.create({
      data: {
        module: dto.module.trim(),
        targetTenantId: dto.targetTenantId ?? null,
        businessType: dto.businessType ?? null,
        enabled: dto.enabled,
        createdBy: adminId,
      },
    });

    if (dto.targetTenantId) {
      await this.entitlementService.clearCache(dto.targetTenantId);
    } else if (dto.businessType) {
      const outlets = await this.prismaAdmin.outlet.findMany({
        where: { businessType: dto.businessType, archivedAt: null },
        select: { tenantId: true },
        distinct: ['tenantId'],
      });
      await Promise.all(
        outlets.map((o) => this.entitlementService.clearCache(o.tenantId)),
      );
    }

    await this.writeAdminAudit({
      adminId,
      action: 'FEATURE_FLAG_CREATED',
      targetType: 'feature_flag',
      targetId: flag.id,
      targetTenantId: dto.targetTenantId ?? null,
      metadata: {
        module: flag.module,
        businessType: flag.businessType,
        enabled: flag.enabled,
      },
      ip,
    });

    return flag;
  }

  async deleteFeatureFlag(id: string, adminId: string, ip: string) {
    const existing = await this.ownerPrisma.featureFlag.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('Feature flag not found');

    await this.ownerPrisma.featureFlag.delete({ where: { id } });

    if (existing.targetTenantId) {
      await this.entitlementService.clearCache(existing.targetTenantId);
    }

    await this.writeAdminAudit({
      adminId,
      action: 'FEATURE_FLAG_DELETED',
      targetType: 'feature_flag',
      targetId: id,
      targetTenantId: existing.targetTenantId,
      metadata: { module: existing.module },
      ip,
    });

    return { deleted: true };
  }

  // ======================== ADMIN AUDIT LOGS ========================

  async listAdminAuditLogs(query: AdminAuditLogsQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const where: Prisma.AdminAuditLogWhereInput = {
      ...(query.adminId ? { adminId: query.adminId } : {}),
      ...(query.action ? { action: query.action } : {}),
      ...(query.tenantId ? { targetTenantId: query.tenantId } : {}),
    };

    const [rows, total] = await Promise.all([
      this.prismaAdmin.adminAuditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prismaAdmin.adminAuditLog.count({ where }),
    ]);

    const adminIds = [...new Set(rows.map((r) => r.adminId))];
    const admins =
      adminIds.length > 0
        ? await this.prisma.superAdmin.findMany({
            where: { id: { in: adminIds } },
            select: { id: true, email: true, role: true },
          })
        : [];
    const adminById = new Map(admins.map((a) => [a.id, a]));
    const items = rows.map((r) => ({
      ...r,
      admin: adminById.get(r.adminId) ?? {
        id: r.adminId,
        email: 'unknown',
        role: SuperAdminRole.ADMIN,
      },
    }));

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  // ======================== LEADS ========================

  async listLeads(query: { status?: import('@prisma/client').LeadStatus; page?: number; limit?: number }) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const where: Prisma.LeadWhereInput = query.status
      ? { status: query.status }
      : {};

    const [items, total] = await Promise.all([
      this.ownerPrisma.lead.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.ownerPrisma.lead.count({ where }),
    ]);

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async updateLead(
    leadId: string,
    dto: { status?: import('@prisma/client').LeadStatus; notes?: string },
    adminId: string,
    ip: string,
  ) {
    const existing = await this.ownerPrisma.lead.findUnique({
      where: { id: leadId },
    });
    if (!existing) {
      throw new NotFoundException('Lead not found');
    }

    const updated = await this.ownerPrisma.lead.update({
      where: { id: leadId },
      data: {
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes.trim() || null } : {}),
      },
    });

    await this.writeAdminAudit({
      adminId,
      action: 'LEAD_UPDATED',
      targetType: 'lead',
      targetId: leadId,
      metadata: {
        status: updated.status,
      },
      ip,
    });

    return updated;
  }

  async listClosureRequests() {
    return this.prismaAdmin.accountClosureRequest.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        tenant: { select: { id: true, name: true, status: true, taxRetentionYears: true } },
      },
      take: 100,
    });
  }
}
