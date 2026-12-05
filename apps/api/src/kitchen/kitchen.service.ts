import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  type KitchenStation,
  KotKind,
  KotStatus,
  OrderItemKitchenStatus,
  type Prisma,
  type StationRoute,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import { RedisService } from '../redis/redis.service.js';
import type {
  CreateKitchenStationDto,
  KotVersionDto,
  ListKotsQueryDto,
  PutStationRoutesDto,
  SendKotDto,
  UpdateKitchenStationDto,
  UpdateKotStatusDto,
} from './dto/kitchen.dto.js';
import {
  KOT_EVENT_EMITTER,
  KOT_PRINT_GATEWAY,
  type KotEventEmitter,
  type KotPrintGateway,
} from './kitchen-printing.interface.js';

const KOT_IDEMPOTENCY_TTL_SEC = 24 * 60 * 60;
const STATION_INCLUDE = {
  printers: {
    include: {
      printer: {
        select: {
          id: true,
          name: true,
          role: true,
          connection: true,
          paperWidth: true,
        },
      },
    },
  },
} as const;

const ACTIVE_KOT_STATUSES: KotStatus[] = [KotStatus.NEW, KotStatus.PREPARING, KotStatus.READY];

const KOT_STATUS_ORDER: Record<KotStatus, number> = {
  NEW: 0,
  PREPARING: 1,
  READY: 2,
  SERVED: 3,
};

const KOT_TO_ORDER_ITEM_STATUS: Record<KotStatus, OrderItemKitchenStatus> = {
  NEW: 'SENT',
  PREPARING: 'PREPARING',
  READY: 'READY',
  SERVED: 'SERVED',
};

const KOT_INCLUDE = {
  station: { select: { id: true, name: true, isDefault: true } },
  items: { orderBy: { createdAt: 'asc' as const } },
  order: {
    select: {
      id: true,
      orderNumber: true,
      orderType: true,
      aggregator: true,
      aggregatorOrderRef: true,
      readyAt: true,
      table: { select: { name: true } },
    },
  },
};

export type KotWithDetails = Prisma.KotGetPayload<{
  include: typeof KOT_INCLUDE;
}>;

export interface KotFeedItem extends KotWithDetails {
  orderNumber: number;
  orderType: string;
  tableName: string | null;
  aggregator: string | null;
  minutesSinceSent: number;
}

export interface SendKotResponse {
  kots: KotWithDetails[];
}

export interface StationRoutesResponse {
  stations: KitchenStation[];
  routes: StationRoute[];
}

