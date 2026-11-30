import { Controller, Get, NotFoundException } from '@nestjs/common';
import type { Outlet, UserStatus } from '@prisma/client';
import { Authenticated } from '../auth/decorators/authenticated.decorator.js';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator.js';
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
  onboarding: OnboardingStatusSummary;
}

@Controller('me')
export class MeController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissionsCache: PermissionsCacheService,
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

      return { userRecord, permissions, outlets, onboardingState, plan: tenant.plan };
    });

    const { userRecord, permissions, outlets, onboardingState, plan } = data;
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
      onboarding: {
        currentStep: onboardingState.currentStep,
        completedSteps: onboardingState.completedSteps,
        skippedSteps: onboardingState.skippedSteps,
        isComplete: isOnboardingComplete(onboardingState),
      },
    };
  }
}
