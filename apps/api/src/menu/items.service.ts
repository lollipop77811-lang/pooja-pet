import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  ChannelPrice,
  MenuCategory,
  MenuItem,
  Prisma,
  SalesChannel,
  TaxRule,
  Variant,
} from '@prisma/client';
import { assertPaise, splitTax, type SplitTaxResult } from '@restaurant-saas/pricing';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateItemDto,
  ListItemsQueryDto,
  ReorderItemsDto,
  SetItemAddonGroupsDto,
  SetItemAvailabilityDto,
  UpdateItemDto,
  VariantInputDto,
} from './dto/items.dto.js';

export interface PriceTableEntry extends SplitTaxResult {
  variantId: string;
  variantName: string;
  channelId: string;
  channelCode: string;
  channelName: string;
  pricePaise: number;
  isChannelOverride: boolean;
  inclusive: boolean;
}

export type VariantWithChannelPrices = Variant & {
  channelPrices: ChannelPrice[];
};

export interface MenuItemResponse extends MenuItem {
  imageUrl: string | null;
  category: MenuCategory;
  taxRule: TaxRule;
  variants: VariantWithChannelPrices[];
  addonGroupIds: string[];
  priceTable: PriceTableEntry[];
}

export interface PaginatedItemsResponse {
  items: MenuItemResponse[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

type RawItemWithRelations = MenuItem & {
  category: MenuCategory;
  taxRule: TaxRule;
  variants: VariantWithChannelPrices[];
  itemAddonGroups: Array<{ groupId: string; sortOrder: number }>;
};

@Injectable()
export class ItemsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async create(
    user: AuthenticatedUser,
    dto: CreateItemDto,
    inclusiveOverride: boolean | undefined,
    ip: string,
  ): Promise<MenuItemResponse> {
    const name = this.normalizeRequiredText(dto.name, 'Item name');
    const description = dto.description === undefined ? null : dto.description?.trim() || null;
    const imageKey = dto.imageKey === undefined ? null : dto.imageKey?.trim() || null;
    if (imageKey !== null) {
      this.assertValidImageKey(user.tenantId, imageKey);
    }

    this.validateVariantsPayload(dto.variants);

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertCategoryExists(tx, user.tenantId, dto.categoryId);
      await this.assertTaxRuleExists(tx, user.tenantId, dto.taxRuleId);
      await this.assertChannelsExist(tx, user.tenantId, dto.variants);
      const addonGroupIds = await this.validateAddonGroupIds(
        tx,
        user.tenantId,
        dto.addonGroupIds ?? [],
      );

      const sortOrder = dto.sortOrder ?? (await this.nextItemSortOrder(tx, user.tenantId, dto.categoryId));

      const item = await tx.menuItem.create({
        data: {
          tenantId: user.tenantId,
          categoryId: dto.categoryId,
          name,
          description,
          foodType: dto.foodType,
          taxRuleId: dto.taxRuleId,
          imageKey,
          sortOrder,
        },
      });

      for (let i = 0; i < dto.variants.length; i++) {
        const v = dto.variants[i];
        const createdVariant = await tx.variant.create({
          data: {
            tenantId: user.tenantId,
            itemId: item.id,
            name: this.normalizeRequiredText(v.name, 'Variant name'),
            pricePaise: assertPaise(v.pricePaise),
            sortOrder: v.sortOrder ?? i,
          },
        });

        for (const cp of v.channelPrices ?? []) {
          await tx.channelPrice.create({
            data: {
              tenantId: user.tenantId,
              variantId: createdVariant.id,
              channelId: cp.channelId,
              pricePaise: assertPaise(cp.pricePaise),
            },
          });
        }
      }

      for (let i = 0; i < addonGroupIds.length; i++) {
        await tx.itemAddonGroup.create({
          data: {
            tenantId: user.tenantId,
            itemId: item.id,
            groupId: addonGroupIds[i],
            sortOrder: i,
          },
        });
      }

      await this.recordMenuWrite(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'MENU_ITEM_CREATED',
        entityType: 'menu_item',
        entityId: item.id,
        metadata: {
          name: item.name,
          categoryId: item.categoryId,
          taxRuleId: item.taxRuleId,
          variantCount: dto.variants.length,
        },
        ip,
      });

      return this.loadFormattedItem(tx, user.tenantId, item.id, inclusiveOverride);
    });
  }

  async findAll(
    user: AuthenticatedUser,
    query: ListItemsQueryDto,
  ): Promise<PaginatedItemsResponse> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const includeArchived = query.includeArchived === true;
    const search = query.search?.trim();

    const where: Prisma.MenuItemWhereInput = {
      tenantId: user.tenantId,
      ...(includeArchived ? {} : { archivedAt: null }),
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { description: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const [rawItems, total, channels, inclusive] = await Promise.all([
        tx.menuItem.findMany({
          where,
          include: {
            category: true,
            taxRule: true,
            variants: {
              where: { archivedAt: null },
              orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
              include: {
                channelPrices: true,
              },
            },
            itemAddonGroups: {
              orderBy: { sortOrder: 'asc' },
              select: { groupId: true, sortOrder: true },
            },
          },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          skip: (page - 1) * limit,
          take: limit,
        }),
        tx.menuItem.count({ where }),
        this.getActiveChannels(tx, user.tenantId),
        this.resolveInclusiveFlag(tx, user.tenantId, query.inclusive),
      ]);

      return {
        items: rawItems.map((item) => this.formatItem(item, channels, inclusive)),
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      };
    });
  }

  async findOne(
    user: AuthenticatedUser,
    id: string,
    inclusiveOverride: boolean | undefined,
  ): Promise<MenuItemResponse> {
    return this.prisma.withTenant(user.tenantId, (tx) =>
      this.loadFormattedItem(tx, user.tenantId, id, inclusiveOverride),
    );
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateItemDto,
    inclusiveOverride: boolean | undefined,
    ip: string,
  ): Promise<MenuItemResponse> {
    const name = dto.name !== undefined ? this.normalizeRequiredText(dto.name, 'Item name') : undefined;
    const description =
      dto.description === undefined
        ? undefined
        : dto.description === null
          ? null
          : dto.description.trim() || null;
    const imageKey =
      dto.imageKey === undefined
        ? undefined
        : dto.imageKey === null
          ? null
          : dto.imageKey.trim() || null;
    if (imageKey !== undefined && imageKey !== null) {
      this.assertValidImageKey(user.tenantId, imageKey);
    }

    if (dto.variants !== undefined) {
      this.validateVariantsPayload(dto.variants);
    }

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.menuItem.findFirst({
        where: { id, tenantId: user.tenantId },
      });
      if (!existing) {
        throw new NotFoundException('Menu item not found');
      }

      if (dto.categoryId !== undefined) {
        await this.assertCategoryExists(tx, user.tenantId, dto.categoryId);
      }
      if (dto.taxRuleId !== undefined) {
        await this.assertTaxRuleExists(tx, user.tenantId, dto.taxRuleId);
      }

      await tx.menuItem.update({
        where: { id },
        data: {
          ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
          ...(name !== undefined ? { name } : {}),
          ...(description !== undefined ? { description } : {}),
          ...(dto.foodType !== undefined ? { foodType: dto.foodType } : {}),
          ...(dto.taxRuleId !== undefined ? { taxRuleId: dto.taxRuleId } : {}),
          ...(imageKey !== undefined ? { imageKey } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        },
      });

      if (dto.variants !== undefined) {
        await this.assertChannelsExist(tx, user.tenantId, dto.variants);
        await this.reconcileVariants(tx, user.tenantId, id, dto.variants);
      }

      if (dto.addonGroupIds !== undefined) {
        const validAddonGroupIds = await this.validateAddonGroupIds(
          tx,
          user.tenantId,
          dto.addonGroupIds,
        );
        await tx.itemAddonGroup.deleteMany({
          where: { tenantId: user.tenantId, itemId: id },
        });
        for (let i = 0; i < validAddonGroupIds.length; i++) {
          await tx.itemAddonGroup.create({
            data: {
              tenantId: user.tenantId,
              itemId: id,
              groupId: validAddonGroupIds[i],
              sortOrder: i,
            },
          });
        }
      }

      await this.recordMenuWrite(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'MENU_ITEM_UPDATED',
        entityType: 'menu_item',
        entityId: id,
        metadata: {
          name: name ?? existing.name,
          variantsUpdated: dto.variants !== undefined,
        },
        ip,
      });

      return this.loadFormattedItem(tx, user.tenantId, id, inclusiveOverride);
    });
  }

  async archive(
    user: AuthenticatedUser,
    id: string,
    inclusiveOverride: boolean | undefined,
    ip: string,
  ): Promise<MenuItemResponse> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.menuItem.findFirst({
        where: { id, tenantId: user.tenantId },
      });
      if (!existing) {
        throw new NotFoundException('Menu item not found');
      }
      if (existing.archivedAt) {
        throw new ConflictException('Menu item is already archived');
      }

      await tx.menuItem.update({
        where: { id },
        data: { archivedAt: new Date() },
      });

      await this.recordMenuWrite(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'MENU_ITEM_ARCHIVED',
        entityType: 'menu_item',
        entityId: id,
        metadata: { name: existing.name },
        ip,
      });

      return this.loadFormattedItem(tx, user.tenantId, id, inclusiveOverride);
    });
  }

  async restore(
    user: AuthenticatedUser,
    id: string,
    inclusiveOverride: boolean | undefined,
    ip: string,
  ): Promise<MenuItemResponse> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.menuItem.findFirst({
        where: { id, tenantId: user.tenantId },
      });
      if (!existing) {
        throw new NotFoundException('Menu item not found');
      }
      if (!existing.archivedAt) {
        throw new ConflictException('Menu item is not archived');
      }

      await tx.menuItem.update({
        where: { id },
        data: { archivedAt: null },
      });

      await this.recordMenuWrite(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'MENU_ITEM_RESTORED',
        entityType: 'menu_item',
        entityId: id,
        metadata: { name: existing.name },
        ip,
      });

      return this.loadFormattedItem(tx, user.tenantId, id, inclusiveOverride);
    });
  }

  async setAddonGroups(
    user: AuthenticatedUser,
    itemId: string,
    dto: SetItemAddonGroupsDto,
    inclusiveOverride: boolean | undefined,
    ip: string,
  ): Promise<MenuItemResponse> {
    const uniqueIds = new Set(dto.groupIds);
    if (uniqueIds.size !== dto.groupIds.length) {
      throw new BadRequestException('groupIds must not contain duplicate IDs');
    }

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const item = await tx.menuItem.findFirst({
        where: { id: itemId, tenantId: user.tenantId, archivedAt: null },
        select: { id: true },
      });
      if (!item) {
        throw new NotFoundException('Menu item not found');
      }

      const validGroupIds = await this.validateAddonGroupIds(tx, user.tenantId, dto.groupIds);

      await tx.itemAddonGroup.deleteMany({
        where: { tenantId: user.tenantId, itemId },
      });
      for (let i = 0; i < validGroupIds.length; i++) {
        await tx.itemAddonGroup.create({
          data: {
            tenantId: user.tenantId,
            itemId,
            groupId: validGroupIds[i],
            sortOrder: i,
          },
        });
      }

      await this.recordMenuWrite(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'ITEM_ADDON_GROUPS_UPDATED',
        entityType: 'menu_item',
        entityId: itemId,
        metadata: { groupIds: validGroupIds },
        ip,
      });

      return this.loadFormattedItem(tx, user.tenantId, itemId, inclusiveOverride);
    });
  }

  async setAvailability(
    user: AuthenticatedUser,
    itemId: string,
    dto: SetItemAvailabilityDto,
    ip: string,
  ): Promise<{ itemId: string; outletId: string; isAvailable: boolean }> {
    const canManageAllOutlets =
      user.role === 'Owner' || user.permissions.includes('outlet.manage');

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const [item, outlet] = await Promise.all([
        tx.menuItem.findFirst({
          where: { id: itemId, tenantId: user.tenantId, archivedAt: null },
          select: { id: true, name: true },
        }),
        tx.outlet.findFirst({
          where: { id: dto.outletId, tenantId: user.tenantId, archivedAt: null },
          select: { id: true, name: true },
        }),
      ]);

      if (!item) {
        throw new NotFoundException('Menu item not found');
      }
      if (!outlet) {
        throw new NotFoundException('Outlet not found');
      }

      if (!canManageAllOutlets) {
        const assignment = await tx.userOutlet.findUnique({
          where: {
            userId_outletId: {
              userId: user.userId,
              outletId: dto.outletId,
            },
          },
          select: { id: true },
        });
        if (!assignment) {
          throw new ForbiddenException('You are not assigned to this outlet');
        }
      }

      await tx.itemOutletAvailability.upsert({
        where: {
          itemId_outletId: {
            itemId,
            outletId: dto.outletId,
          },
        },
        update: { isAvailable: dto.isAvailable },
        create: {
          tenantId: user.tenantId,
          itemId,
          outletId: dto.outletId,
          isAvailable: dto.isAvailable,
        },
      });

      await this.recordMenuWrite(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'ITEM_AVAILABILITY_UPDATED',
        entityType: 'item_outlet_availability',
        entityId: itemId,
        metadata: {
          itemId,
          outletId: dto.outletId,
          isAvailable: dto.isAvailable,
        },
        ip,
      });

      return {
        itemId,
        outletId: dto.outletId,
        isAvailable: dto.isAvailable,
      };
    });
  }

  async getOutletUnavailableItemIds(
    user: AuthenticatedUser,
    outletId: string,
  ): Promise<{ outletId: string; unavailableItemIds: string[] }> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const outlet = await tx.outlet.findFirst({
        where: { id: outletId, tenantId: user.tenantId, archivedAt: null },
        select: { id: true },
      });
      if (!outlet) {
        throw new NotFoundException('Outlet not found');
      }

      const rows = await tx.itemOutletAvailability.findMany({
        where: {
          tenantId: user.tenantId,
          outletId,
          isAvailable: false,
          item: { archivedAt: null },
        },
        select: { itemId: true },
        orderBy: { updatedAt: 'desc' },
      });

      return {
        outletId,
        unavailableItemIds: rows.map((r) => r.itemId),
      };
    });
  }

  async reorder(
    user: AuthenticatedUser,
    dto: ReorderItemsDto,
    inclusiveOverride: boolean | undefined,
    ip: string,
  ): Promise<MenuItemResponse[]> {
    const uniqueIds = new Set(dto.orderedIds);
    if (uniqueIds.size !== dto.orderedIds.length) {
      throw new BadRequestException('orderedIds must not contain duplicate item IDs');
    }

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertCategoryExists(tx, user.tenantId, dto.categoryId);

      const activeItems = await tx.menuItem.findMany({
        where: { tenantId: user.tenantId, categoryId: dto.categoryId, archivedAt: null },
        select: { id: true },
      });
      const activeSet = new Set(activeItems.map((i) => i.id));

      for (const id of dto.orderedIds) {
        if (!activeSet.has(id)) {
          throw new BadRequestException(
            `Item "${id}" is not an active item in category "${dto.categoryId}"`,
          );
        }
      }

      for (let index = 0; index < dto.orderedIds.length; index++) {
        await tx.menuItem.update({
          where: { id: dto.orderedIds[index] },
          data: { sortOrder: index },
        });
      }

      await this.recordMenuWrite(tx, {
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'MENU_ITEMS_REORDERED',
        entityType: 'menu_item',
        entityId: null,
        metadata: { categoryId: dto.categoryId, orderedIds: dto.orderedIds },
        ip,
      });

      const [reordered, channels, inclusive] = await Promise.all([
        tx.menuItem.findMany({
          where: { tenantId: user.tenantId, categoryId: dto.categoryId, archivedAt: null },
          include: {
            category: true,
            taxRule: true,
            variants: {
              where: { archivedAt: null },
              orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
              include: { channelPrices: true },
            },
            itemAddonGroups: {
              orderBy: { sortOrder: 'asc' },
              select: { groupId: true, sortOrder: true },
            },
          },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        }),
        this.getActiveChannels(tx, user.tenantId),
        this.resolveInclusiveFlag(tx, user.tenantId, inclusiveOverride),
      ]);

      return reordered.map((item) => this.formatItem(item, channels, inclusive));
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

  private validateVariantsPayload(variants: VariantInputDto[]): void {
    const seenNames = new Set<string>();
    const seenVariantIds = new Set<string>();

    for (const variant of variants) {
      const normalizedName = this.normalizeRequiredText(variant.name, 'Variant name').toLowerCase();
      if (seenNames.has(normalizedName)) {
        throw new BadRequestException(`Duplicate variant name "${variant.name.trim()}" within item`);
      }
      seenNames.add(normalizedName);
      assertPaise(variant.pricePaise);

      if (variant.id) {
        if (seenVariantIds.has(variant.id)) {
          throw new BadRequestException(`Duplicate variant id "${variant.id}"`);
        }
        seenVariantIds.add(variant.id);
      }

      const seenChannels = new Set<string>();
      for (const cp of variant.channelPrices ?? []) {
        if (seenChannels.has(cp.channelId)) {
          throw new BadRequestException(
            `Duplicate channelId "${cp.channelId}" for variant "${variant.name.trim()}"`,
          );
        }
        seenChannels.add(cp.channelId);
        assertPaise(cp.pricePaise);
      }
    }
  }

  private async reconcileVariants(
    tx: Prisma.TransactionClient,
    tenantId: string,
    itemId: string,
    incomingVariants: VariantInputDto[],
  ): Promise<void> {
    const existingVariants = await tx.variant.findMany({
      where: { tenantId, itemId },
      select: { id: true, archivedAt: true },
    });
    const existingById = new Map(existingVariants.map((v) => [v.id, v]));
    const keptIds = new Set<string>();

    for (let i = 0; i < incomingVariants.length; i++) {
      const v = incomingVariants[i];
      const normalizedName = this.normalizeRequiredText(v.name, 'Variant name');
      const pricePaise = assertPaise(v.pricePaise);
      const sortOrder = v.sortOrder ?? i;

      let targetVariantId: string;
      if (v.id) {
        if (!existingById.has(v.id)) {
          throw new NotFoundException(`Variant "${v.id}" not found on this item`);
        }
        await tx.variant.update({
          where: { id: v.id },
          data: {
            name: normalizedName,
            pricePaise,
            sortOrder,
            archivedAt: null,
          },
        });
        targetVariantId = v.id;
        keptIds.add(v.id);
      } else {
        const created = await tx.variant.create({
          data: {
            tenantId,
            itemId,
            name: normalizedName,
            pricePaise,
            sortOrder,
          },
        });
        targetVariantId = created.id;
        keptIds.add(created.id);
      }

      if (v.channelPrices !== undefined) {
        await tx.channelPrice.deleteMany({
          where: { tenantId, variantId: targetVariantId },
        });
        for (const cp of v.channelPrices) {
          await tx.channelPrice.create({
            data: {
              tenantId,
              variantId: targetVariantId,
              channelId: cp.channelId,
              pricePaise: assertPaise(cp.pricePaise),
            },
          });
        }
      }
    }

    // Archive omitted active variants (never delete variant rows)
    const now = new Date();
    for (const existing of existingVariants) {
      if (!keptIds.has(existing.id) && existing.archivedAt === null) {
        await tx.variant.update({
          where: { id: existing.id },
          data: { archivedAt: now },
        });
      }
    }
  }

  private async assertCategoryExists(
    tx: Prisma.TransactionClient,
    tenantId: string,
    categoryId: string,
  ): Promise<void> {
    const category = await tx.menuCategory.findFirst({
      where: { id: categoryId, tenantId, archivedAt: null },
      select: { id: true },
    });
    if (!category) {
      throw new NotFoundException(`Category "${categoryId}" not found`);
    }
  }

  private async assertTaxRuleExists(
    tx: Prisma.TransactionClient,
    tenantId: string,
    taxRuleId: string,
  ): Promise<void> {
    const taxRule = await tx.taxRule.findFirst({
      where: { id: taxRuleId, tenantId, archivedAt: null },
      select: { id: true },
    });
    if (!taxRule) {
      throw new NotFoundException(`Tax rule "${taxRuleId}" not found`);
    }
  }

  private async assertChannelsExist(
    tx: Prisma.TransactionClient,
    tenantId: string,
    variants: VariantInputDto[],
  ): Promise<void> {
    const channelIds = Array.from(
      new Set(
        variants.flatMap((v) => (v.channelPrices ?? []).map((cp) => cp.channelId)),
      ),
    );
    if (channelIds.length === 0) {
      return;
    }

    const found = await tx.salesChannel.findMany({
      where: { tenantId, archivedAt: null, id: { in: channelIds } },
      select: { id: true },
    });
    const foundSet = new Set(found.map((c) => c.id));
    for (const channelId of channelIds) {
      if (!foundSet.has(channelId)) {
        throw new BadRequestException(`Sales channel "${channelId}" not found for tenant`);
      }
    }
  }

  private async validateAddonGroupIds(
    tx: Prisma.TransactionClient,
    tenantId: string,
    addonGroupIds: string[],
  ): Promise<string[]> {
    const uniqueIds = Array.from(new Set(addonGroupIds));
    if (uniqueIds.length === 0) {
      return [];
    }

    const found = await tx.addonGroup.findMany({
      where: { tenantId, archivedAt: null, id: { in: uniqueIds } },
      select: { id: true },
    });
    const foundSet = new Set(found.map((g) => g.id));
    for (const id of uniqueIds) {
      if (!foundSet.has(id)) {
        throw new BadRequestException(`Addon group "${id}" not found for tenant`);
      }
    }
    return uniqueIds;
  }

  private async nextItemSortOrder(
    tx: Prisma.TransactionClient,
    tenantId: string,
    categoryId: string,
  ): Promise<number> {
    const agg = await tx.menuItem.aggregate({
      where: { tenantId, categoryId, archivedAt: null },
      _max: { sortOrder: true },
    });
    return (agg._max.sortOrder ?? -1) + 1;
  }

  private async getActiveChannels(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<SalesChannel[]> {
    return tx.salesChannel.findMany({
      where: { tenantId, archivedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  private async resolveInclusiveFlag(
    tx: Prisma.TransactionClient,
    tenantId: string,
    override: boolean | undefined,
  ): Promise<boolean> {
    if (override !== undefined) {
      return override;
    }

    const firstOutlet = await tx.outlet.findFirst({
      where: { tenantId, archivedAt: null },
      orderBy: { createdAt: 'asc' },
      select: { settings: true },
    });
    if (!firstOutlet || typeof firstOutlet.settings !== 'object' || firstOutlet.settings === null) {
      return false;
    }

    const settings = firstOutlet.settings as Record<string, unknown>;
    if (typeof settings.pricesIncludeGst === 'boolean') {
      return settings.pricesIncludeGst;
    }
    if (typeof settings.taxInclusive === 'boolean') {
      return settings.taxInclusive;
    }
    return false;
  }

  private async loadFormattedItem(
    tx: Prisma.TransactionClient,
    tenantId: string,
    itemId: string,
    inclusiveOverride: boolean | undefined,
  ): Promise<MenuItemResponse> {
    const [item, channels, inclusive] = await Promise.all([
      tx.menuItem.findFirst({
        where: { id: itemId, tenantId },
        include: {
          category: true,
          taxRule: true,
          variants: {
            where: { archivedAt: null },
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
            include: {
              channelPrices: true,
            },
          },
          itemAddonGroups: {
            orderBy: { sortOrder: 'asc' },
            select: { groupId: true, sortOrder: true },
          },
        },
      }),
      this.getActiveChannels(tx, tenantId),
      this.resolveInclusiveFlag(tx, tenantId, inclusiveOverride),
    ]);

    if (!item) {
      throw new NotFoundException('Menu item not found');
    }

    return this.formatItem(item, channels, inclusive);
  }

  private formatItem(
    item: RawItemWithRelations,
    channels: SalesChannel[],
    inclusive: boolean,
  ): MenuItemResponse {
    const { itemAddonGroups, ...rest } = item;
    const priceTable: PriceTableEntry[] = [];

    for (const variant of item.variants) {
      const overrideByChannel = new Map(
        variant.channelPrices.map((cp) => [cp.channelId, cp.pricePaise]),
      );

      for (const channel of channels) {
        const overridePrice = overrideByChannel.get(channel.id);
        const effectivePrice = overridePrice ?? variant.pricePaise;
        const breakdown = splitTax({
          amountPaise: effectivePrice,
          rateBp: item.taxRule.rateBp,
          inclusive,
        });

        priceTable.push({
          variantId: variant.id,
          variantName: variant.name,
          channelId: channel.id,
          channelCode: channel.code,
          channelName: channel.name,
          pricePaise: effectivePrice,
          isChannelOverride: overridePrice !== undefined,
          inclusive,
          ...breakdown,
        });
      }
    }

    return {
      ...rest,
      imageUrl: this.buildImageUrl(rest.imageKey),
      addonGroupIds: itemAddonGroups.map((g) => g.groupId),
      priceTable,
    };
  }

  private assertValidImageKey(tenantId: string, imageKey: string): void {
    if (!imageKey.startsWith(`${tenantId}/`) || imageKey.includes('..')) {
      throw new BadRequestException('imageKey must start with the caller tenantId');
    }
  }

  private buildImageUrl(imageKey: string | null): string | null {
    if (!imageKey) {
      return null;
    }
    const baseUrl = (process.env.S3_PUBLIC_BASE_URL?.trim() || 'http://localhost:9000/menu-images')
      .replace(/\/+$/, '');
    return `${baseUrl}/${imageKey.replace(/^\/+/, '')}`;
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