@Injectable()
export class KitchenService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly redis: RedisService,
    @Inject(KOT_PRINT_GATEWAY) private readonly kotPrintGateway: KotPrintGateway,
    @Inject(KOT_EVENT_EMITTER) private readonly kotEventEmitter: KotEventEmitter,
    @Optional() private readonly realtimeService?: RealtimeService,
  ) {}

  async listStations(
    user: AuthenticatedUser,
    outletId: string,
  ): Promise<KitchenStation[]> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);
      return tx.kitchenStation.findMany({
        where: {
          tenantId: user.tenantId,
          outletId,
          archivedAt: null,
        },
        include: STATION_INCLUDE,
        orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
    });
  }

  async createStation(
    user: AuthenticatedUser,
    outletId: string,
    dto: CreateKitchenStationDto,
    ip: string,
  ): Promise<KitchenStation> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);

      const isDefault = dto.isDefault ?? false;
      if (isDefault) {
        await tx.kitchenStation.updateMany({
          where: { tenantId: user.tenantId, outletId, isDefault: true, archivedAt: null },
          data: { isDefault: false },
        });
      }

      const station = await tx.kitchenStation.create({
        data: {
          tenantId: user.tenantId,
          outletId,
          name: dto.name.trim(),
          isDefault,
          sortOrder: dto.sortOrder ?? 0,
        },
      });

      if (dto.printerIds && dto.printerIds.length > 0) {
        const uniquePrinterIds = Array.from(new Set(dto.printerIds));
        await tx.stationPrinter.createMany({
          data: uniquePrinterIds.map((printerId) => ({
            tenantId: user.tenantId,
            stationId: station.id,
            printerId,
          })),
        });
      }

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'KITCHEN_STATION_CREATED',
        entityType: 'kitchen_station',
        entityId: station.id,
        metadata: { outletId, name: station.name, isDefault: station.isDefault },
        ip,
        tx,
      });

      return tx.kitchenStation.findFirstOrThrow({
        where: { id: station.id, tenantId: user.tenantId },
        include: STATION_INCLUDE,
      });
    });
  }

  async updateStation(
    user: AuthenticatedUser,
    outletId: string,
    stationId: string,
    dto: UpdateKitchenStationDto,
    ip: string,
  ): Promise<KitchenStation> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);

      const existing = await tx.kitchenStation.findFirst({
        where: { id: stationId, tenantId: user.tenantId, outletId, archivedAt: null },
      });
      if (!existing) {
        throw new NotFoundException('Kitchen station not found');
      }

      if (dto.isDefault === false && existing.isDefault) {
        throw new BadRequestException(
          'Cannot unset default station directly; mark another station as default instead',
        );
      }

      if (dto.isDefault === true && !existing.isDefault) {
        await tx.kitchenStation.updateMany({
          where: { tenantId: user.tenantId, outletId, isDefault: true, archivedAt: null },
          data: { isDefault: false },
        });
      }

      const updated = await tx.kitchenStation.update({
        where: { id: existing.id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        },
      });

      if (dto.printerIds !== undefined) {
        await tx.stationPrinter.deleteMany({
          where: { tenantId: user.tenantId, stationId: existing.id },
        });
        const uniquePrinterIds = Array.from(new Set(dto.printerIds));
        if (uniquePrinterIds.length > 0) {
          await tx.stationPrinter.createMany({
            data: uniquePrinterIds.map((printerId) => ({
              tenantId: user.tenantId,
              stationId: existing.id,
              printerId,
            })),
          });
        }
      }

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'KITCHEN_STATION_UPDATED',
        entityType: 'kitchen_station',
        entityId: updated.id,
        metadata: { outletId, name: updated.name, isDefault: updated.isDefault },
        ip,
        tx,
      });

      return tx.kitchenStation.findFirstOrThrow({
        where: { id: updated.id, tenantId: user.tenantId },
        include: STATION_INCLUDE,
      });
    });
  }

  async archiveStation(
    user: AuthenticatedUser,
    outletId: string,
    stationId: string,
    ip: string,
  ): Promise<KitchenStation> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);

      const existing = await tx.kitchenStation.findFirst({
        where: { id: stationId, tenantId: user.tenantId, outletId, archivedAt: null },
      });
      if (!existing) {
        throw new NotFoundException('Kitchen station not found');
      }
      if (existing.isDefault) {
        throw new BadRequestException('Cannot archive the default kitchen station');
      }

      const activeKotCount = await tx.kot.count({
        where: {
          tenantId: user.tenantId,
          stationId: existing.id,
          status: { in: ['NEW', 'PREPARING', 'READY'] },
        },
      });
      if (activeKotCount > 0) {
        throw new ConflictException(
          'Cannot archive a kitchen station that has active KOTs',
        );
      }

      await tx.stationRoute.deleteMany({
        where: { tenantId: user.tenantId, outletId, stationId: existing.id },
      });

      const archived = await tx.kitchenStation.update({
        where: { id: existing.id },
        data: { archivedAt: new Date() },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'KITCHEN_STATION_ARCHIVED',
        entityType: 'kitchen_station',
        entityId: archived.id,
        metadata: { outletId, name: archived.name },
        ip,
        tx,
      });

      return archived;
    });
  }

  async getStationRoutes(
    user: AuthenticatedUser,
    outletId: string,
  ): Promise<StationRoutesResponse> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);

      const [stations, routes] = await Promise.all([
        tx.kitchenStation.findMany({
          where: { tenantId: user.tenantId, outletId, archivedAt: null },
          include: STATION_INCLUDE,
          orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
        }),
        tx.stationRoute.findMany({
          where: { tenantId: user.tenantId, outletId },
          orderBy: { createdAt: 'asc' },
        }),
      ]);

      return { stations, routes };
    });
  }

  async putStationRoutes(
    user: AuthenticatedUser,
    outletId: string,
    dto: PutStationRoutesDto,
    ip: string,
  ): Promise<StationRoutesResponse> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);

      for (const route of dto.routes) {
        const hasCat = Boolean(route.categoryId);
        const hasItem = Boolean(route.itemId);
        if (hasCat === hasItem) {
          throw new BadRequestException(
            'Each station route must specify exactly one of categoryId or itemId',
          );
        }
      }

      const stationIds = Array.from(new Set(dto.routes.map((r) => r.stationId)));
      if (stationIds.length > 0) {
        const validStations = await tx.kitchenStation.findMany({
          where: {
            tenantId: user.tenantId,
            outletId,
            id: { in: stationIds },
            archivedAt: null,
          },
          select: { id: true },
        });
        if (validStations.length !== stationIds.length) {
          throw new NotFoundException('One or more kitchen stations not found for this outlet');
        }
      }

      const categoryIds = Array.from(
        new Set(dto.routes.map((r) => r.categoryId).filter((v): v is string => Boolean(v))),
      );
      if (categoryIds.length > 0) {
        const validCats = await tx.menuCategory.findMany({
          where: { tenantId: user.tenantId, id: { in: categoryIds }, archivedAt: null },
          select: { id: true },
        });
        if (validCats.length !== categoryIds.length) {
          throw new NotFoundException('One or more menu categories not found');
        }
      }

      const itemIds = Array.from(
        new Set(dto.routes.map((r) => r.itemId).filter((v): v is string => Boolean(v))),
      );
      if (itemIds.length > 0) {
        const validItems = await tx.menuItem.findMany({
          where: { tenantId: user.tenantId, id: { in: itemIds }, archivedAt: null },
          select: { id: true },
        });
        if (validItems.length !== itemIds.length) {
          throw new NotFoundException('One or more menu items not found');
        }
      }

      await tx.stationRoute.deleteMany({
        where: { tenantId: user.tenantId, outletId },
      });

      if (dto.routes.length > 0) {
        await tx.stationRoute.createMany({
          data: dto.routes.map((r) => ({
            tenantId: user.tenantId,
            outletId,
            stationId: r.stationId,
            categoryId: r.categoryId ?? null,
            itemId: r.itemId ?? null,
          })),
        });
      }

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'STATION_ROUTES_UPDATED',
        entityType: 'outlet',
        entityId: outletId,
        metadata: { outletId, routeCount: dto.routes.length },
        ip,
        tx,
      });

      const [stations, routes] = await Promise.all([
        tx.kitchenStation.findMany({
          where: { tenantId: user.tenantId, outletId, archivedAt: null },
          include: STATION_INCLUDE,
          orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
        }),
        tx.stationRoute.findMany({
          where: { tenantId: user.tenantId, outletId },
          orderBy: { createdAt: 'asc' },
        }),
      ]);

      return { stations, routes };
    });
  }

  async resolveStation(
    tx: Prisma.TransactionClient,
    tenantId: string,
    outletId: string,
    menuItemId: string,
    categoryId: string,
  ): Promise<KitchenStation> {
    const itemRoute = await tx.stationRoute.findFirst({
      where: {
        tenantId,
        outletId,
        itemId: menuItemId,
        station: { archivedAt: null },
      },
      include: { station: true },
    });
    if (itemRoute) {
      return itemRoute.station;
    }

    const categoryRoute = await tx.stationRoute.findFirst({
      where: {
        tenantId,
        outletId,
        categoryId,
        station: { archivedAt: null },
      },
      include: { station: true },
    });
    if (categoryRoute) {
      return categoryRoute.station;
    }

    const defaultStation = await tx.kitchenStation.findFirst({
      where: {
        tenantId,
        outletId,
        isDefault: true,
        archivedAt: null,
      },
    });
    if (defaultStation) {
      return defaultStation;
    }

    return tx.kitchenStation.create({
      data: {
        tenantId,
        outletId,
        name: 'Kitchen',
        isDefault: true,
        sortOrder: 0,
      },
    });
  }

  async sendKot(
    user: AuthenticatedUser,
    orderId: string,
    dto: SendKotDto,
    ip: string,
  ): Promise<SendKotResponse> {
    const idempotencyKey = `kot:send:${user.tenantId}:${orderId}:${dto.clientId}`;
    const cachedRaw = await this.redis.get(idempotencyKey);
    if (cachedRaw) {
      const cachedIds = JSON.parse(cachedRaw) as string[];
      if (cachedIds.length === 0) {
        return { kots: [] };
      }
      const existingKots = await this.prisma.withTenant(user.tenantId, async (tx) => {
        return tx.kot.findMany({
          where: { tenantId: user.tenantId, id: { in: cachedIds } },
          include: KOT_INCLUDE,
          orderBy: { kotNumber: 'asc' },
        });
      });
      return { kots: existingKots };
    }

    const result = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const order = await tx.posOrder.findFirst({
        where: { id: orderId, tenantId: user.tenantId },
        select: {
          id: true,
          outletId: true,
          businessDate: true,
          status: true,
          version: true,
        },
      });
      if (!order) {
        throw new NotFoundException('Order not found');
      }
      await this.assertOutletAccess(tx, user, order.outletId);

      if (order.version !== dto.version) {
        throw new ConflictException(
          `Order version mismatch: expected ${order.version}, got ${dto.version}`,
        );
      }
      if (order.status === 'CANCELLED') {
        throw new BadRequestException('Cannot send KOT for a cancelled order');
      }

      const kots = await this.sendUnsentItemsInTx(tx, user, order.id);

      if (kots.length > 0) {
        await tx.posOrder.update({
          where: { id: order.id },
          data: { version: { increment: 1 } },
        });

        await this.auditService.record({
          tenantId: user.tenantId,
          userId: user.userId,
          action: 'KOT_SENT',
          entityType: 'pos_order',
          entityId: order.id,
          metadata: {
            outletId: order.outletId,
            clientId: dto.clientId,
            kotIds: kots.map((k) => k.id),
            kotNumbers: kots.map((k) => k.kotNumber),
          },
          ip,
          tx,
        });
      }

      return { outletId: order.outletId, kots };
    });

    await this.redis.set(
      idempotencyKey,
      JSON.stringify(result.kots.map((k) => k.id)),
      'EX',
      KOT_IDEMPOTENCY_TTL_SEC,
    );

    if (result.kots.length > 0) {
      await this.notifyKotsCreated(
        user.tenantId,
        result.outletId,
        orderId,
        result.kots.map((k) => k.id),
        Array.from(new Set(result.kots.map((k) => k.stationId))),
      );
    }

    return { kots: result.kots };
  }

  async sendUnsentItemsInTx(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    orderId: string,
  ): Promise<KotWithDetails[]> {
    const order = await tx.posOrder.findFirst({
      where: { id: orderId, tenantId: user.tenantId },
      include: {
        items: {
          where: { status: 'ACTIVE' },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          include: {
            menuItem: { select: { id: true, categoryId: true } },
          },
        },
      },
    });
    if (!order) {
      throw new NotFoundException('Order not found');
    }

    const unsentItems = order.items.filter((item) => item.qty - item.sentQty > 0);
    if (unsentItems.length === 0) {
      return [];
    }

    const stationItemsMap = new Map<
      string,
      {
        station: KitchenStation;
        entries: Array<{ item: (typeof unsentItems)[number]; unsentQty: number }>;
      }
    >();

    for (const item of unsentItems) {
      const station = await this.resolveStation(
        tx,
        user.tenantId,
        order.outletId,
        item.menuItemId,
        item.menuItem.categoryId,
      );
      const group = stationItemsMap.get(station.id) ?? { station, entries: [] };
      group.entries.push({ item, unsentQty: item.qty - item.sentQty });
      stationItemsMap.set(station.id, group);
    }

    const createdKots: KotWithDetails[] = [];
    for (const { station, entries } of stationItemsMap.values()) {
      const kotNumber = await this.allocateKotNumber(
        tx,
        user.tenantId,
        order.outletId,
        order.businessDate,
      );

      const kot = await tx.kot.create({
        data: {
          tenantId: user.tenantId,
          outletId: order.outletId,
          orderId: order.id,
          stationId: station.id,
          kotNumber,
          businessDate: order.businessDate,
          kind: KotKind.NEW,
          status: 'NEW',
          createdBy: user.userId,
          items: {
            create: entries.map(({ item, unsentQty }) => ({
              orderItemId: item.id,
              itemName: item.itemName,
              variantName: item.variantName,
              addons: item.addons as Prisma.InputJsonValue,
              qty: unsentQty,
              notes: item.notes,
              status: 'NEW',
            })),
          },
        },
        include: KOT_INCLUDE,
      });

      createdKots.push(kot);

      for (const { item } of entries) {
        await tx.orderItem.update({
          where: { id: item.id },
          data: {
            sentQty: item.qty,
            kitchenStatus: item.kitchenStatus === 'PENDING' ? 'SENT' : item.kitchenStatus,
          },
        });
      }
    }

    return createdKots;
  }

  async createCancelKotInTx(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    params: {
      outletId: string;
      orderId: string;
      businessDate: string;
      orderItem: {
        id: string;
        menuItemId: string;
        categoryId: string;
        itemName: string;
        variantName: string;
        addons: Prisma.JsonValue;
        notes: string | null;
      };
      cancelledQty: number;
    },
  ): Promise<KotWithDetails> {
    const station = await this.resolveStation(
      tx,
      user.tenantId,
      params.outletId,
      params.orderItem.menuItemId,
      params.orderItem.categoryId,
    );

    const kotNumber = await this.allocateKotNumber(
      tx,
      user.tenantId,
      params.outletId,
      params.businessDate,
    );

    return tx.kot.create({
      data: {
        tenantId: user.tenantId,
        outletId: params.outletId,
        orderId: params.orderId,
        stationId: station.id,
        kotNumber,
        businessDate: params.businessDate,
        kind: KotKind.CANCEL,
        status: 'NEW',
        createdBy: user.userId,
        items: {
          create: [
            {
              orderItemId: params.orderItem.id,
              itemName: params.orderItem.itemName,
              variantName: params.orderItem.variantName,
              addons: params.orderItem.addons as Prisma.InputJsonValue,
              qty: params.cancelledQty,
              notes: params.orderItem.notes,
              status: 'NEW',
            },
          ],
        },
      },
      include: KOT_INCLUDE,
    });
  }

  async notifyKotsCreated(
    tenantId: string,
    outletId: string,
    orderId: string,
    kotIds: string[],
    stationIds?: string[],
  ): Promise<void> {
    if (kotIds.length === 0) {
      return;
    }
    await this.kotPrintGateway.queueKotPrint(kotIds, tenantId);
    await this.kotEventEmitter.emitKotCreated({
      tenantId,
      outletId,
      orderId,
      kotIds,
      ...(stationIds ? { stationIds } : {}),
    });
  }

  async listKots(user: AuthenticatedUser, query: ListKotsQueryDto): Promise<KotFeedItem[]> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, query.outletId);

      const requestedStatuses = query.status
        ? query.status
            .split(',')
            .map((s) => s.trim().toUpperCase())
            .filter((s): s is KotStatus =>
              Object.values(KotStatus).includes(s as KotStatus),
            )
        : ACTIVE_KOT_STATUSES;

      if (query.status && requestedStatuses.length === 0) {
        throw new BadRequestException('Invalid KOT status filter');
      }

      const includeServed = requestedStatuses.includes(KotStatus.SERVED);

      const kots = await tx.kot.findMany({
        where: {
          tenantId: user.tenantId,
          outletId: query.outletId,
          ...(query.stationId ? { stationId: query.stationId } : {}),
          status: { in: requestedStatuses },
          ...(!includeServed ? { acknowledgedAt: null } : {}),
          ...(query.since ? { updatedAt: { gte: new Date(query.since) } } : {}),
        },
        include: KOT_INCLUDE,
        orderBy: [{ sentAt: 'asc' }, { kotNumber: 'asc' }],
      });

      const nowMs = Date.now();
      return kots.map((kot) => ({
        ...kot,
        orderNumber: kot.order.orderNumber,
        orderType: kot.order.orderType,
        tableName: kot.order.table?.name ?? null,
        aggregator: kot.order.aggregator ?? null,
        minutesSinceSent: Math.max(0, Math.floor((nowMs - kot.sentAt.getTime()) / 60_000)),
      }));
    });
  }

  async updateKotStatus(
    user: AuthenticatedUser,
    kotId: string,
    dto: UpdateKotStatusDto,
    ip: string,
  ): Promise<KotWithDetails> {
    const result = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const kot = await tx.kot.findFirst({
        where: { id: kotId, tenantId: user.tenantId },
        include: KOT_INCLUDE,
      });
      if (!kot) {
        throw new NotFoundException('KOT not found');
      }
      await this.assertOutletAccess(tx, user, kot.outletId);

      if (kot.version !== dto.version) {
        throw new ConflictException(
          `KOT version mismatch: expected ${kot.version}, got ${dto.version}`,
        );
      }

      if (kot.kind === KotKind.CANCEL) {
        throw new BadRequestException('Use /acknowledge for CANCEL KOTs');
      }

      if (KOT_STATUS_ORDER[dto.status] <= KOT_STATUS_ORDER[kot.status]) {
        throw new BadRequestException(
          `Cannot move KOT from ${kot.status} to ${dto.status}; status moves forward only (use /recall for READY -> PREPARING)`,
        );
      }

      const now = new Date();
      await tx.kot.update({
        where: { id: kot.id },
        data: {
          status: dto.status,
          version: { increment: 1 },
          ...(dto.status === KotStatus.READY && !kot.readyAt ? { readyAt: now } : {}),
          ...(dto.status === KotStatus.SERVED ? { servedAt: now } : {}),
        },
      });

      const targetRank = KOT_STATUS_ORDER[dto.status];
      for (const item of kot.items) {
        if (KOT_STATUS_ORDER[item.status] < targetRank) {
          await tx.kotItem.update({
            where: { id: item.id },
            data: { status: dto.status },
          });
        }
      }

      const readiness = await this.syncOrderItemAndOrderReadinessInTx(
        tx,
        user.tenantId,
        kot.orderId,
        kot.items.map((i) => i.orderItemId),
      );

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'KOT_STATUS_UPDATED',
        entityType: 'kot',
        entityId: kot.id,
        metadata: {
          outletId: kot.outletId,
          orderId: kot.orderId,
          fromStatus: kot.status,
          toStatus: dto.status,
        },
        ip,
        tx,
      });

      const updated = await tx.kot.findFirstOrThrow({
        where: { id: kot.id, tenantId: user.tenantId },
        include: KOT_INCLUDE,
      });

      return { updated, readiness };
    });

    await this.kotEventEmitter.emitKotUpdated({
      tenantId: user.tenantId,
      outletId: result.updated.outletId,
      orderId: result.updated.orderId,
      kotId: result.updated.id,
      stationId: result.updated.stationId,
      status: result.updated.status,
      version: result.updated.version,
    });

    if (result.readiness.becameReady && result.readiness.readyAt) {
      await this.realtimeService?.emitOrderReady({
        outletId: result.updated.outletId,
        orderId: result.updated.orderId,
        status: result.readiness.orderStatus,
        version: result.readiness.orderVersion,
        readyAt: result.readiness.readyAt,
      });
    }

    return result.updated;
  }

  async updateKotItemStatus(
    user: AuthenticatedUser,
    kotId: string,
    kotItemId: string,
    dto: UpdateKotStatusDto,
    ip: string,
  ): Promise<KotWithDetails> {
    const result = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const kot = await tx.kot.findFirst({
        where: { id: kotId, tenantId: user.tenantId },
        include: KOT_INCLUDE,
      });
      if (!kot) {
        throw new NotFoundException('KOT not found');
      }
      await this.assertOutletAccess(tx, user, kot.outletId);

      if (kot.version !== dto.version) {
        throw new ConflictException(
          `KOT version mismatch: expected ${kot.version}, got ${dto.version}`,
        );
      }

      if (kot.kind === KotKind.CANCEL) {
        throw new BadRequestException('Use /acknowledge for CANCEL KOTs');
      }

      const targetItem = kot.items.find((i) => i.id === kotItemId);
      if (!targetItem) {
        throw new NotFoundException('KOT item not found');
      }

      if (KOT_STATUS_ORDER[dto.status] <= KOT_STATUS_ORDER[targetItem.status]) {
        throw new BadRequestException(
          `Cannot move KOT item from ${targetItem.status} to ${dto.status}; status moves forward only`,
        );
      }

      await tx.kotItem.update({
        where: { id: targetItem.id },
        data: { status: dto.status },
      });

      const refreshedItems = await tx.kotItem.findMany({
        where: { tenantId: user.tenantId, kotId: kot.id },
      });

      const lowestStatus = refreshedItems.reduce<KotStatus>((minStatus, item) => {
        return KOT_STATUS_ORDER[item.status] < KOT_STATUS_ORDER[minStatus]
          ? item.status
          : minStatus;
      }, refreshedItems[0].status);

      const now = new Date();
      await tx.kot.update({
        where: { id: kot.id },
        data: {
          status: lowestStatus,
          version: { increment: 1 },
          ...(lowestStatus === KotStatus.READY && !kot.readyAt ? { readyAt: now } : {}),
          ...(lowestStatus === KotStatus.SERVED ? { servedAt: now } : {}),
        },
      });

      const readiness = await this.syncOrderItemAndOrderReadinessInTx(
        tx,
        user.tenantId,
        kot.orderId,
        [targetItem.orderItemId],
      );

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'KOT_ITEM_STATUS_UPDATED',
        entityType: 'kot_item',
        entityId: targetItem.id,
        metadata: {
          outletId: kot.outletId,
          kotId: kot.id,
          orderId: kot.orderId,
          fromStatus: targetItem.status,
          toStatus: dto.status,
          kotStatus: lowestStatus,
        },
        ip,
        tx,
      });

      const updated = await tx.kot.findFirstOrThrow({
        where: { id: kot.id, tenantId: user.tenantId },
        include: KOT_INCLUDE,
      });

      return { updated, readiness };
    });

    await this.kotEventEmitter.emitKotUpdated({
      tenantId: user.tenantId,
      outletId: result.updated.outletId,
      orderId: result.updated.orderId,
      kotId: result.updated.id,
      stationId: result.updated.stationId,
      status: result.updated.status,
      version: result.updated.version,
    });

    if (result.readiness.becameReady && result.readiness.readyAt) {
      await this.realtimeService?.emitOrderReady({
        outletId: result.updated.outletId,
        orderId: result.updated.orderId,
        status: result.readiness.orderStatus,
        version: result.readiness.orderVersion,
        readyAt: result.readiness.readyAt,
      });
    }

    return result.updated;
  }

  async recallKot(
    user: AuthenticatedUser,
    kotId: string,
    dto: KotVersionDto,
    ip: string,
  ): Promise<KotWithDetails> {
    const result = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const kot = await tx.kot.findFirst({
        where: { id: kotId, tenantId: user.tenantId },
        include: KOT_INCLUDE,
      });
      if (!kot) {
        throw new NotFoundException('KOT not found');
      }
      await this.assertOutletAccess(tx, user, kot.outletId);

      if (kot.version !== dto.version) {
        throw new ConflictException(
          `KOT version mismatch: expected ${kot.version}, got ${dto.version}`,
        );
      }

      if (kot.kind !== KotKind.NEW || kot.status !== KotStatus.READY) {
        throw new BadRequestException('Only READY KOTs can be recalled back to PREPARING');
      }

      await tx.kot.update({
        where: { id: kot.id },
        data: {
          status: KotStatus.PREPARING,
          readyAt: null,
          version: { increment: 1 },
        },
      });

      await tx.kotItem.updateMany({
        where: {
          tenantId: user.tenantId,
          kotId: kot.id,
          status: KotStatus.READY,
        },
        data: { status: KotStatus.PREPARING },
      });

      await this.syncOrderItemAndOrderReadinessInTx(
        tx,
        user.tenantId,
        kot.orderId,
        kot.items.map((i) => i.orderItemId),
      );

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'KOT_RECALLED',
        entityType: 'kot',
        entityId: kot.id,
        metadata: {
          outletId: kot.outletId,
          orderId: kot.orderId,
          reason: dto.reason?.trim() || null,
        },
        ip,
        tx,
      });

      return tx.kot.findFirstOrThrow({
        where: { id: kot.id, tenantId: user.tenantId },
        include: KOT_INCLUDE,
      });
    });

    const recallPayload = {
      tenantId: user.tenantId,
      outletId: result.outletId,
      orderId: result.orderId,
      kotId: result.id,
      stationId: result.stationId,
      status: result.status,
      version: result.version,
    };
    if (this.kotEventEmitter.emitKotRecalled) {
      await this.kotEventEmitter.emitKotRecalled(recallPayload);
    } else {
      await this.kotEventEmitter.emitKotUpdated(recallPayload);
    }

    return result;
  }

  async acknowledgeCancelKot(
    user: AuthenticatedUser,
    kotId: string,
    dto: KotVersionDto,
    ip: string,
  ): Promise<KotWithDetails> {
    const result = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const kot = await tx.kot.findFirst({
        where: { id: kotId, tenantId: user.tenantId },
        include: KOT_INCLUDE,
      });
      if (!kot) {
        throw new NotFoundException('KOT not found');
      }
      await this.assertOutletAccess(tx, user, kot.outletId);

      if (kot.version !== dto.version) {
        throw new ConflictException(
          `KOT version mismatch: expected ${kot.version}, got ${dto.version}`,
        );
      }

      if (kot.kind !== KotKind.CANCEL) {
        throw new BadRequestException('Only CANCEL KOTs can be acknowledged');
      }

      const now = new Date();
      await tx.kot.update({
        where: { id: kot.id },
        data: {
          status: KotStatus.SERVED,
          servedAt: now,
          acknowledgedAt: now,
          version: { increment: 1 },
        },
      });

      await tx.kotItem.updateMany({
        where: { tenantId: user.tenantId, kotId: kot.id },
        data: { status: KotStatus.SERVED },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'CANCEL_KOT_ACKNOWLEDGED',
        entityType: 'kot',
        entityId: kot.id,
        metadata: {
          outletId: kot.outletId,
          orderId: kot.orderId,
        },
        ip,
        tx,
      });

      return tx.kot.findFirstOrThrow({
        where: { id: kot.id, tenantId: user.tenantId },
        include: KOT_INCLUDE,
      });
    });

    await this.kotEventEmitter.emitKotUpdated({
      tenantId: user.tenantId,
      outletId: result.outletId,
      orderId: result.orderId,
      kotId: result.id,
      stationId: result.stationId,
      status: result.status,
      version: result.version,
    });

    return result;
  }

  private async syncOrderItemAndOrderReadinessInTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    orderId: string,
    orderItemIds: string[],
  ): Promise<{
    becameReady: boolean;
    readyAt: Date | null;
    orderStatus: string;
    orderVersion: number;
  }> {
    const uniqueItemIds = Array.from(new Set(orderItemIds));
    for (const orderItemId of uniqueItemIds) {
      const kotItems = await tx.kotItem.findMany({
        where: {
          tenantId,
          orderItemId,
          kot: { kind: KotKind.NEW },
        },
        select: { status: true },
      });
      if (kotItems.length === 0) {
        continue;
      }
      const lowest = kotItems.reduce<KotStatus>((minStatus, row) => {
        return KOT_STATUS_ORDER[row.status] < KOT_STATUS_ORDER[minStatus]
          ? row.status
          : minStatus;
      }, kotItems[0].status);

      await tx.orderItem.updateMany({
        where: { id: orderItemId, tenantId, status: 'ACTIVE' },
        data: { kitchenStatus: KOT_TO_ORDER_ITEM_STATUS[lowest] },
      });
    }

    const [existingOrder, orderKots] = await Promise.all([
      tx.posOrder.findFirstOrThrow({
        where: { id: orderId, tenantId },
        select: { readyAt: true, status: true, version: true },
      }),
      tx.kot.findMany({
        where: { tenantId, orderId, kind: KotKind.NEW },
        select: { status: true },
      }),
    ]);

    const allReadyOrServed =
      orderKots.length > 0 &&
      orderKots.every(
        (k) => k.status === KotStatus.READY || k.status === KotStatus.SERVED,
      );

    const nextReadyAt = allReadyOrServed ? (existingOrder.readyAt ?? new Date()) : null;
    const updatedOrder = await tx.posOrder.update({
      where: { id: orderId },
      data: {
        readyAt: nextReadyAt,
      },
      select: { status: true, version: true, readyAt: true },
    });

    return {
      becameReady: existingOrder.readyAt === null && updatedOrder.readyAt !== null,
      readyAt: updatedOrder.readyAt,
      orderStatus: updatedOrder.status,
      orderVersion: updatedOrder.version,
    };
  }

  private async allocateKotNumber(
    tx: Prisma.TransactionClient,
    tenantId: string,
    outletId: string,
    businessDate: string,
  ): Promise<number> {
    await tx.$executeRaw`
      INSERT INTO kot_sequence (id, tenant_id, outlet_id, business_date, next_no, created_at, updated_at)
      VALUES (gen_random_uuid(), ${tenantId}::uuid, ${outletId}::uuid, ${businessDate}, 1, NOW(), NOW())
      ON CONFLICT (outlet_id, business_date) DO NOTHING;
    `;

    const rows = await tx.$queryRaw<Array<{ id: string; next_no: number }>>`
      SELECT id, next_no
      FROM kot_sequence
      WHERE outlet_id = ${outletId}::uuid
        AND business_date = ${businessDate}
      FOR UPDATE;
    `;

    const seqRow = rows[0];
    const allocatedNo = Number(seqRow.next_no);

    await tx.$executeRaw`
      UPDATE kot_sequence
      SET next_no = next_no + 1, updated_at = NOW()
      WHERE id = ${seqRow.id}::uuid;
    `;

    return allocatedNo;
  }

  private async assertOutletAccess(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    outletId: string,
  ): Promise<void> {
    const outlet = await tx.outlet.findFirst({
      where: { id: outletId, tenantId: user.tenantId, archivedAt: null },
      select: { id: true },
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
  }
}
