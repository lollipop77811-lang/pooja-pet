import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  BusinessType,
  DiningArea,
  DiningTable,
  OrderItemKitchenStatus,
  OrderStatus,
  Prisma,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateDiningAreaDto,
  CreateDiningTableDto,
  UpdateDiningAreaDto,
  UpdateDiningTableDto,
} from './dto/tables.dto.js';

export interface DiningTableWithArea extends DiningTable {
  area: { id: string; name: string };
}

export interface TableStatusItem {
  id: string;
  areaId: string;
  areaName: string;
  name: string;
  seats: number;
  sortOrder: number;
  openOrderId: string | null;
  orderNumber: number | null;
  orderStatus: OrderStatus | null;
  guests: number | null;
  runningTotalPaise: number | null;
  minutesOpen: number | null;
  readyAt: string | null;
  kitchenStatus: OrderItemKitchenStatus | null;
}

const OPEN_ORDER_STATUSES: OrderStatus[] = ['OPEN', 'HELD', 'BILLED'];

@Injectable()
export class TablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async listAreas(user: AuthenticatedUser, outletId: string): Promise<DiningArea[]> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);
      return tx.diningArea.findMany({
        where: { tenantId: user.tenantId, outletId, archivedAt: null },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
    });
  }

  async createArea(
    user: AuthenticatedUser,
    outletId: string,
    dto: CreateDiningAreaDto,
    ip: string,
  ): Promise<DiningArea> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const outlet = await this.assertOutletAccess(tx, user, outletId);
      this.assertTablesEnabled(outlet);

      const area = await tx.diningArea.create({
        data: {
          tenantId: user.tenantId,
          outletId,
          name: dto.name.trim(),
          sortOrder: dto.sortOrder ?? 0,
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'DINING_AREA_CREATED',
        entityType: 'dining_area',
        entityId: area.id,
        metadata: { outletId, name: area.name },
        ip,
        tx,
      });

      return area;
    });
  }

  async updateArea(
    user: AuthenticatedUser,
    outletId: string,
    areaId: string,
    dto: UpdateDiningAreaDto,
    ip: string,
  ): Promise<DiningArea> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);
      const existing = await tx.diningArea.findFirst({
        where: { id: areaId, tenantId: user.tenantId, outletId, archivedAt: null },
      });
      if (!existing) {
        throw new NotFoundException('Dining area not found');
      }

      const updated = await tx.diningArea.update({
        where: { id: existing.id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'DINING_AREA_UPDATED',
        entityType: 'dining_area',
        entityId: updated.id,
        metadata: { outletId, changes: dto },
        ip,
        tx,
      });

      return updated;
    });
  }

  async archiveArea(
    user: AuthenticatedUser,
    outletId: string,
    areaId: string,
    ip: string,
  ): Promise<DiningArea> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);
      const existing = await tx.diningArea.findFirst({
        where: { id: areaId, tenantId: user.tenantId, outletId },
      });
      if (!existing) {
        throw new NotFoundException('Dining area not found');
      }
      if (existing.archivedAt !== null) {
        return existing;
      }

      const openOrderOnArea = await tx.posOrder.findFirst({
        where: {
          tenantId: user.tenantId,
          outletId,
          status: { in: OPEN_ORDER_STATUSES },
          table: { areaId: existing.id },
        },
        select: { id: true },
      });
      if (openOrderOnArea) {
        throw new ConflictException('Cannot archive dining area with open orders on its tables');
      }

      const archived = await tx.diningArea.update({
        where: { id: existing.id },
        data: { archivedAt: new Date() },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'DINING_AREA_ARCHIVED',
        entityType: 'dining_area',
        entityId: archived.id,
        metadata: { outletId, name: archived.name },
        ip,
        tx,
      });

      return archived;
    });
  }

  async listTables(user: AuthenticatedUser, outletId: string): Promise<DiningTableWithArea[]> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);
      return tx.diningTable.findMany({
        where: {
          tenantId: user.tenantId,
          outletId,
          archivedAt: null,
          area: { archivedAt: null },
        },
        include: { area: { select: { id: true, name: true } } },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
    });
  }

  async createTable(
    user: AuthenticatedUser,
    outletId: string,
    dto: CreateDiningTableDto,
    ip: string,
  ): Promise<DiningTable> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const outlet = await this.assertOutletAccess(tx, user, outletId);
      this.assertTablesEnabled(outlet);

      const area = await tx.diningArea.findFirst({
        where: { id: dto.areaId, tenantId: user.tenantId, outletId, archivedAt: null },
        select: { id: true },
      });
      if (!area) {
        throw new BadRequestException('Dining area not found in this outlet');
      }

      const table = await tx.diningTable.create({
        data: {
          tenantId: user.tenantId,
          outletId,
          areaId: area.id,
          name: dto.name.trim(),
          seats: dto.seats ?? 4,
          sortOrder: dto.sortOrder ?? 0,
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'DINING_TABLE_CREATED',
        entityType: 'dining_table',
        entityId: table.id,
        metadata: { outletId, areaId: table.areaId, name: table.name },
        ip,
        tx,
      });

      return table;
    });
  }

  async updateTable(
    user: AuthenticatedUser,
    outletId: string,
    tableId: string,
    dto: UpdateDiningTableDto,
    ip: string,
  ): Promise<DiningTable> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);
      const existing = await tx.diningTable.findFirst({
        where: { id: tableId, tenantId: user.tenantId, outletId, archivedAt: null },
      });
      if (!existing) {
        throw new NotFoundException('Dining table not found');
      }

      if (dto.areaId !== undefined) {
        const area = await tx.diningArea.findFirst({
          where: { id: dto.areaId, tenantId: user.tenantId, outletId, archivedAt: null },
          select: { id: true },
        });
        if (!area) {
          throw new BadRequestException('Dining area not found in this outlet');
        }
      }

      const updated = await tx.diningTable.update({
        where: { id: existing.id },
        data: {
          ...(dto.areaId !== undefined ? { areaId: dto.areaId } : {}),
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.seats !== undefined ? { seats: dto.seats } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'DINING_TABLE_UPDATED',
        entityType: 'dining_table',
        entityId: updated.id,
        metadata: { outletId, changes: dto },
        ip,
        tx,
      });

      return updated;
    });
  }

  async archiveTable(
    user: AuthenticatedUser,
    outletId: string,
    tableId: string,
    ip: string,
  ): Promise<DiningTable> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);
      const existing = await tx.diningTable.findFirst({
        where: { id: tableId, tenantId: user.tenantId, outletId },
      });
      if (!existing) {
        throw new NotFoundException('Dining table not found');
      }
      if (existing.archivedAt !== null) {
        return existing;
      }

      const openOrder = await tx.posOrder.findFirst({
        where: {
          tenantId: user.tenantId,
          outletId,
          tableId: existing.id,
          status: { in: OPEN_ORDER_STATUSES },
        },
        select: { id: true },
      });
      if (openOrder) {
        throw new ConflictException('Cannot archive a dining table with an open order');
      }

      const archived = await tx.diningTable.update({
        where: { id: existing.id },
        data: { archivedAt: new Date() },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'DINING_TABLE_ARCHIVED',
        entityType: 'dining_table',
        entityId: archived.id,
        metadata: { outletId, name: archived.name },
        ip,
        tx,
      });

      return archived;
    });
  }

  async getTableStatus(user: AuthenticatedUser, outletId: string): Promise<TableStatusItem[]> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);

      const [tables, openOrders] = await Promise.all([
        tx.diningTable.findMany({
          where: {
            tenantId: user.tenantId,
            outletId,
            archivedAt: null,
            area: { archivedAt: null },
          },
          include: { area: { select: { id: true, name: true } } },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        }),
        tx.posOrder.findMany({
          where: {
            tenantId: user.tenantId,
            outletId,
            tableId: { not: null },
            status: { in: OPEN_ORDER_STATUSES },
          },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            tableId: true,
            orderNumber: true,
            status: true,
            guests: true,
            totals: true,
            readyAt: true,
            createdAt: true,
            items: {
              where: { status: 'ACTIVE' },
              select: { kitchenStatus: true },
            },
          },
        }),
      ]);

      const orderByTableId = new Map<string, (typeof openOrders)[number]>();
      for (const order of openOrders) {
        if (order.tableId && !orderByTableId.has(order.tableId)) {
          orderByTableId.set(order.tableId, order);
        }
      }

      const statusRank: Record<OrderItemKitchenStatus, number> = {
        PENDING: 0,
        SENT: 1,
        PREPARING: 2,
        READY: 3,
        SERVED: 4,
        CANCELLED: 5,
      };
      const nowMs = Date.now();
      return tables.map((table) => {
        const openOrder = orderByTableId.get(table.id) ?? null;
        let lowestKitchenStatus: OrderItemKitchenStatus | null = null;
        if (openOrder && openOrder.items.length > 0) {
          lowestKitchenStatus = openOrder.items.reduce<OrderItemKitchenStatus>(
            (min, item) =>
              statusRank[item.kitchenStatus] < statusRank[min] ? item.kitchenStatus : min,
            openOrder.items[0].kitchenStatus,
          );
        }
        return {
          id: table.id,
          areaId: table.areaId,
          areaName: table.area.name,
          name: table.name,
          seats: table.seats,
          sortOrder: table.sortOrder,
          openOrderId: openOrder ? openOrder.id : null,
          orderNumber: openOrder ? openOrder.orderNumber : null,
          orderStatus: openOrder ? openOrder.status : null,
          guests: openOrder ? openOrder.guests : null,
          runningTotalPaise: openOrder ? this.extractGrandTotalPaise(openOrder.totals) : null,
          minutesOpen: openOrder
            ? Math.max(0, Math.floor((nowMs - openOrder.createdAt.getTime()) / 60_000))
            : null,
          readyAt: openOrder?.readyAt ? openOrder.readyAt.toISOString() : null,
          kitchenStatus: lowestKitchenStatus,
        };
      });
    });
  }

  private extractGrandTotalPaise(totals: Prisma.JsonValue): number {
    if (totals && typeof totals === 'object' && !Array.isArray(totals)) {
      const val = (totals as Record<string, unknown>).grandTotalPaise;
      if (typeof val === 'number' && Number.isSafeInteger(val)) {
        return val;
      }
    }
    return 0;
  }

  private assertTablesEnabled(outlet: {
    businessType: BusinessType;
    modules: Prisma.JsonValue;
  }): void {
    const modules =
      outlet.modules && typeof outlet.modules === 'object' && !Array.isArray(outlet.modules)
        ? (outlet.modules as Record<string, unknown>)
        : {};
    if (outlet.businessType === 'CLOUD_KITCHEN' || modules.tables !== true) {
      throw new BadRequestException('Tables are not enabled for this outlet');
    }
  }

  private async assertOutletAccess(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    outletId: string,
  ): Promise<{ id: string; businessType: BusinessType; modules: Prisma.JsonValue }> {
    const outlet = await tx.outlet.findFirst({
      where: { id: outletId, tenantId: user.tenantId, archivedAt: null },
      select: { id: true, businessType: true, modules: true },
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
}
