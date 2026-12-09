import { Body, Controller, Get, NotFoundException, Patch } from '@nestjs/common';
import type { Outlet, Prisma, UserStatus } from '@prisma/client';
import { IsBoolean } from 'class-validator';
import { AuditService } from '../audit/audit.service.js';
import { Authenticated } from '../auth/decorators/authenticated.decorator.js';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
import { RequirePermission } from '../auth/decorators/require-permission.decorator.js';
import { PermissionsCacheService } from '../auth/permissions-cache.service.js';
import {
  type OnboardingStatusSummary,
  isOnboardingComplete,
  normalizeOnboardingState,
} from '../onboarding/onboarding.types.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface MePlanSummary {
  id: string;
  code: string;
  name: string;
  maxOutlets: number;
  maxUsers: number;
}

export interface MeSubscriptionSummary {
  status: string;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  graceEndsAt: string | null;
  outletsPurchased: number | null;
  cancelAtPeriodEnd: boolean;
}

export interface MeResponse {
  user: {
    id: string;
    tenantId: string;
    name: string;
    phone: string | null;
    email: string | null;
    username: string;
    status: UserStatus;
    lastLoginAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  };
  role: {
    id: string;
    name: string;
    isSystem: boolean;
    tenantId: string | null;
  };
  permissions: string[];
  outlets: Outlet[];
  plan: MePlanSummary | null;
  subscription: MeSubscriptionSummary;
  impersonation: {
    adminName: string;
    mode: 'READ_ONLY' | 'FULL';
    reason: string;
    expiresAt: string | null;
  } | null;
  allowSupportSalaryView: boolean;
  onboarding: OnboardingStatusSummary;
}

class UpdateSupportSettingsDto {
  @IsBoolean()
  allowSupportSalaryView: boolean;
}

@Controller('me')
export class MeController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissionsCache: PermissionsCacheService,
    private readonly auditService: AuditService,
  ) {}

  @Get()
  @Authenticated()
  async getMe(@CurrentUser() currentUser: AuthenticatedUser): Promise<MeResponse> {
    const data = await this.prisma.withTenant(currentUser.tenantId, async (tx) => {
      const userRecord = await tx.appUser.findFirst({
        where: {
          id: currentUser.userId,
          tenantId: currentUser.tenantId,
          archivedAt: null,
        },
        include: {
          role: true,
        },
      });

      if (!userRecord) {
        throw new NotFoundException('User not found');
      }

      const permissions = await this.permissionsCache.getRolePermissions(
        currentUser.tenantId,
        userRecord.role.id,
      );

      const canManageAllOutlets = permissions.includes('outlet.manage');
      const outlets = await tx.outlet.findMany({
        where: {
          tenantId: currentUser.tenantId,
          archivedAt: null,
          ...(currentUser.outletId ? { id: currentUser.outletId } : {}),
          ...(canManageAllOutlets || currentUser.outletId
            ? {}
            : {
                userOutlets: {
                  some: { userId: userRecord.id },
                },
              }),
        },
        orderBy: { createdAt: 'asc' },
      });

      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: currentUser.tenantId },
        select: {
          status: true,
          trialEndsAt: true,
          currentPeriodEnd: true,
          graceEndsAt: true,
          outletsPurchased: true,
          cancelAtPeriodEnd: true,
          settings: true,
          onboarding: true,
          plan: {
            select: {
              id: true,
              code: true,
              name: true,
              maxOutlets: true,
              maxUsers: true,
            },
          },
        },
      });
      const onboardingState = normalizeOnboardingState(tenant.onboarding);

      return { userRecord, permissions, outlets, onboardingState, tenant };
    });

    const { userRecord, permissions, outlets, onboardingState, tenant } = data;
    const plan = tenant.plan;
    return {
      user: {
        id: userRecord.id,
        tenantId: userRecord.tenantId,
        name: userRecord.name,
        phone: userRecord.phone,
        email: userRecord.email,
        username: userRecord.username,
        status: userRecord.status,
        lastLoginAt: userRecord.lastLoginAt,
        createdAt: userRecord.createdAt,
        updatedAt: userRecord.updatedAt,
      },
      role: {
        id: userRecord.role.id,
        name: userRecord.role.name,
        isSystem: userRecord.role.isSystem,
        tenantId: userRecord.role.tenantId,
      },
      permissions,
      outlets,
      plan,
      subscription: {
        status: tenant.status,
        trialEndsAt: tenant.trialEndsAt?.toISOString() ?? null,
        currentPeriodEnd: tenant.currentPeriodEnd?.toISOString() ?? null,
        graceEndsAt: tenant.graceEndsAt?.toISOString() ?? null,
        outletsPurchased: tenant.outletsPurchased ?? null,
        cancelAtPeriodEnd: tenant.cancelAtPeriodEnd,
      },
      impersonation: currentUser.impersonatedBy
        ? {
            adminName: currentUser.impersonatedByName ?? 'Support',
            mode: currentUser.impersonationMode ?? 'READ_ONLY',
            reason: currentUser.impersonationReason ?? '',
            expiresAt: currentUser.impersonationExpiresAt ?? null,
          }
        : null,
      allowSupportSalaryView: Boolean(
        tenant.settings &&
          typeof tenant.settings === 'object' &&
          !Array.isArray(tenant.settings) &&
          (tenant.settings as Record<string, unknown>).allowSupportSalaryView === true,
      ),
      onboarding: {
        currentStep: onboardingState.currentStep,
        completedSteps: onboardingState.completedSteps,
        skippedSteps: onboardingState.skippedSteps,
        isComplete: isOnboardingComplete(onboardingState),
      },
    };
  }

  @Patch('support-settings')
  @RequirePermission('settings.manage')
  async updateSupportSettings(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: UpdateSupportSettingsDto,
  ) {
    return this.prisma.withTenant(currentUser.tenantId, async (tx) => {
      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: currentUser.tenantId },
        select: { settings: true },
      });
      const currentSettings =
        tenant.settings && typeof tenant.settings === 'object' && !Array.isArray(tenant.settings)
          ? (tenant.settings as Record<string, unknown>)
          : {};
      const nextSettings = {
        ...currentSettings,
        allowSupportSalaryView: dto.allowSupportSalaryView,
      } as Prisma.InputJsonValue;

      await tx.tenant.update({
        where: { id: currentUser.tenantId },
        data: { settings: nextSettings },
      });

      await this.auditService.record({
        tx,
        tenantId: currentUser.tenantId,
        userId: currentUser.userId,
        action: 'SUPPORT_SALARY_SETTING_UPDATED',
        entityType: 'tenant',
        entityId: currentUser.tenantId,
        metadata: { allowSupportSalaryView: dto.allowSupportSalaryView },
      });

      return { allowSupportSalaryView: dto.allowSupportSalaryView };
    });
  }
}
