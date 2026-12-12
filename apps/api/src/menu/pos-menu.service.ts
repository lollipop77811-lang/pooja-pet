import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  FoodType,
  MenuVersionResponse,
  PosMenuResponse,
} from '@restaurant-saas/shared-types';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface PosMenuFetchResult {
  etag: string;
  notModified: boolean;
  payload?: PosMenuResponse;
}

@Injectable()
export class PosMenuService {
  constructor(private readonly prisma: PrismaService) {}

  async getMenuVersion(
    user: AuthenticatedUser,
    outletId: string,
  ): Promise<MenuVersionResponse> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);
      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: user.tenantId },
        select: { menuVersion: true },
      });
      return { menuVersion: tenant.menuVersion };
    });
  }

  async getPosMenu(
    user: AuthenticatedUser,
    outletId: string,
    channelCode: string,
    ifNoneMatch?: string,
  ): Promise<PosMenuFetchResult> {
    const normalizedChannelCode = channelCode.trim().toUpperCase();

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const outlet = await this.assertOutletAccess(tx, user, outletId);

      const [tenant, salesChannel] = await Promise.all([
        tx.tenant.findUniqueOrThrow({
          where: { id: user.tenantId },
          select: { menuVersion: true },
        }),
        tx.salesChannel.findFirst({
          where: {
            tenantId: user.tenantId,
            archivedAt: null,
            code: { equals: normalizedChannelCode, mode: 'insensitive' },
          },
          select: { id: true, code: true },
        }),
      ]);

      if (!salesChannel) {
        throw new NotFoundException(`Sales channel "${channelCode}" not found`);
      }

      const etag = `"menu-v${tenant.menuVersion}-${outletId}-${salesChannel.code}"`;
      if (this.etagMatches(ifNoneMatch, etag)) {
        return { etag, notModified: true };
      }

      const [categories, items, addonGroups, availabilities] = await Promise.all([
        tx.menuCategory.findMany({
          where: { tenantId: user.tenantId, archivedAt: null },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          select: { id: true, name: true, sortOrder: true },
        }),
        tx.menuItem.findMany({
          where: {
            tenantId: user.tenantId,
            archivedAt: null,
            category: { archivedAt: null },
          },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          include: {
            taxRule: { select: { rateBp: true } },
            variants: {
              where: { archivedAt: null },
              orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
              include: {
                channelPrices: {
                  where: { channelId: salesChannel.id },
                  select: { pricePaise: true },
                },
              },
            },
            itemAddonGroups: {
              where: { group: { archivedAt: null } },
              orderBy: { sortOrder: 'asc' },
              select: { groupId: true },
            },
          },
        }),
        tx.addonGroup.findMany({
          where: { tenantId: user.tenantId, archivedAt: null },
          orderBy: { createdAt: 'asc' },
          include: {
            addons: {
              where: { archivedAt: null },
              orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
              select: { id: true, name: true, pricePaise: true, foodType: true },
            },
          },
        }),
        tx.itemOutletAvailability.findMany({
          where: { tenantId: user.tenantId, outletId },
          select: { itemId: true, isAvailable: true },
        }),
      ]);

      const availabilityByItem = new Map(
        availabilities.map((a) => [a.itemId, a.isAvailable]),
      );

      const settingsObj =
        typeof outlet.settings === 'object' && outlet.settings !== null
          ? (outlet.settings as Record<string, unknown>)
          : {};
      const pricesIncludeGst =
        settingsObj.pricesIncludeGst === true || settingsObj.taxInclusive === true;

      const payload: PosMenuResponse = {
        menuVersion: tenant.menuVersion,
        generatedAt: new Date().toISOString(),
        categories,
        items: items.map((item) => ({
          id: item.id,
          categoryId: item.categoryId,
          name: item.name,
          description: item.description,
          foodType: item.foodType as FoodType,
          imageUrl: this.buildImageUrl(item.imageKey),
          sortOrder: item.sortOrder,
          isAvailable: availabilityByItem.get(item.id) ?? true,
          taxRateBp: item.taxRule.rateBp,
          variants: item.variants.map((v) => ({
            id: v.id,
            name: v.name,
            pricePaise: v.channelPrices[0]?.pricePaise ?? v.pricePaise,
          })),
          addonGroupIds: item.itemAddonGroups.map((g) => g.groupId),
        })),
        addonGroups: addonGroups.map((g) => ({
          id: g.id,
          name: g.name,
          minSelect: g.minSelect,
          maxSelect: g.maxSelect,
          addons: g.addons.map((a) => ({
            id: a.id,
            name: a.name,
            pricePaise: a.pricePaise,
            foodType: a.foodType as FoodType,
          })),
        })),
        settings: {
          pricesIncludeGst,
        },
      };

      await tx.menuSnapshot.upsert({
        where: {
          outletId_menuVersion_channelCode: {
            outletId,
            menuVersion: tenant.menuVersion,
            channelCode: salesChannel.code,
          },
        },
        update: {},
        create: {
          tenantId: user.tenantId,
          outletId,
          menuVersion: tenant.menuVersion,
          channelCode: salesChannel.code,
          payload: payload as unknown as Prisma.InputJsonValue,
        },
      });

      return { etag, notModified: false, payload };
    });
  }

  private async assertOutletAccess(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    outletId: string,
  ): Promise<{ id: string; settings: Prisma.JsonValue }> {
    const outlet = await tx.outlet.findFirst({
      where: { id: outletId, tenantId: user.tenantId, archivedAt: null },
      select: { id: true, settings: true },
    });
    if (!outlet) {
      throw new NotFoundException('Outlet not found');
    }

    const canAccessAllOutlets =
      user.role === 'Owner' || user.permissions.includes('outlet.manage');
    if (!canAccessAllOutlets) {
      const assignment = await tx.userOutlet.findUnique({
        where: {
          userId_outletId: {
            userId: user.userId,
            outletId,
          },
        },
        select: { id: true },
      });
      if (!assignment) {
        throw new ForbiddenException('You are not assigned to this outlet');
      }
    }

    return outlet;
  }

  private etagMatches(ifNoneMatchHeader: string | undefined, currentEtag: string): boolean {
    if (!ifNoneMatchHeader) {
      return false;
    }
    const candidates = ifNoneMatchHeader
      .split(',')
      .map((s) => s.trim().replace(/^W\//, ''));
    return candidates.includes(currentEtag) || candidates.includes('*');
  }

  private buildImageUrl(imageKey: string | null): string | null {
    if (!imageKey) {
      return null;
    }
    const baseUrl = (
      process.env.S3_PUBLIC_BASE_URL?.trim() || 'http://localhost:9000/menu-images'
    ).replace(/\/+$/, '');
    return `${baseUrl}/${imageKey.replace(/^\/+/, '')}`;
  }
}
