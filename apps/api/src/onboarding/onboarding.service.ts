import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ActivationEventType, BusinessType, type Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ApplySampleMenuDto,
  SampleMenuItemDto,
  UpdateOnboardingDto,
} from './dto/onboarding.dto.js';
import {
  type OnboardingChecklistResponse,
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

      if (complete) {
        await this.auditService.recordActivationEvent(
          actor.tenantId,
          ActivationEventType.WIZARD_FINISHED,
          { completedSteps: nextState.completedSteps },
          tx,
        );
      }

      return this.buildResponse(tx, actor.tenantId, nextState);
    });
  }

  async applySampleMenu(
    actor: AuthenticatedUser,
    dto: ApplySampleMenuDto,
    ip: string,
  ): Promise<{ createdItems: number }> {
    await this.assertOwner(actor, ip);

    return this.prisma.withTenant(actor.tenantId, async (tx) => {
      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: actor.tenantId },
        select: { onboarding: true },
      });
      const state = normalizeOnboardingState(tenant.onboarding);
      const outlet = await this.findOnboardingOutlet(tx, actor.tenantId, state.outletId);
      const businessType = dto.businessType ?? outlet?.businessType ?? BusinessType.RESTAURANT;

      const itemsToCreate: SampleMenuItemDto[] =
        dto.items && dto.items.length > 0
          ? dto.items
          : this.defaultSampleItems(businessType);

      const categoryMap = new Map<string, string>();
      const existingCats = await tx.menuCategory.findMany({
        where: { tenantId: actor.tenantId, archivedAt: null },
        select: { id: true, name: true },
      });
      for (const cat of existingCats) {
        categoryMap.set(cat.name.trim().toLowerCase(), cat.id);
      }

      let sortOrder = existingCats.length;
      let createdItems = 0;

      let defaultTaxRule = await tx.taxRule.findFirst({
        where: { tenantId: actor.tenantId, archivedAt: null },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      if (!defaultTaxRule) {
        defaultTaxRule = await tx.taxRule.create({
          data: {
            tenantId: actor.tenantId,
            name: 'GST 5%',
            rateBp: 500,
          },
          select: { id: true },
        });
      }

      for (const item of itemsToCreate) {
        const catName = item.category.trim();
        const catKey = catName.toLowerCase();
        let categoryId = categoryMap.get(catKey);
        if (!categoryId) {
          sortOrder += 1;
          const createdCat = await tx.menuCategory.create({
            data: {
              tenantId: actor.tenantId,
              name: catName,
              sortOrder,
            },
          });
          categoryId = createdCat.id;
          categoryMap.set(catKey, categoryId);
        }

        const menuItem = await tx.menuItem.create({
          data: {
            tenantId: actor.tenantId,
            categoryId,
            taxRuleId: defaultTaxRule.id,
            name: item.name.trim(),
            sortOrder: createdItems + 1,
          },
        });

        await tx.variant.create({
          data: {
            tenantId: actor.tenantId,
            itemId: menuItem.id,
            name: 'Regular',
            pricePaise: item.pricePaise,
          },
        });

        createdItems += 1;
      }

      await tx.tenant.update({
        where: { id: actor.tenantId },
        data: { menuVersion: { increment: 1 } },
      });

      await this.auditService.record({
        tenantId: actor.tenantId,
        userId: actor.userId,
        action: 'SAMPLE_MENU_APPLIED',
        entityType: 'tenant',
        entityId: actor.tenantId,
        metadata: { businessType, createdItems },
        ip,
        tx,
      });

      return { createdItems };
    });
  }

  async getChecklist(actor: AuthenticatedUser): Promise<OnboardingChecklistResponse> {
    return this.prisma.withTenant(actor.tenantId, async (tx) => {
      const [menuCount, staffCount, printerCount, invoiceCount, managerCount, firstOutlet] =
        await Promise.all([
          tx.menuItem.count({
            where: { tenantId: actor.tenantId, archivedAt: null },
          }),
          tx.appUser.count({
            where: { tenantId: actor.tenantId, archivedAt: null },
          }),
          tx.printer.count({
            where: { tenantId: actor.tenantId, archivedAt: null },
          }),
          tx.invoice.count({
            where: { tenantId: actor.tenantId },
          }),
          tx.appUser.count({
            where: {
              tenantId: actor.tenantId,
              archivedAt: null,
              role: { name: 'Manager' },
            },
          }),
          tx.outlet.findFirst({
            where: { tenantId: actor.tenantId, archivedAt: null },
            orderBy: { createdAt: 'asc' },
            select: { code: true },
          }),
        ]);

      const addMenu = menuCount > 0;
      const addStaff = staffCount > 1;
      const setupPrinter = printerCount > 0;
      const takeFirstBill = invoiceCount > 0;
      const inviteManager = managerCount > 0;

      return {
        addMenu,
        addStaff,
        setupPrinter,
        takeFirstBill,
        inviteManager,
        allDone: addMenu && addStaff && setupPrinter && takeFirstBill && inviteManager,
        outletCode: firstOutlet?.code ?? null,
      };
    });
  }

  private defaultSampleItems(businessType: BusinessType): SampleMenuItemDto[] {
    if (businessType === BusinessType.CLOUD_KITCHEN) {
      return [
        { category: 'Bowls', name: 'Paneer Tikka Rice Bowl', pricePaise: 24900 },
        { category: 'Bowls', name: 'Butter Chicken Bowl', pricePaise: 27900 },
        { category: 'Sides', name: 'Masala Fries', pricePaise: 12900 },
        { category: 'Beverages', name: 'Mint Chaas', pricePaise: 7900 },
      ];
    }
    if (businessType === BusinessType.HYBRID) {
      return [
        { category: 'Starters', name: 'Crispy Veg Spring Roll', pricePaise: 18900 },
        { category: 'Mains', name: 'Dal Makhani Combo', pricePaise: 26900 },
        { category: 'Breads', name: 'Butter Naan', pricePaise: 5900 },
        { category: 'Beverages', name: 'Fresh Lime Soda', pricePaise: 8900 },
      ];
    }
    return [
      { category: 'Starters', name: 'Paneer Tikka', pricePaise: 24900 },
      { category: 'Mains', name: 'Butter Chicken', pricePaise: 32900 },
      { category: 'Breads', name: 'Garlic Naan', pricePaise: 6900 },
      { category: 'Beverages', name: 'Cold Coffee', pricePaise: 14900 },
    ];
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
