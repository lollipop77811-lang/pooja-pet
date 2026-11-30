import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { UpdateOnboardingDto } from './dto/onboarding.dto.js';
import {
  type OnboardingOutletSummary,
  type OnboardingResponse,
  type OnboardingRoleOption,
  type OnboardingStep,
  type StoredOnboardingState,
  isOnboardingComplete,
  normalizeOnboardingState,
  normalizeStepList,
} from './onboarding.types.js';

@Injectable()
export class OnboardingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async getOnboarding(actor: AuthenticatedUser, ip: string): Promise<OnboardingResponse> {
    await this.assertOwner(actor, ip);

    return this.prisma.withTenant(actor.tenantId, async (tx) => {
      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: actor.tenantId },
        select: { onboarding: true },
      });

      const state = normalizeOnboardingState(tenant.onboarding);
      return this.buildResponse(tx, actor.tenantId, state);
    });
  }

  async updateOnboarding(
    actor: AuthenticatedUser,
    dto: UpdateOnboardingDto,
    ip: string,
  ): Promise<OnboardingResponse> {
    await this.assertOwner(actor, ip);

    return this.prisma.withTenant(actor.tenantId, async (tx) => {
      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: actor.tenantId },
        select: { onboarding: true },
      });

      const current = normalizeOnboardingState(tenant.onboarding);

      let completedSteps =
        dto.completedSteps !== undefined
          ? normalizeStepList(dto.completedSteps)
          : [...current.completedSteps];

      let skippedSteps =
        dto.skippedSteps !== undefined
          ? normalizeStepList(dto.skippedSteps)
          : [...current.skippedSteps];

      if (dto.completedSteps !== undefined && dto.skippedSteps === undefined) {
        const completedSet = new Set(completedSteps);
        skippedSteps = skippedSteps.filter((step) => !completedSet.has(step));
      } else if (dto.skippedSteps !== undefined && dto.completedSteps === undefined) {
        const skippedSet = new Set(skippedSteps);
        completedSteps = completedSteps.filter((step) => !skippedSet.has(step));
      } else if (dto.completedSteps !== undefined && dto.skippedSteps !== undefined) {
        const completedSet = new Set(completedSteps);
        skippedSteps = skippedSteps.filter((step) => !completedSet.has(step));
      }

      let outletId = current.outletId;
      if (dto.outletId !== undefined) {
        if (dto.outletId === null) {
          outletId = null;
        } else {
          const outlet = await tx.outlet.findFirst({
            where: {
              id: dto.outletId,
              tenantId: actor.tenantId,
              archivedAt: null,
            },
            select: { id: true },
          });
          if (!outlet) {
            throw new NotFoundException('Outlet not found');
          }
          outletId = outlet.id;
        }
      }

      const nextState: StoredOnboardingState = {
        currentStep: (dto.currentStep ?? current.currentStep) as OnboardingStep,
        completedSteps,
        skippedSteps,
        outletId,
      };

      await tx.tenant.update({
        where: { id: actor.tenantId },
        data: {
          onboarding: nextState as unknown as Prisma.InputJsonValue,
        },
      });

      const complete = isOnboardingComplete(nextState);

      await this.auditService.record({
        tenantId: actor.tenantId,
        userId: actor.userId,
        action: 'ONBOARDING_UPDATED',
        entityType: 'tenant',
        entityId: actor.tenantId,
        metadata: {
          currentStep: nextState.currentStep,
          completedSteps: nextState.completedSteps,
          skippedSteps: nextState.skippedSteps,
          isComplete: complete,
        },
        ip,
        tx,
      });

      return this.buildResponse(tx, actor.tenantId, nextState);
    });
  }

  private async assertOwner(actor: AuthenticatedUser, ip: string): Promise<void> {
    if (actor.role !== 'Owner') {
      await this.auditService.record({
        tenantId: actor.tenantId,
        userId: actor.userId,
        action: 'PERMISSION_DENIED',
        entityType: 'onboarding',
        entityId: actor.tenantId,
        metadata: { reason: 'OWNER_ONLY', role: actor.role },
        ip,
      });
      throw new ForbiddenException('Only business owners can access onboarding');
    }
  }

  private async buildResponse(
    tx: Prisma.TransactionClient,
    tenantId: string,
    state: StoredOnboardingState,
  ): Promise<OnboardingResponse> {
    const outlet = await this.findOnboardingOutlet(tx, tenantId, state.outletId);
    const roles = await this.findAssignableRoles(tx, tenantId);

    return {
      currentStep: state.currentStep,
      completedSteps: state.completedSteps,
      skippedSteps: state.skippedSteps,
      outletId: outlet?.id ?? state.outletId,
      isComplete: isOnboardingComplete(state),
      outlet,
      roles,
    };
  }

  private async findOnboardingOutlet(
    tx: Prisma.TransactionClient,
    tenantId: string,
    outletId: string | null,
  ): Promise<OnboardingOutletSummary | null> {
    const row = outletId
      ? await tx.outlet.findFirst({
          where: { id: outletId, tenantId, archivedAt: null },
        })
      : await tx.outlet.findFirst({
          where: { tenantId, archivedAt: null },
          orderBy: { createdAt: 'asc' },
        });

    if (!row) {
      return null;
    }

    const rawSettings =
      row.settings && typeof row.settings === 'object' && !Array.isArray(row.settings)
        ? (row.settings as Record<string, unknown>)
        : {};

    return {
      id: row.id,
      name: row.name,
      code: row.code,
      businessType: row.businessType,
      gstin: row.gstin,
      address: row.address,
      settings: rawSettings,
    };
  }

  private async findAssignableRoles(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<OnboardingRoleOption[]> {
    const rows = await tx.role.findMany({
      where: {
        name: { not: 'Owner' },
        OR: [{ tenantId }, { tenantId: null }],
      },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        tenantId: true,
      },
    });

    const byName = new Map<string, OnboardingRoleOption>();
    for (const role of rows) {
      const existing = byName.get(role.name);
      if (!existing || role.tenantId === tenantId) {
        byName.set(role.name, { id: role.id, name: role.name });
      }
    }

    return Array.from(byName.values());
  }
}
