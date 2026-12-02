import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { MenuCategory, Prisma, SalesChannel, TaxRule } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DEFAULT_SALES_CHANNELS } from '../prisma/tenant-menu-defaults.js';
import type {
  CreateCategoryDto,
  CreateSalesChannelDto,
  CreateTaxRuleDto,
  ReorderCategoriesDto,
  UpdateCategoryDto,
  UpdateSalesChannelDto,
  UpdateTaxRuleDto,
} from './dto/menu-setup.dto.js';

const DEFAULT_CHANNEL_CODES = new Set<string>(DEFAULT_SALES_CHANNELS.map((c) => c.code));

@Injectable()
export class MenuSetupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  // ==================== Sales Channels ====================

  async listSalesChannels(user: AuthenticatedUser): Promise<SalesChannel[]> {
    return this.prisma.withTenant(user.tenantId, (tx) =>
      tx.salesChannel.findMany({
        where: { tenantId: user.tenantId, archivedAt: null },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      }),
    );
  }

  async createSalesChannel(
    user: AuthenticatedUser,
    dto: CreateSalesChannelDto,
    ip: string,
  ): Promise<SalesChannel> {
    const code = this.normalizeRequiredText(dto.code, 'Sales channel code').toUpperCase();
    const name = this.normalizeRequiredText(dto.name, 'Sales channel name');

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertUniqueChannelName(tx, user.tenantId, name);

      const existingCode = await tx.salesChannel.findFirst({
        where: { tenantId: user.tenantId, code },
        select: { id: true },
      });
      if (existingCode) {
        throw new ConflictException(`Sales channel code "${code}" already exists`);
      }

      const sortOrder = dto.sortOrder ?? (await this.nextChannelSortOrder(tx, user.tenantId));
      const created = await tx.salesChannel.create({
        data: {
          tenantId: user.tenantId,
          code,
          name,
          sortOrder,
        },
      });

      await this.recordMenuWrite(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SALES_CHANNEL_CREATED',
        entityType: 'sales_channel',
        entityId: created.id,
        metadata: { code: created.code, name: created.name, sortOrder: created.sortOrder },
        ip,
      });

      return created;
    });
  }

  async updateSalesChannel(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateSalesChannelDto,
    ip: string,
  ): Promise<SalesChannel> {
    const name = dto.name !== undefined ? this.normalizeRequiredText(dto.name, 'Sales channel name') : undefined;

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.salesChannel.findFirst({
        where: { id, tenantId: user.tenantId, archivedAt: null },
      });
      if (!existing) {
        throw new NotFoundException('Sales channel not found');
      }

      if (name !== undefined) {
        await this.assertUniqueChannelName(tx, user.tenantId, name, id);
      }

      const updated = await tx.salesChannel.update({
        where: { id },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        },
      });

      await this.recordMenuWrite(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SALES_CHANNEL_UPDATED',
        entityType: 'sales_channel',
        entityId: updated.id,
        metadata: { code: updated.code, name: updated.name, sortOrder: updated.sortOrder },
        ip,
      });

      return updated;
    });
  }

  async archiveSalesChannel(
    user: AuthenticatedUser,
    id: string,
    ip: string,
  ): Promise<SalesChannel> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.salesChannel.findFirst({
        where: { id, tenantId: user.tenantId, archivedAt: null },
      });
      if (!existing) {
        throw new NotFoundException('Sales channel not found');
      }

      if (DEFAULT_CHANNEL_CODES.has(existing.code)) {
        throw new ConflictException(`Default sales channel "${existing.name}" cannot be archived`);
      }

      const archived = await tx.salesChannel.update({
        where: { id },
        data: { archivedAt: new Date() },
      });

      await this.recordMenuWrite(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SALES_CHANNEL_ARCHIVED',
        entityType: 'sales_channel',
        entityId: archived.id,
        metadata: { code: archived.code, name: archived.name },
        ip,
      });

      return archived;
    });
  }

  // ==================== Tax Rules ====================

  async listTaxRules(user: AuthenticatedUser): Promise<TaxRule[]> {
    return this.prisma.withTenant(user.tenantId, (tx) =>
      tx.taxRule.findMany({
        where: { tenantId: user.tenantId, archivedAt: null },
        orderBy: [{ rateBp: 'asc' }, { createdAt: 'asc' }],
      }),
    );
  }

  async createTaxRule(
    user: AuthenticatedUser,
    dto: CreateTaxRuleDto,
    ip: string,
  ): Promise<TaxRule> {
    const name = this.normalizeRequiredText(dto.name, 'Tax rule name');
    const hsnCode = dto.hsnCode === undefined ? null : dto.hsnCode?.trim() || null;

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertUniqueTaxRuleName(tx, user.tenantId, name);

      const hasDefault =
        (await tx.taxRule.count({
          where: { tenantId: user.tenantId, archivedAt: null, isDefault: true },
        })) > 0;
      const shouldBeDefault = dto.isDefault === true || !hasDefault;

      if (shouldBeDefault && hasDefault) {
        await tx.taxRule.updateMany({
          where: { tenantId: user.tenantId, archivedAt: null, isDefault: true },
          data: { isDefault: false },
        });
      }

      const created = await tx.taxRule.create({
        data: {
          tenantId: user.tenantId,
          name,
          rateBp: dto.rateBp,
          hsnCode,
          isDefault: shouldBeDefault,
        },
      });

      await this.recordMenuWrite(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'TAX_RULE_CREATED',
        entityType: 'tax_rule',
        entityId: created.id,
        metadata: {
          name: created.name,
          rateBp: created.rateBp,
          hsnCode: created.hsnCode,
          isDefault: created.isDefault,
        },
        ip,
      });

      return created;
    });
  }

  async updateTaxRule(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateTaxRuleDto,
    ip: string,
  ): Promise<TaxRule> {
    const name = dto.name !== undefined ? this.normalizeRequiredText(dto.name, 'Tax rule name') : undefined;
    const hsnCode =
      dto.hsnCode === undefined ? undefined : dto.hsnCode === null ? null : dto.hsnCode.trim() || null;

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.taxRule.findFirst({
        where: { id, tenantId: user.tenantId, archivedAt: null },
      });
      if (!existing) {
        throw new NotFoundException('Tax rule not found');
      }

      if (name !== undefined) {
        await this.assertUniqueTaxRuleName(tx, user.tenantId, name, id);
      }

      if (dto.isDefault === false && existing.isDefault) {
        throw new ConflictException(
          'Cannot unset the default tax rule; mark another tax rule as default instead',
        );
      }

      if (dto.isDefault === true && !existing.isDefault) {
        await tx.taxRule.updateMany({
          where: { tenantId: user.tenantId, archivedAt: null, isDefault: true, id: { not: id } },
          data: { isDefault: false },
        });
      }

      const updated = await tx.taxRule.update({
        where: { id },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(dto.rateBp !== undefined ? { rateBp: dto.rateBp } : {}),
          ...(hsnCode !== undefined ? { hsnCode } : {}),
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
        },
      });

      await this.recordMenuWrite(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'TAX_RULE_UPDATED',
        entityType: 'tax_rule',
        entityId: updated.id,
        metadata: {
          name: updated.name,
          rateBp: updated.rateBp,
          hsnCode: updated.hsnCode,
          isDefault: updated.isDefault,
        },
        ip,
      });

      return updated;
    });
  }

  async archiveTaxRule(user: AuthenticatedUser, id: string, ip: string): Promise<TaxRule> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.taxRule.findFirst({
        where: { id, tenantId: user.tenantId, archivedAt: null },
      });
      if (!existing) {
        throw new NotFoundException('Tax rule not found');
      }

      if (existing.isDefault) {
        throw new ConflictException('The default tax rule cannot be archived');
      }

      const activeItemsCount = await tx.menuItem.count({
        where: { tenantId: user.tenantId, taxRuleId: id, archivedAt: null },
      });
      if (activeItemsCount > 0) {
        throw new ConflictException(
          'Tax rule cannot be archived because it is used by active menu items',
        );
      }

      const archived = await tx.taxRule.update({
        where: { id },
        data: { archivedAt: new Date() },
      });

      await this.recordMenuWrite(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'TAX_RULE_ARCHIVED',
        entityType: 'tax_rule',
        entityId: archived.id,
        metadata: { name: archived.name, rateBp: archived.rateBp },
        ip,
      });

      return archived;
    });
  }

  // ==================== Categories ====================

  async listCategories(user: AuthenticatedUser): Promise<MenuCategory[]> {
    return this.prisma.withTenant(user.tenantId, (tx) =>
      tx.menuCategory.findMany({
        where: { tenantId: user.tenantId, archivedAt: null },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      }),
    );
  }

  async createCategory(
    user: AuthenticatedUser,
    dto: CreateCategoryDto,
    ip: string,
  ): Promise<MenuCategory> {
    const name = this.normalizeRequiredText(dto.name, 'Category name');

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertUniqueCategoryName(tx, user.tenantId, name);

      const sortOrder = dto.sortOrder ?? (await this.nextCategorySortOrder(tx, user.tenantId));
      const created = await tx.menuCategory.create({
        data: {
          tenantId: user.tenantId,
          name,
          sortOrder,
        },
      });

      await this.recordMenuWrite(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'CATEGORY_CREATED',
        entityType: 'menu_category',
        entityId: created.id,
        metadata: { name: created.name, sortOrder: created.sortOrder },
        ip,
      });

      return created;
    });
  }

  async updateCategory(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateCategoryDto,
    ip: string,
  ): Promise<MenuCategory> {
    const name = dto.name !== undefined ? this.normalizeRequiredText(dto.name, 'Category name') : undefined;

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.menuCategory.findFirst({
        where: { id, tenantId: user.tenantId, archivedAt: null },
      });
      if (!existing) {
        throw new NotFoundException('Category not found');
      }

      if (name !== undefined) {
        await this.assertUniqueCategoryName(tx, user.tenantId, name, id);
      }

      const updated = await tx.menuCategory.update({
        where: { id },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        },
      });

      await this.recordMenuWrite(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'CATEGORY_UPDATED',
        entityType: 'menu_category',
        entityId: updated.id,
        metadata: { name: updated.name, sortOrder: updated.sortOrder },
        ip,
      });

      return updated;
    });
  }

  async archiveCategory(user: AuthenticatedUser, id: string, ip: string): Promise<MenuCategory> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.menuCategory.findFirst({
        where: { id, tenantId: user.tenantId, archivedAt: null },
      });
      if (!existing) {
        throw new NotFoundException('Category not found');
      }

      const activeItemsCount = await tx.menuItem.count({
        where: { tenantId: user.tenantId, categoryId: id, archivedAt: null },
      });
      if (activeItemsCount > 0) {
        throw new ConflictException(
          'Category cannot be archived because it still has active menu items',
        );
      }

      const archived = await tx.menuCategory.update({
        where: { id },
        data: { archivedAt: new Date() },
      });

      await this.recordMenuWrite(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'CATEGORY_ARCHIVED',
        entityType: 'menu_category',
        entityId: archived.id,
        metadata: { name: archived.name },
        ip,
      });

      return archived;
    });
  }

  async reorderCategories(
    user: AuthenticatedUser,
    dto: ReorderCategoriesDto,
    ip: string,
  ): Promise<MenuCategory[]> {
    const uniqueIds = new Set(dto.orderedIds);
    if (uniqueIds.size !== dto.orderedIds.length) {
      throw new BadRequestException('orderedIds must not contain duplicate category IDs');
    }

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const activeCategories = await tx.menuCategory.findMany({
        where: { tenantId: user.tenantId, archivedAt: null },
        select: { id: true },
      });
      const activeSet = new Set(activeCategories.map((c) => c.id));

      for (const id of dto.orderedIds) {
        if (!activeSet.has(id)) {
          throw new BadRequestException(`Category "${id}" is not an active category`);
        }
      }

      for (let index = 0; index < dto.orderedIds.length; index++) {
        await tx.menuCategory.update({
          where: { id: dto.orderedIds[index] },
          data: { sortOrder: index },
        });
      }

      await this.recordMenuWrite(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'CATEGORIES_REORDERED',
        entityType: 'menu_category',
        entityId: null,
        metadata: { orderedIds: dto.orderedIds },
        ip,
      });

      return tx.menuCategory.findMany({
        where: { tenantId: user.tenantId, archivedAt: null },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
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

  private async nextChannelSortOrder(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<number> {
    const agg = await tx.salesChannel.aggregate({
      where: { tenantId, archivedAt: null },
      _max: { sortOrder: true },
    });
    return (agg._max.sortOrder ?? -1) + 1;
  }

  private async nextCategorySortOrder(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<number> {
    const agg = await tx.menuCategory.aggregate({
      where: { tenantId, archivedAt: null },
      _max: { sortOrder: true },
    });
    return (agg._max.sortOrder ?? -1) + 1;
  }

  private async assertUniqueChannelName(
    tx: Prisma.TransactionClient,
    tenantId: string,
    name: string,
    excludeId?: string,
  ): Promise<void> {
    const duplicate = await tx.salesChannel.findFirst({
      where: {
        tenantId,
        archivedAt: null,
        name: { equals: name, mode: 'insensitive' },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException(`Sales channel "${name}" already exists`);
    }
  }

  private async assertUniqueTaxRuleName(
    tx: Prisma.TransactionClient,
    tenantId: string,
    name: string,
    excludeId?: string,
  ): Promise<void> {
    const duplicate = await tx.taxRule.findFirst({
      where: {
        tenantId,
        archivedAt: null,
        name: { equals: name, mode: 'insensitive' },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException(`Tax rule "${name}" already exists`);
    }
  }

  private async assertUniqueCategoryName(
    tx: Prisma.TransactionClient,
    tenantId: string,
    name: string,
    excludeId?: string,
  ): Promise<void> {
    const duplicate = await tx.menuCategory.findFirst({
      where: {
        tenantId,
        archivedAt: null,
        name: { equals: name, mode: 'insensitive' },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException(`Category "${name}" already exists`);
    }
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
