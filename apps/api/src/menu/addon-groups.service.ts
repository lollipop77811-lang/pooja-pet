import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Addon, AddonGroup, Prisma } from '@prisma/client';
import { assertPaise } from '@restaurant-saas/pricing';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  AddonInputDto,
  CreateAddonGroupDto,
  UpdateAddonGroupDto,
} from './dto/addon-groups.dto.js';

export type AddonGroupWithAddons = AddonGroup & {
  addons: Addon[];
};

@Injectable()
export class AddonGroupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async findAll(user: AuthenticatedUser): Promise<AddonGroupWithAddons[]> {
    return this.prisma.withTenant(user.tenantId, (tx) =>
      tx.addonGroup.findMany({
        where: { tenantId: user.tenantId, archivedAt: null },
        include: {
          addons: {
            where: { archivedAt: null },
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          },
        },
        orderBy: [{ createdAt: 'asc' }],
      }),
    );
  }

  async create(
    user: AuthenticatedUser,
    dto: CreateAddonGroupDto,
    ip: string,
  ): Promise<AddonGroupWithAddons> {
    const name = this.normalizeRequiredText(dto.name, 'Addon group name');
    this.assertSelectBounds(dto.minSelect, dto.maxSelect);

    const addons = dto.addons ?? [];
    this.validateAddonsPayload(addons);

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertUniqueGroupName(tx, user.tenantId, name);

      const group = await tx.addonGroup.create({
        data: {
          tenantId: user.tenantId,
          name,
          minSelect: dto.minSelect,
          maxSelect: dto.maxSelect,
        },
      });

      for (let i = 0; i < addons.length; i++) {
        const a = addons[i];
        await tx.addon.create({
          data: {
            tenantId: user.tenantId,
            groupId: group.id,
            name: this.normalizeRequiredText(a.name, 'Addon name'),
            pricePaise: assertPaise(a.pricePaise),
            foodType: a.foodType,
            sortOrder: a.sortOrder ?? i,
          },
        });
      }

      await this.recordMenuWrite(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'ADDON_GROUP_CREATED',
        entityType: 'addon_group',
        entityId: group.id,
        metadata: {
          name: group.name,
          minSelect: group.minSelect,
          maxSelect: group.maxSelect,
          addonCount: addons.length,
        },
        ip,
      });

      return this.loadGroup(tx, user.tenantId, group.id);
    });
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateAddonGroupDto,
    ip: string,
  ): Promise<AddonGroupWithAddons> {
    const name =
      dto.name !== undefined ? this.normalizeRequiredText(dto.name, 'Addon group name') : undefined;

    if (dto.addons !== undefined) {
      this.validateAddonsPayload(dto.addons);
    }

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.addonGroup.findFirst({
        where: { id, tenantId: user.tenantId, archivedAt: null },
      });
      if (!existing) {
        throw new NotFoundException('Addon group not found');
      }

      const nextMin = dto.minSelect ?? existing.minSelect;
      const nextMax = dto.maxSelect ?? existing.maxSelect;
      this.assertSelectBounds(nextMin, nextMax);

      if (name !== undefined) {
        await this.assertUniqueGroupName(tx, user.tenantId, name, id);
      }

      await tx.addonGroup.update({
        where: { id },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(dto.minSelect !== undefined ? { minSelect: dto.minSelect } : {}),
          ...(dto.maxSelect !== undefined ? { maxSelect: dto.maxSelect } : {}),
        },
      });

      if (dto.addons !== undefined) {
        await this.reconcileAddons(tx, user.tenantId, id, dto.addons);
      }

      await this.recordMenuWrite(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'ADDON_GROUP_UPDATED',
        entityType: 'addon_group',
        entityId: id,
        metadata: {
          name: name ?? existing.name,
          minSelect: nextMin,
          maxSelect: nextMax,
          addonsUpdated: dto.addons !== undefined,
        },
        ip,
      });

      return this.loadGroup(tx, user.tenantId, id);
    });
  }

  async archive(
    user: AuthenticatedUser,
    id: string,
    ip: string,
  ): Promise<AddonGroupWithAddons> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.addonGroup.findFirst({
        where: { id, tenantId: user.tenantId, archivedAt: null },
      });
      if (!existing) {
        throw new NotFoundException('Addon group not found');
      }

      await tx.addonGroup.update({
        where: { id },
        data: { archivedAt: new Date() },
      });

      await this.recordMenuWrite(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'ADDON_GROUP_ARCHIVED',
        entityType: 'addon_group',
        entityId: id,
        metadata: { name: existing.name },
        ip,
      });

      return this.loadGroup(tx, user.tenantId, id);
    });
  }

  // ==================== Helpers ====================

  private normalizeRequiredText(value: string, label: string): string {
    const trimmed = value.trim();
    if (!trimmed) {
      throw new BadRequestException(`${label} must not be empty`);
    }
    return trimmed;
  }

  private assertSelectBounds(minSelect: number, maxSelect: number): void {
    if (minSelect > maxSelect) {
      throw new BadRequestException('minSelect must be less than or equal to maxSelect');
    }
  }

  private validateAddonsPayload(addons: AddonInputDto[]): void {
    const seenNames = new Set<string>();
    const seenIds = new Set<string>();

    for (const addon of addons) {
      const normalized = this.normalizeRequiredText(addon.name, 'Addon name').toLowerCase();
      if (seenNames.has(normalized)) {
        throw new BadRequestException(`Duplicate addon name "${addon.name.trim()}" within group`);
      }
      seenNames.add(normalized);
      assertPaise(addon.pricePaise);

      if (addon.id) {
        if (seenIds.has(addon.id)) {
          throw new BadRequestException(`Duplicate addon id "${addon.id}"`);
        }
        seenIds.add(addon.id);
      }
    }
  }

  private async reconcileAddons(
    tx: Prisma.TransactionClient,
    tenantId: string,
    groupId: string,
    incoming: AddonInputDto[],
  ): Promise<void> {
    const existing = await tx.addon.findMany({
      where: { tenantId, groupId },
      select: { id: true, archivedAt: true },
    });
    const existingById = new Map(existing.map((a) => [a.id, a]));
    const keptIds = new Set<string>();

    for (let i = 0; i < incoming.length; i++) {
      const a = incoming[i];
      const name = this.normalizeRequiredText(a.name, 'Addon name');
      const pricePaise = assertPaise(a.pricePaise);
      const sortOrder = a.sortOrder ?? i;

      if (a.id) {
        if (!existingById.has(a.id)) {
          throw new NotFoundException(`Addon "${a.id}" not found in this group`);
        }
        await tx.addon.update({
          where: { id: a.id },
          data: {
            name,
            pricePaise,
            foodType: a.foodType,
            sortOrder,
            archivedAt: null,
          },
        });
        keptIds.add(a.id);
      } else {
        const created = await tx.addon.create({
          data: {
            tenantId,
            groupId,
            name,
            pricePaise,
            foodType: a.foodType,
            sortOrder,
          },
        });
        keptIds.add(created.id);
      }
    }

    const now = new Date();
    for (const row of existing) {
      if (!keptIds.has(row.id) && row.archivedAt === null) {
        await tx.addon.update({
          where: { id: row.id },
          data: { archivedAt: now },
        });
      }
    }
  }

  private async assertUniqueGroupName(
    tx: Prisma.TransactionClient,
    tenantId: string,
    name: string,
    excludeId?: string,
  ): Promise<void> {
    const duplicate = await tx.addonGroup.findFirst({
      where: {
        tenantId,
        archivedAt: null,
        name: { equals: name, mode: 'insensitive' },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException(`Addon group "${name}" already exists`);
    }
  }

  private async loadGroup(
    tx: Prisma.TransactionClient,
    tenantId: string,
    groupId: string,
  ): Promise<AddonGroupWithAddons> {
    const group = await tx.addonGroup.findFirst({
      where: { id: groupId, tenantId },
      include: {
        addons: {
          where: { archivedAt: null },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        },
      },
    });
    if (!group) {
      throw new NotFoundException('Addon group not found');
    }
    return group;
  }

  private async recordMenuWrite(
    tx: Prisma.TransactionClient,
    params: {
      tenantId: string;
      userId: string;
      action: string;
      entityType: string;
      entityId: string | null;
      metadata: Record<string, unknown>;
      ip: string;
    },
  ): Promise<void> {
    await tx.tenant.update({
      where: { id: params.tenantId },
      data: { menuVersion: { increment: 1 } },
    });

    await this.auditService.record({
      tenantId: params.tenantId,
      userId: params.userId,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      metadata: params.metadata,
      ip: params.ip,
      tx,
    });
  }
}
