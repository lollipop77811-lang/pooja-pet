import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  ActivationEventType,
  type Approval,
  ApprovalAction,
  type BusinessType,
  type Invoice,
  InvoiceDocumentType,
  type OrderStatus,
  OrderType,
  PaymentMethod,
  type Prisma,
} from '@prisma/client';
import {
  type BillDiscountInput,
  type BillServiceChargeInput,
  calculateBill,
  type CalculateBillOutput,
  type GstScheme,
} from '@restaurant-saas/pricing';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { AuditService } from '../audit/audit.service.js';
import { maskDinerName, maskDinerPhone } from '../privacy/privacy.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import {
  enqueueInventoryOutboxEvent,
  INVENTORY_OUTBOX_EVENT_TYPES,
} from '../inventory/stock-outbox.helper.js';
import { computeFinancialYear, InvoicesService } from '../invoices/invoices.service.js';
import { KitchenService } from '../kitchen/kitchen.service.js';
import {
  DEFAULT_OUTLET_SETTINGS,
  defaultKotModeForBusinessType,
  OUTLET_GST_SCHEMES,
  OUTLET_KOT_MODES,
  type OutletGstScheme,
  type OutletKotMode,
} from '../outlets/dto/outlet.dto.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import type {
  AddOrderItemsDto,
  ApplyDiscountDto,
  CancelOrderDto,
  CreateOrderDto,
  CreatePaymentDto,
  ListOrdersQueryDto,
  OrderItemInputDto,
  OrderVersionDto,
  SettleOrderDto,
  UpdateOrderDto,
  UpdateOrderItemDto,
  UpdateServiceChargeDto,
  VoidOrderItemDto,
} from './dto/orders.dto.js';

const IST_OFFSET_MINUTES = 330;
const OPEN_ORDER_STATUSES: OrderStatus[] = ['OPEN', 'HELD', 'BILLED'];
const MODIFIABLE_ORDER_STATUSES: OrderStatus[] = ['OPEN', 'HELD'];

const ORDER_INCLUDE = {
  items: {
    orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }],
  },
  payments: {
    orderBy: { createdAt: 'asc' as const },
  },
  invoice: true,
  table: { select: { id: true, name: true, areaId: true } },
  channel: { select: { id: true, code: true, name: true } },
};

export type PosOrderWithDetails = Prisma.PosOrderGetPayload<{
  include: typeof ORDER_INCLUDE;
}>;

interface AddonSnapshot {
  id: string;
  name: string;
  pricePaise: number;
}

interface ParsedOutletSettings {
  pricesIncludeGst: boolean;
  gstScheme: OutletGstScheme;
  roundOff: boolean;
  businessDayStartHour: number;
  maxDiscountBpWithoutApproval: number;
  serviceCharge: { enabled: boolean; rateBp: number; taxRateBp: number };
  kotMode: OutletKotMode;
  autoSendOnlineOrders: boolean;
  requireDayOpen: boolean;
}

export function computeBusinessDate(now: Date, businessDayStartHour: number): string {
  const istMs = now.getTime() + IST_OFFSET_MINUTES * 60_000;
  const shiftedMs = istMs - businessDayStartHour * 3_600_000;
  return new Date(shiftedMs).toISOString().slice(0, 10);
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly approvalsService: ApprovalsService,
    private readonly invoicesService: InvoicesService,
    private readonly kitchenService: KitchenService,
    @Optional() private readonly realtimeService?: RealtimeService,
  ) {}

  private async emitOrderUpdated(order: {
    outletId: string;
    id: string;
    status: string;
    version: number;
  }): Promise<void> {
    await this.realtimeService?.emitOrderUpdated({
      outletId: order.outletId,
      orderId: order.id,
      status: order.status,
      version: order.version,
    });
  }

  async create(user: AuthenticatedUser, dto: CreateOrderDto): Promise<PosOrderWithDetails> {
    const result = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.posOrder.findUnique({
        where: {
          tenantId_clientId: { tenantId: user.tenantId, clientId: dto.clientId },
        },
        include: ORDER_INCLUDE,
      });
      if (existing) {
        await this.assertOutletAccess(tx, user, existing.outletId);
        return { order: existing, sentKotIds: [] as string[], outletId: existing.outletId };
      }

      const outlet = await this.assertOutletAccess(tx, user, dto.outletId);
      const outletSettings = this.parseOutletSettings(outlet.settings, outlet.businessType);

      const normalizedChannelCode = dto.channelCode.trim().toUpperCase();
      const channel = await tx.salesChannel.findFirst({
        where: {
          tenantId: user.tenantId,
          archivedAt: null,
          code: { equals: normalizedChannelCode, mode: 'insensitive' },
        },
        select: { id: true, code: true },
      });
      if (!channel) {
        throw new NotFoundException(`Sales channel "${dto.channelCode}" not found`);
      }

      this.validateOrderTypeAndChannel({
        outlet,
        orderType: dto.orderType,
        channelCode: channel.code,
        tableId: dto.tableId,
        aggregator: dto.aggregator,
        aggregatorOrderRef: dto.aggregatorOrderRef,
      });

      if (dto.tableId) {
        await this.assertTableAvailable(tx, user.tenantId, outlet.id, dto.tableId);
      }

      const businessDate = computeBusinessDate(new Date(), outletSettings.businessDayStartHour);
      if (outletSettings.requireDayOpen) {
        const daySession = await tx.daySession.findUnique({
          where: {
            outletId_businessDate: { outletId: outlet.id, businessDate },
          },
          select: { status: true },
        });
        if (!daySession || daySession.status !== 'OPEN') {
          throw new BadRequestException(
            `Business day ${businessDate} must be open before creating orders`,
          );
        }
      }

      const preparedItems = await this.prepareOrderItems(
        tx,
        user.tenantId,
        outlet.id,
        channel.id,
        dto.items,
      );

      const orderNumber = await this.allocateOrderNumber(
        tx,
        user.tenantId,
        outlet.id,
        businessDate,
      );

      const created = await tx.posOrder.create({
        data: {
          tenantId: user.tenantId,
          outletId: outlet.id,
          clientId: dto.clientId,
          orderNumber,
          businessDate,
          orderType: dto.orderType,
          channelId: channel.id,
          tableId: dto.tableId ?? null,
          aggregator: dto.aggregator ?? null,
          aggregatorOrderRef: dto.aggregatorOrderRef?.trim() || null,
          customerName: dto.customerName?.trim() || null,
          customerPhone: dto.customerPhone?.trim() || null,
          guests: dto.guests ?? null,
          status: 'OPEN',
          pricesIncludeGst: outletSettings.pricesIncludeGst,
          gstScheme: outletSettings.gstScheme,
          serviceCharge: outletSettings.serviceCharge as unknown as Prisma.InputJsonValue,
          totals: {},
          notes: dto.notes?.trim() || null,
          createdBy: user.userId,
          items: {
            create: preparedItems.map((item, index) => ({
              outletId: outlet.id,
              businessDate,
              clientId: item.clientId,
              menuItemId: item.menuItemId,
              variantId: item.variantId,
              itemName: item.itemName,
              variantName: item.variantName,
              unitPricePaise: item.unitPricePaise,
              addons: item.addons as unknown as Prisma.InputJsonValue,
              qty: item.qty,
              taxRateBp: item.taxRateBp,
              hsnCode: item.hsnCode,
              notes: item.notes,
              sortOrder: index,
            })),
          },
        },
        include: ORDER_INCLUDE,
      });

      const totals = this.recalculateTotalsJson(created, outletSettings.roundOff);
      const savedOrder = await tx.posOrder.update({
        where: { id: created.id },
        data: { totals },
        include: ORDER_INCLUDE,
      });

      const shouldAutoSend =
        outletSettings.kotMode === 'AUTO_ON_SAVE' ||
        (dto.aggregator != null && outletSettings.autoSendOnlineOrders);

      let sentKotIds: string[] = [];
      if (shouldAutoSend) {
        const kots = await this.kitchenService.sendUnsentItemsInTx(tx, user, savedOrder.id);
        sentKotIds = kots.map((k) => k.id);
      }

      const finalOrder =
        sentKotIds.length > 0 ? await this.loadOrderOrThrow(tx, user, savedOrder.id) : savedOrder;

      return { order: finalOrder, sentKotIds, outletId: outlet.id };
    });

    if (result.sentKotIds.length > 0) {
      await this.kitchenService.notifyKotsCreated(
        user.tenantId,
        result.outletId,
        result.order.id,
        result.sentKotIds,
      );
    }

    await this.emitOrderUpdated(result.order);
    return result.order;
  }

  async addItems(
    user: AuthenticatedUser,
    orderId: string,
    dto: AddOrderItemsDto,
  ): Promise<PosOrderWithDetails> {
    const result = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const order = await this.loadOrderOrThrow(tx, user, orderId);

      const existingClientIds = new Set(order.items.map((item) => item.clientId));
      if (dto.items.every((item) => existingClientIds.has(item.clientId))) {
        return { order, sentKotIds: [] as string[], outletId: order.outletId };
      }

      this.assertVersion(order, dto.version);
      this.assertModifiable(order);

      const outlet = await this.assertOutletAccess(tx, user, order.outletId);
      const outletSettings = this.parseOutletSettings(outlet.settings, outlet.businessType);

      const newItemsOnly = dto.items.filter((item) => !existingClientIds.has(item.clientId));
      const preparedItems = await this.prepareOrderItems(
        tx,
        user.tenantId,
        order.outletId,
        order.channelId,
        newItemsOnly,
      );

      const baseSortOrder = order.items.length;
      await tx.orderItem.createMany({
        data: preparedItems.map((item, idx) => ({
          tenantId: user.tenantId,
          outletId: order.outletId,
          orderId: order.id,
          businessDate: order.businessDate,
          clientId: item.clientId,
          menuItemId: item.menuItemId,
          variantId: item.variantId,
          itemName: item.itemName,
          variantName: item.variantName,
          unitPricePaise: item.unitPricePaise,
          addons: item.addons as unknown as Prisma.InputJsonValue,
          qty: item.qty,
          taxRateBp: item.taxRateBp,
          hsnCode: item.hsnCode,
          notes: item.notes,
          sortOrder: baseSortOrder + idx,
        })),
      });

      const updated = await this.recalculateAndBumpVersion(tx, order.id, outletSettings.roundOff);

      const shouldAutoSend =
        outletSettings.kotMode === 'AUTO_ON_SAVE' ||
        (order.aggregator != null && outletSettings.autoSendOnlineOrders);

      let sentKotIds: string[] = [];
      if (shouldAutoSend) {
        const kots = await this.kitchenService.sendUnsentItemsInTx(tx, user, order.id);
        sentKotIds = kots.map((k) => k.id);
      }

      const finalOrder =
        sentKotIds.length > 0 ? await this.loadOrderOrThrow(tx, user, order.id) : updated;

      return { order: finalOrder, sentKotIds, outletId: order.outletId };
    });

    if (result.sentKotIds.length > 0) {
      await this.kitchenService.notifyKotsCreated(
        user.tenantId,
        result.outletId,
        result.order.id,
        result.sentKotIds,
      );
    }

    await this.emitOrderUpdated(result.order);
    return result.order;
  }

  async updateItem(
    user: AuthenticatedUser,
    orderId: string,
    itemId: string,
    dto: UpdateOrderItemDto,
    ip = 'unknown',
  ): Promise<PosOrderWithDetails> {
    const result = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const order = await this.loadOrderOrThrow(tx, user, orderId);
      this.assertVersion(order, dto.version);
      this.assertModifiable(order);

      const targetItem = order.items.find(
        (item) => item.id === itemId && item.status === 'ACTIVE',
      );
      if (!targetItem) {
        throw new NotFoundException('Active order item not found');
      }

      const outlet = await this.assertOutletAccess(tx, user, order.outletId);
      const outletSettings = this.parseOutletSettings(outlet.settings, outlet.businessType);

      const sentKotIds: string[] = [];
      let nextSentQty = targetItem.sentQty;

      if (targetItem.sentQty > 0) {
        if (dto.notes !== undefined) {
          const normalizedNotes = dto.notes ? dto.notes.trim() : null;
          if (normalizedNotes !== targetItem.notes) {
            throw new BadRequestException(
              'Cannot edit notes or add-ons after item is sent to kitchen; void and re-add instead',
            );
          }
        }

        if (dto.qty !== undefined && dto.qty < targetItem.sentQty) {
          if (!dto.approvalId) {
            throw new ForbiddenException(
              'Decreasing quantity of an item sent to kitchen requires manager approval',
            );
          }
          const approval = await this.approvalsService.consumeApproval(tx, {
            tenantId: user.tenantId,
            outletId: order.outletId,
            orderId: order.id,
            action: ApprovalAction.VOID_ITEM,
            approvalId: dto.approvalId,
          });

          const cancelledQty = targetItem.sentQty - dto.qty;
          nextSentQty = dto.qty;

          const menuItem = await tx.menuItem.findFirstOrThrow({
            where: { id: targetItem.menuItemId, tenantId: user.tenantId },
            select: { categoryId: true },
          });

          const cancelKot = await this.kitchenService.createCancelKotInTx(tx, user, {
            outletId: order.outletId,
            orderId: order.id,
            businessDate: order.businessDate,
            orderItem: {
              id: targetItem.id,
              menuItemId: targetItem.menuItemId,
              categoryId: menuItem.categoryId,
              itemName: targetItem.itemName,
              variantName: targetItem.variantName,
              addons: targetItem.addons,
              notes: targetItem.notes,
            },
            cancelledQty,
          });
          sentKotIds.push(cancelKot.id);

          await this.auditService.record({
            tenantId: user.tenantId,
            userId: user.userId,
            action: 'ORDER_ITEM_QTY_REDUCED',
            entityType: 'order_item',
            entityId: targetItem.id,
            metadata: {
              outletId: order.outletId,
              orderId: order.id,
              cancelledQty,
              cancelKotId: cancelKot.id,
              approvalId: approval.id,
              approvedBy: approval.approvedBy,
              reason: dto.reason?.trim() || null,
            },
            ip,
            tx,
          });
        }
      }

      await tx.orderItem.update({
        where: { id: targetItem.id },
        data: {
          ...(dto.qty !== undefined ? { qty: dto.qty, sentQty: nextSentQty } : {}),
          ...(dto.notes !== undefined
            ? { notes: dto.notes ? dto.notes.trim() : null }
            : {}),
        },
      });

      const updated = await this.recalculateAndBumpVersion(tx, order.id, outletSettings.roundOff);
      return { order: updated, sentKotIds, outletId: order.outletId };
    });

    if (result.sentKotIds.length > 0) {
      await this.kitchenService.notifyKotsCreated(
        user.tenantId,
        result.outletId,
        result.order.id,
        result.sentKotIds,
      );
    }

    await this.emitOrderUpdated(result.order);
    return result.order;
  }

  async hold(
    user: AuthenticatedUser,
    orderId: string,
    dto: OrderVersionDto,
  ): Promise<PosOrderWithDetails> {
    const updated = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const order = await this.loadOrderOrThrow(tx, user, orderId);
      this.assertVersion(order, dto.version);

      if (order.status !== 'OPEN') {
        throw new BadRequestException(`Cannot hold order in status ${order.status}`);
      }

      return tx.posOrder.update({
        where: { id: order.id },
        data: { status: 'HELD', version: { increment: 1 } },
        include: ORDER_INCLUDE,
      });
    });
    await this.emitOrderUpdated(updated);
    return updated;
  }

  async resume(
    user: AuthenticatedUser,
    orderId: string,
    dto: OrderVersionDto,
  ): Promise<PosOrderWithDetails> {
    const updated = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const order = await this.loadOrderOrThrow(tx, user, orderId);
      this.assertVersion(order, dto.version);

      if (order.status !== 'HELD') {
        throw new BadRequestException(`Cannot resume order in status ${order.status}`);
      }

      return tx.posOrder.update({
        where: { id: order.id },
        data: { status: 'OPEN', version: { increment: 1 } },
        include: ORDER_INCLUDE,
      });
    });
    await this.emitOrderUpdated(updated);
    return updated;
  }

  async update(
    user: AuthenticatedUser,
    orderId: string,
    dto: UpdateOrderDto,
  ): Promise<PosOrderWithDetails> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const order = await this.loadOrderOrThrow(tx, user, orderId);
      this.assertVersion(order, dto.version);
      this.assertModifiable(order);

      const outlet = await this.assertOutletAccess(tx, user, order.outletId);

      if (dto.tableId !== undefined && dto.tableId !== order.tableId) {
        if (dto.tableId === null) {
          if (order.orderType === 'DINE_IN') {
            throw new BadRequestException('DINE_IN orders must have a table');
          }
        } else {
          this.assertTablesAllowed(outlet);
          await this.assertTableAvailable(tx, user.tenantId, outlet.id, dto.tableId, order.id);
        }
      }

      return tx.posOrder.update({
        where: { id: order.id },
        data: {
          ...(dto.tableId !== undefined ? { tableId: dto.tableId } : {}),
          ...(dto.customerName !== undefined
            ? { customerName: dto.customerName ? dto.customerName.trim() : null }
            : {}),
          ...(dto.customerPhone !== undefined
            ? { customerPhone: dto.customerPhone ? dto.customerPhone.trim() : null }
            : {}),
          ...(dto.guests !== undefined ? { guests: dto.guests } : {}),
          ...(dto.notes !== undefined
            ? { notes: dto.notes ? dto.notes.trim() : null }
            : {}),
          version: { increment: 1 },
        },
        include: ORDER_INCLUDE,
      });
    });
  }

  async cancel(
    user: AuthenticatedUser,
    orderId: string,
    dto: CancelOrderDto,
    ip: string,
  ): Promise<PosOrderWithDetails> {
    const cancelled = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const order = await this.loadOrderOrThrow(tx, user, orderId);
      this.assertVersion(order, dto.version);

      if (order.status === 'PAID' || order.status === 'CANCELLED') {
        throw new BadRequestException(`Cannot cancel order in status ${order.status}`);
      }

      const invoice = await tx.invoice.findFirst({
        where: { tenantId: user.tenantId, orderId: order.id },
        select: { id: true },
      });
      if (invoice) {
        throw new ConflictException('Cannot cancel an order that has an issued invoice');
      }

      const cancelled = await tx.posOrder.update({
        where: { id: order.id },
        data: {
          status: 'CANCELLED',
          closedAt: new Date(),
          version: { increment: 1 },
        },
        include: ORDER_INCLUDE,
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'ORDER_CANCELLED',
        entityType: 'pos_order',
        entityId: cancelled.id,
        metadata: {
          outletId: cancelled.outletId,
          orderNumber: cancelled.orderNumber,
          reason: dto.reason.trim(),
        },
        ip,
        tx,
      });

      return cancelled;
    });
    await this.emitOrderUpdated(cancelled);
    return cancelled;
  }

  async applyDiscount(
    user: AuthenticatedUser,
    orderId: string,
    dto: ApplyDiscountDto,
    ip: string,
  ): Promise<PosOrderWithDetails> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const order = await this.loadOrderOrThrow(tx, user, orderId);
      this.assertVersion(order, dto.version);

      if (order.status === 'PAID' || order.status === 'CANCELLED') {
        throw new BadRequestException(`Cannot apply discount in status ${order.status}`);
      }

      const outlet = await this.assertOutletAccess(tx, user, order.outletId);
      const outletSettings = this.parseOutletSettings(outlet.settings, outlet.businessType);

      const lineDiscountMap = new Map<string, BillDiscountInput | null>();
      for (const entry of dto.lineDiscounts ?? []) {
        const activeItem = order.items.find(
          (i) => i.id === entry.itemId && i.status === 'ACTIVE',
        );
        if (!activeItem) {
          throw new NotFoundException(`Active order item "${entry.itemId}" not found`);
        }
        lineDiscountMap.set(entry.itemId, entry.discount ?? null);
      }

      const candidateOrderDiscount: Prisma.JsonValue =
        dto.orderDiscount !== undefined
          ? ((dto.orderDiscount ?? {}) as unknown as Prisma.JsonValue)
          : order.orderDiscount;

      const candidateOrder: PosOrderWithDetails = {
        ...order,
        orderDiscount: candidateOrderDiscount,
        items: order.items.map((item) => {
          if (!lineDiscountMap.has(item.id)) {
            return item;
          }
          const nextDiscount = lineDiscountMap.get(item.id);
          return {
            ...item,
            lineDiscount: (nextDiscount ?? {}) as unknown as Prisma.JsonValue,
          };
        }),
      };

      const bill = this.computeBillForOrder(candidateOrder, outletSettings.roundOff);
      const exceedsLimit =
        BigInt(bill.totals.discountPaise) * 10000n >
        BigInt(bill.totals.grossPaise) * BigInt(outletSettings.maxDiscountBpWithoutApproval);

      let approval: Approval | null = null;
      if (exceedsLimit) {
        if (!dto.approvalId) {
          throw new ForbiddenException(
            'Discount exceeds outlet limit and requires manager approval',
          );
        }
        approval = await this.approvalsService.consumeApproval(tx, {
          tenantId: user.tenantId,
          outletId: order.outletId,
          orderId: order.id,
          action: ApprovalAction.DISCOUNT,
          approvalId: dto.approvalId,
        });
      } else if (dto.approvalId) {
        approval = await this.approvalsService.consumeApproval(tx, {
          tenantId: user.tenantId,
          outletId: order.outletId,
          orderId: order.id,
          action: ApprovalAction.DISCOUNT,
          approvalId: dto.approvalId,
        });
      }

      for (const [itemId, discount] of lineDiscountMap.entries()) {
        await tx.orderItem.update({
          where: { id: itemId },
          data: {
            lineDiscount: (discount ?? {}) as unknown as Prisma.InputJsonValue,
          },
        });
      }

      const totals = {
        ...bill.totals,
        taxSummary: bill.taxSummary,
        documentType: bill.documentType,
      } as unknown as Prisma.InputJsonValue;

      const updated = await tx.posOrder.update({
        where: { id: order.id },
        data: {
          ...(dto.orderDiscount !== undefined
            ? { orderDiscount: (dto.orderDiscount ?? {}) as unknown as Prisma.InputJsonValue }
            : {}),
          totals,
          version: { increment: 1 },
        },
        include: ORDER_INCLUDE,
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'ORDER_DISCOUNT_APPLIED',
        entityType: 'pos_order',
        entityId: updated.id,
        metadata: {
          outletId: updated.outletId,
          requestedBy: user.userId,
          approvedBy: approval?.approvedBy ?? null,
          approvalId: approval?.id ?? null,
          discountPaise: bill.totals.discountPaise,
          reason: dto.reason.trim(),
        },
        ip,
        tx,
      });

      return updated;
    });
  }

  async voidItem(
    user: AuthenticatedUser,
    orderId: string,
    itemId: string,
    dto: VoidOrderItemDto,
    ip: string,
  ): Promise<PosOrderWithDetails> {
    const result = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const order = await this.loadOrderOrThrow(tx, user, orderId);
      this.assertVersion(order, dto.version);

      if (order.status === 'PAID' || order.status === 'CANCELLED') {
        throw new BadRequestException(`Cannot void item on order in status ${order.status}`);
      }

      const targetItem = order.items.find(
        (item) => item.id === itemId && item.status === 'ACTIVE',
      );
      if (!targetItem) {
        throw new NotFoundException('Active order item not found');
      }

      const requiresApproval = order.status === 'BILLED' || targetItem.sentQty > 0;
      let approval: Approval | null = null;
      if (requiresApproval) {
        if (!dto.approvalId) {
          throw new ForbiddenException(
            targetItem.sentQty > 0
              ? 'Voiding an item already sent to kitchen requires manager approval'
              : 'Voiding an item on a billed order requires manager approval',
          );
        }
        approval = await this.approvalsService.consumeApproval(tx, {
          tenantId: user.tenantId,
          outletId: order.outletId,
          orderId: order.id,
          action: ApprovalAction.VOID_ITEM,
          approvalId: dto.approvalId,
        });
      } else if (dto.approvalId) {
        approval = await this.approvalsService.consumeApproval(tx, {
          tenantId: user.tenantId,
          outletId: order.outletId,
          orderId: order.id,
          action: ApprovalAction.VOID_ITEM,
          approvalId: dto.approvalId,
        });
      }

      const outlet = await this.assertOutletAccess(tx, user, order.outletId);
      const outletSettings = this.parseOutletSettings(outlet.settings, outlet.businessType);

      const sentKotIds: string[] = [];
      if (targetItem.sentQty > 0) {
        const menuItem = await tx.menuItem.findFirstOrThrow({
          where: { id: targetItem.menuItemId, tenantId: user.tenantId },
          select: { categoryId: true },
        });
        const cancelKot = await this.kitchenService.createCancelKotInTx(tx, user, {
          outletId: order.outletId,
          orderId: order.id,
          businessDate: order.businessDate,
          orderItem: {
            id: targetItem.id,
            menuItemId: targetItem.menuItemId,
            categoryId: menuItem.categoryId,
            itemName: targetItem.itemName,
            variantName: targetItem.variantName,
            addons: targetItem.addons,
            notes: targetItem.notes,
          },
          cancelledQty: targetItem.sentQty,
        });
        sentKotIds.push(cancelKot.id);
      }

      await tx.orderItem.update({
        where: { id: targetItem.id },
        data: {
          status: 'VOIDED',
          ...(targetItem.sentQty > 0 ? { kitchenStatus: 'CANCELLED' } : {}),
          voidReason: dto.reason.trim(),
          voidedBy: user.userId,
          approvalId: approval?.id ?? null,
        },
      });

      const updated = await this.recalculateAndBumpVersion(
        tx,
        order.id,
        outletSettings.roundOff,
      );

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'ORDER_ITEM_VOIDED',
        entityType: 'order_item',
        entityId: targetItem.id,
        metadata: {
          outletId: order.outletId,
          orderId: order.id,
          requestedBy: user.userId,
          approvedBy: approval?.approvedBy ?? null,
          approvalId: approval?.id ?? null,
          reason: dto.reason.trim(),
          cancelKotId: sentKotIds[0] ?? null,
        },
        ip,
        tx,
      });

      return { order: updated, sentKotIds, outletId: order.outletId };
    });

    if (result.sentKotIds.length > 0) {
      await this.kitchenService.notifyKotsCreated(
        user.tenantId,
        result.outletId,
        result.order.id,
        result.sentKotIds,
      );
    }

    await this.emitOrderUpdated(result.order);
    return result.order;
  }

  async updateServiceCharge(
    user: AuthenticatedUser,
    orderId: string,
    dto: UpdateServiceChargeDto,
  ): Promise<PosOrderWithDetails> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const order = await this.loadOrderOrThrow(tx, user, orderId);
      this.assertVersion(order, dto.version);

      if (order.status === 'PAID' || order.status === 'CANCELLED') {
        throw new BadRequestException(
          `Cannot update service charge in status ${order.status}`,
        );
      }

      const outlet = await this.assertOutletAccess(tx, user, order.outletId);
      const outletSettings = this.parseOutletSettings(outlet.settings, outlet.businessType);
      const existingSc =
        order.serviceCharge &&
        typeof order.serviceCharge === 'object' &&
        !Array.isArray(order.serviceCharge)
          ? (order.serviceCharge as Record<string, unknown>)
          : {};

      const nextServiceCharge = {
        rateBp:
          typeof existingSc.rateBp === 'number'
            ? existingSc.rateBp
            : outletSettings.serviceCharge.rateBp,
        taxRateBp:
          typeof existingSc.taxRateBp === 'number'
            ? existingSc.taxRateBp
            : outletSettings.serviceCharge.taxRateBp,
        enabled: dto.enabled,
      };

      await tx.posOrder.update({
        where: { id: order.id },
        data: {
          serviceCharge: nextServiceCharge as unknown as Prisma.InputJsonValue,
        },
      });

      return this.recalculateAndBumpVersion(tx, order.id, outletSettings.roundOff);
    });
  }

  async bill(
    user: AuthenticatedUser,
    orderId: string,
    dto: OrderVersionDto,
    ip: string,
  ): Promise<Invoice> {
    return this.prisma.withTenant(
      user.tenantId,
      async (tx) => {
        const order = await this.loadOrderOrThrow(tx, user, orderId);
        if (order.invoice) {
          return order.invoice;
        }

        this.assertVersion(order, dto.version);
        if (order.status !== 'OPEN' && order.status !== 'HELD') {
          throw new BadRequestException(`Cannot bill order in status ${order.status}`);
        }

        const outlet = await this.assertOutletAccess(tx, user, order.outletId);
        return this.issueInvoiceInTx(tx, user, order, outlet, ip);
      },
      { maxWait: 30000, timeout: 30000 },
    );
  }

  async addPayment(
    user: AuthenticatedUser,
    orderId: string,
    dto: CreatePaymentDto,
    ip: string,
  ): Promise<PosOrderWithDetails> {
    const updated = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const existingPayment = await tx.payment.findUnique({
        where: {
          tenantId_clientId: { tenantId: user.tenantId, clientId: dto.clientId },
        },
        select: { orderId: true },
      });
      if (existingPayment) {
        return this.loadOrderOrThrow(tx, user, existingPayment.orderId);
      }

      const order = await this.loadOrderOrThrow(tx, user, orderId);
      if (order.status !== 'BILLED') {
        throw new BadRequestException(
          `Order must be BILLED before collecting payment (current status: ${order.status})`,
        );
      }

      await this.applyPaymentsInTx(tx, user, order, [dto], ip);
      return this.loadOrderOrThrow(tx, user, order.id);
    });
    await this.emitOrderUpdated(updated);
    return updated;
  }

  async settle(
    user: AuthenticatedUser,
    orderId: string,
    dto: SettleOrderDto,
    ip: string,
  ): Promise<PosOrderWithDetails> {
    const result = await this.prisma.withTenant(
      user.tenantId,
      async (tx) => {
        const order = await this.loadOrderOrThrow(tx, user, orderId);
        const existingClientIds = new Set(order.payments.map((p) => p.clientId));
        if (dto.payments.every((p) => existingClientIds.has(p.clientId))) {
          return { order, sentKotIds: [] as string[], outletId: order.outletId };
        }

        if (!order.invoice) {
          this.assertVersion(order, dto.version);
          if (order.status !== 'OPEN' && order.status !== 'HELD') {
            throw new BadRequestException(`Cannot settle order in status ${order.status}`);
          }
          const outlet = await this.assertOutletAccess(tx, user, order.outletId);
          await this.issueInvoiceInTx(tx, user, order, outlet, ip);
        } else {
          this.assertVersion(order, dto.version);
          if (order.status !== 'BILLED') {
            throw new BadRequestException(`Cannot settle order in status ${order.status}`);
          }
        }

        let sentKotIds: string[] = [];
        if (order.orderType === 'TAKEAWAY' || order.orderType === 'DELIVERY') {
          const kots = await this.kitchenService.sendUnsentItemsInTx(tx, user, order.id);
          sentKotIds = kots.map((k) => k.id);
        }

        const refreshed = await this.loadOrderOrThrow(tx, user, order.id);
        const newPayments = dto.payments.filter((p) => !existingClientIds.has(p.clientId));
        await this.applyPaymentsInTx(tx, user, refreshed, newPayments, ip);
        const finalOrder = await this.loadOrderOrThrow(tx, user, order.id);
        return { order: finalOrder, sentKotIds, outletId: order.outletId };
      },
      { maxWait: 30000, timeout: 30000 },
    );

    if (result.sentKotIds.length > 0) {
      await this.kitchenService.notifyKotsCreated(
        user.tenantId,
        result.outletId,
        result.order.id,
        result.sentKotIds,
      );
    }

    await this.emitOrderUpdated(result.order);
    return result.order;
  }

  private async issueInvoiceInTx(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    order: PosOrderWithDetails,
    outlet: {
      id: string;
      code: string;
      name: string;
      address: string | null;
      gstin: string | null;
      settings: Prisma.JsonValue;
    },
    ip: string,
  ): Promise<Invoice> {
    const activeItems = order.items.filter((i) => i.status === 'ACTIVE');
    if (activeItems.length === 0) {
      throw new BadRequestException('Cannot issue invoice for an empty order');
    }

    const outletSettings = this.parseOutletSettings(outlet.settings);
    const bill = this.computeBillForOrder(order, outletSettings.roundOff);
    const totalsJson = {
      ...bill.totals,
      taxSummary: bill.taxSummary,
      documentType: bill.documentType,
    } as unknown as Prisma.InputJsonValue;

    const financialYear = computeFinancialYear(new Date());
    const prefix = this.invoicesService.resolveInvoicePrefix(outlet.settings, outlet.code);

    let invoiceSeries = prefix;
    let deviceCode: string | undefined;
    let resolvedDeviceId: string | undefined;
    if (user.deviceId) {
      const posDevice = await tx.posDevice.findFirst({
        where: {
          id: user.deviceId,
          tenantId: user.tenantId,
          outletId: outlet.id,
        },
        select: {
          id: true,
          deviceCode: true,
          invoiceSeries: true,
          lastInvoiceNoByFy: true,
          revokedAt: true,
        },
      });
      if (!posDevice || posDevice.revokedAt) {
        throw new ForbiddenException('POS device has been revoked');
      }
      deviceCode = posDevice.deviceCode;
      invoiceSeries = `${prefix}${posDevice.deviceCode}`;
      resolvedDeviceId = posDevice.id;
    }

    const sequenceNo = await this.invoicesService.allocateSequenceNumber(tx, {
      tenantId: user.tenantId,
      outletId: outlet.id,
      series: invoiceSeries,
      financialYear,
    });
    const invoiceNumber = this.invoicesService.formatInvoiceNumber(
      prefix,
      financialYear,
      sequenceNo,
      deviceCode,
    );

    if (resolvedDeviceId) {
      const existingDevice = await tx.posDevice.findUniqueOrThrow({
        where: { id: resolvedDeviceId },
        select: { lastInvoiceNoByFy: true },
      });
      const currentMap =
        existingDevice.lastInvoiceNoByFy &&
        typeof existingDevice.lastInvoiceNoByFy === 'object' &&
        !Array.isArray(existingDevice.lastInvoiceNoByFy)
          ? (existingDevice.lastInvoiceNoByFy as Record<string, number>)
          : {};
      await tx.posDevice.update({
        where: { id: resolvedDeviceId },
        data: {
          lastInvoiceNoByFy: {
            ...currentMap,
            [financialYear]: sequenceNo,
          },
        },
      });
    }

    const settingsObj =
      outlet.settings && typeof outlet.settings === 'object' && !Array.isArray(outlet.settings)
        ? (outlet.settings as Record<string, unknown>)
        : {};
    const sellerSnapshot = {
      legalName:
        typeof settingsObj.legalName === 'string' && settingsObj.legalName.trim().length > 0
          ? settingsObj.legalName.trim()
          : outlet.name,
      outletName: outlet.name,
      address: outlet.address,
      gstin: outlet.gstin,
      fssaiNumber:
        typeof settingsObj.fssaiNumber === 'string' && settingsObj.fssaiNumber.trim().length > 0
          ? settingsObj.fssaiNumber.trim()
          : null,
      gstScheme: order.gstScheme,
    };

    const documentType =
      bill.documentType === 'BILL_OF_SUPPLY'
        ? InvoiceDocumentType.BILL_OF_SUPPLY
        : InvoiceDocumentType.TAX_INVOICE;

    const invoice = await tx.invoice.create({
      data: {
        tenantId: user.tenantId,
        outletId: outlet.id,
        orderId: order.id,
        businessDate: order.businessDate,
        documentType,
        series: invoiceSeries,
        financialYear,
        sequenceNo,
        invoiceNumber,
        deviceId: resolvedDeviceId ?? null,
        totals: totalsJson,
        sellerSnapshot: sellerSnapshot as unknown as Prisma.InputJsonValue,
      },
    });

    await tx.posOrder.update({
      where: { id: order.id },
      data: {
        status: 'BILLED',
        totals: totalsJson,
        version: { increment: 1 },
      },
    });

    await enqueueInventoryOutboxEvent(tx, {
      tenantId: user.tenantId,
      type: INVENTORY_OUTBOX_EVENT_TYPES.INVOICE_ISSUED,
      payload: { invoiceId: invoice.id },
    });

    await this.auditService.record({
      tenantId: user.tenantId,
      userId: user.userId,
      action: 'INVOICE_ISSUED',
      entityType: 'invoice',
      entityId: invoice.id,
      metadata: {
        outletId: outlet.id,
        orderId: order.id,
        invoiceNumber: invoice.invoiceNumber,
        documentType,
        grandTotalPaise: bill.totals.grandTotalPaise,
      },
      ip,
      tx,
    });

    await this.auditService.recordActivationEvent(
      user.tenantId,
      ActivationEventType.FIRST_BILL,
      { invoiceId: invoice.id, outletId: outlet.id },
      tx,
    );

    return invoice;
  }

  private async applyPaymentsInTx(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    order: PosOrderWithDetails,
    payments: CreatePaymentDto[],
    ip: string,
  ): Promise<void> {
    const daySession = await tx.daySession.findUnique({
      where: {
        outletId_businessDate: {
          outletId: order.outletId,
          businessDate: order.businessDate,
        },
      },
      select: { status: true },
    });
    if (daySession && daySession.status === 'CLOSED') {
      throw new ConflictException(
        `Business day ${order.businessDate} is closed; payments are not allowed`,
      );
    }

    const grandTotalPaise = this.extractGrandTotalPaise(order.totals);
    let totalPaid = order.payments
      .filter((p) => p.status === 'COMPLETED')
      .reduce((sum, p) => sum + p.amountPaise, 0);

    for (const p of payments) {
      if (totalPaid + p.amountPaise > grandTotalPaise) {
        throw new BadRequestException(
          `Payment of ${p.amountPaise} paise exceeds remaining balance of ${grandTotalPaise - totalPaid} paise`,
        );
      }

      let tenderedPaise: number | null = null;
      let changePaise: number | null = null;
      if (p.method === PaymentMethod.CASH) {
        const tendered = p.tenderedPaise ?? p.amountPaise;
        if (tendered < p.amountPaise) {
          throw new BadRequestException('tenderedPaise cannot be less than amountPaise');
        }
        tenderedPaise = tendered;
        changePaise = tendered - p.amountPaise;
      }

      const createdPayment = await tx.payment.create({
        data: {
          tenantId: user.tenantId,
          outletId: order.outletId,
          orderId: order.id,
          businessDate: order.businessDate,
          clientId: p.clientId,
          method: p.method,
          amountPaise: p.amountPaise,
          tenderedPaise,
          changePaise,
          reference: p.reference?.trim() || null,
          receivedBy: user.userId,
          status: 'COMPLETED',
        },
      });

      totalPaid += p.amountPaise;

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'PAYMENT_RECORDED',
        entityType: 'payment',
        entityId: createdPayment.id,
        metadata: {
          outletId: order.outletId,
          orderId: order.id,
          method: p.method,
          amountPaise: p.amountPaise,
          changePaise,
        },
        ip,
        tx,
      });
    }

    if (totalPaid === grandTotalPaise) {
      await tx.posOrder.update({
        where: { id: order.id },
        data: {
          status: 'PAID',
          closedAt: new Date(),
          version: { increment: 1 },
        },
      });
    }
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

  async findAll(
    user: AuthenticatedUser,
    query: ListOrdersQueryDto,
  ): Promise<PosOrderWithDetails[]> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, query.outletId);
      return tx.posOrder.findMany({
        where: {
          tenantId: user.tenantId,
          outletId: query.outletId,
          ...(query.status ? { status: query.status } : {}),
        },
        include: ORDER_INCLUDE,
        orderBy: { createdAt: 'desc' },
      }).then((rows) =>
        user.role === 'OWNER'
          ? rows
          : rows.map((row) => ({
              ...row,
              customerName: maskDinerName(row.customerName),
              customerPhone: maskDinerPhone(row.customerPhone),
            })),
      );
    });
  }

  async findOne(user: AuthenticatedUser, orderId: string): Promise<PosOrderWithDetails> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const order = await this.loadOrderOrThrow(tx, user, orderId);
      if (user.role === 'OWNER') {
        return order;
      }
      return {
        ...order,
        customerName: maskDinerName(order.customerName),
        customerPhone: maskDinerPhone(order.customerPhone),
      };
    });
  }

  private async loadOrderOrThrow(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    orderId: string,
  ): Promise<PosOrderWithDetails> {
    const order = await tx.posOrder.findFirst({
      where: { id: orderId, tenantId: user.tenantId },
      include: ORDER_INCLUDE,
    });
    if (!order) {
      throw new NotFoundException('Order not found');
    }
    await this.assertOutletAccess(tx, user, order.outletId);
    return order;
  }

  private assertVersion(order: PosOrderWithDetails, expectedVersion: number): void {
    if (order.version !== expectedVersion) {
      throw new ConflictException({
        message: 'Order has been modified concurrently',
        currentOrder: order,
      });
    }
  }

  private assertModifiable(order: PosOrderWithDetails): void {
    if (!MODIFIABLE_ORDER_STATUSES.includes(order.status)) {
      throw new BadRequestException(`Order cannot be modified in status ${order.status}`);
    }
  }

  private validateOrderTypeAndChannel(params: {
    outlet: { businessType: BusinessType; modules: Prisma.JsonValue };
    orderType: OrderType;
    channelCode: string;
    tableId?: string;
    aggregator?: string;
    aggregatorOrderRef?: string;
  }): void {
    const modules = this.extractModules(params.outlet.modules);

    if (params.tableId !== undefined) {
      this.assertTablesAllowed(params.outlet);
    }

    if (params.orderType === OrderType.DINE_IN) {
      if (params.outlet.businessType === 'CLOUD_KITCHEN' || modules.dineIn !== true) {
        throw new BadRequestException('DINE_IN orders are not enabled for this outlet');
      }
      if (!params.tableId) {
        throw new BadRequestException('DINE_IN orders require a tableId');
      }
    }

    if (params.channelCode.toUpperCase() === 'ONLINE') {
      if (!params.aggregator || !params.aggregatorOrderRef?.trim()) {
        throw new BadRequestException(
          'ONLINE channel orders require aggregator and aggregatorOrderRef',
        );
      }
    }
  }

  private assertTablesAllowed(outlet: {
    businessType: BusinessType;
    modules: Prisma.JsonValue;
  }): void {
    const modules = this.extractModules(outlet.modules);
    if (outlet.businessType === 'CLOUD_KITCHEN' || modules.tables !== true) {
      throw new BadRequestException('Tables are not allowed for this outlet');
    }
  }

  private async assertTableAvailable(
    tx: Prisma.TransactionClient,
    tenantId: string,
    outletId: string,
    tableId: string,
    excludeOrderId?: string,
  ): Promise<void> {
    const table = await tx.diningTable.findFirst({
      where: {
        id: tableId,
        tenantId,
        outletId,
        archivedAt: null,
        area: { archivedAt: null },
      },
      select: { id: true },
    });
    if (!table) {
      throw new BadRequestException('Dining table not found in this outlet');
    }

    const openOrder = await tx.posOrder.findFirst({
      where: {
        tenantId,
        outletId,
        tableId,
        status: { in: OPEN_ORDER_STATUSES },
        ...(excludeOrderId ? { id: { not: excludeOrderId } } : {}),
      },
      select: { id: true, orderNumber: true },
    });
    if (openOrder) {
      throw new ConflictException('Dining table already has an open order');
    }
  }

  private async prepareOrderItems(
    tx: Prisma.TransactionClient,
    tenantId: string,
    outletId: string,
    channelId: string,
    items: OrderItemInputDto[],
  ): Promise<
    Array<{
      clientId: string;
      menuItemId: string;
      variantId: string;
      itemName: string;
      variantName: string;
      unitPricePaise: number;
      addons: AddonSnapshot[];
      qty: number;
      taxRateBp: number;
      hsnCode: string | null;
      notes: string | null;
    }>
  > {
    if (items.length === 0) {
      return [];
    }

    const variantIds = Array.from(new Set(items.map((i) => i.variantId)));
    const variants = await tx.variant.findMany({
      where: { id: { in: variantIds }, tenantId },
      include: {
        channelPrices: {
          where: { channelId },
          select: { pricePaise: true },
        },
        item: {
          include: {
            category: { select: { id: true, archivedAt: true } },
            taxRule: { select: { rateBp: true } },
            itemAddonGroups: {
              where: { group: { archivedAt: null } },
              include: {
                group: {
                  include: {
                    addons: {
                      where: { archivedAt: null },
                      select: { id: true, name: true, pricePaise: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    const variantMap = new Map(variants.map((v) => [v.id, v]));
    const itemIds = Array.from(new Set(variants.map((v) => v.itemId)));
    const availabilities = await tx.itemOutletAvailability.findMany({
      where: { tenantId, outletId, itemId: { in: itemIds } },
      select: { itemId: true, isAvailable: true },
    });
    const availabilityMap = new Map(availabilities.map((a) => [a.itemId, a.isAvailable]));

    return items.map((input) => {
      const variant = variantMap.get(input.variantId);
      if (
        !variant ||
        variant.archivedAt !== null ||
        variant.item.archivedAt !== null ||
        variant.item.category.archivedAt !== null
      ) {
        throw new BadRequestException(`Menu variant "${input.variantId}" is not available`);
      }

      if (availabilityMap.get(variant.itemId) === false) {
        throw new BadRequestException(
          `Menu item "${variant.item.name}" is unavailable at this outlet`,
        );
      }

      const attachedGroups = variant.item.itemAddonGroups.map((iag) => iag.group);
      const addonLookup = new Map<
        string,
        { id: string; name: string; pricePaise: number; groupId: string }
      >();
      for (const group of attachedGroups) {
        for (const addon of group.addons) {
          addonLookup.set(addon.id, {
            id: addon.id,
            name: addon.name,
            pricePaise: addon.pricePaise,
            groupId: group.id,
          });
        }
      }

      const requestedAddonIds = Array.from(new Set(input.addonIds ?? []));
      const groupCounts = new Map<string, number>();
      const addonSnapshots: AddonSnapshot[] = [];

      for (const addonId of requestedAddonIds) {
        const found = addonLookup.get(addonId);
        if (!found) {
          throw new BadRequestException(
            `Add-on "${addonId}" is not attached to item "${variant.item.name}"`,
          );
        }
        groupCounts.set(found.groupId, (groupCounts.get(found.groupId) ?? 0) + 1);
        addonSnapshots.push({
          id: found.id,
          name: found.name,
          pricePaise: found.pricePaise,
        });
      }

      for (const group of attachedGroups) {
        const count = groupCounts.get(group.id) ?? 0;
        if (count < group.minSelect || count > group.maxSelect) {
          throw new BadRequestException(
            `Add-on group "${group.name}" requires between ${group.minSelect} and ${group.maxSelect} selection(s)`,
          );
        }
      }

      const unitPricePaise = variant.channelPrices[0]?.pricePaise ?? variant.pricePaise;

      return {
        clientId: input.clientId,
        menuItemId: variant.item.id,
        variantId: variant.id,
        itemName: variant.item.name,
        variantName: variant.name,
        unitPricePaise,
        addons: addonSnapshots,
        qty: input.qty,
        taxRateBp: variant.item.taxRule.rateBp,
        hsnCode: null,
        notes: input.notes?.trim() || null,
      };
    });
  }

  private async allocateOrderNumber(
    tx: Prisma.TransactionClient,
    tenantId: string,
    outletId: string,
    businessDate: string,
  ): Promise<number> {
    const rows = await tx.$queryRaw<Array<{ allocated_no: number }>>`
      INSERT INTO order_sequence (id, tenant_id, outlet_id, business_date, next_no, created_at, updated_at)
      VALUES (gen_random_uuid(), ${tenantId}::uuid, ${outletId}::uuid, ${businessDate}, 2, NOW(), NOW())
      ON CONFLICT (outlet_id, business_date)
      DO UPDATE SET next_no = order_sequence.next_no + 1, updated_at = NOW()
      RETURNING (next_no - 1) AS allocated_no;
    `;
    return Number(rows[0].allocated_no);
  }

  private async recalculateAndBumpVersion(
    tx: Prisma.TransactionClient,
    orderId: string,
    roundOff: boolean,
  ): Promise<PosOrderWithDetails> {
    const reloaded = await tx.posOrder.findUniqueOrThrow({
      where: { id: orderId },
      include: ORDER_INCLUDE,
    });
    const totals = this.recalculateTotalsJson(reloaded, roundOff);
    return tx.posOrder.update({
      where: { id: reloaded.id },
      data: { totals, version: { increment: 1 } },
      include: ORDER_INCLUDE,
    });
  }

  private recalculateTotalsJson(
    order: PosOrderWithDetails,
    roundOff: boolean,
  ): Prisma.InputJsonValue {
    const bill = this.computeBillForOrder(order, roundOff);
    return {
      ...bill.totals,
      taxSummary: bill.taxSummary,
      documentType: bill.documentType,
    } as unknown as Prisma.InputJsonValue;
  }

  private computeBillForOrder(
    order: PosOrderWithDetails,
    roundOff: boolean,
  ): CalculateBillOutput {
    const activeItems = order.items.filter((item) => item.status === 'ACTIVE');
    const lines = activeItems.map((item) => {
      const addons = Array.isArray(item.addons)
        ? (item.addons as unknown as AddonSnapshot[])
        : [];
      return {
        lineId: item.id,
        unitPricePaise: item.unitPricePaise,
        addonPricesPaise: addons.map((a) => a.pricePaise),
        qty: item.qty,
        taxRateBp: item.taxRateBp,
        lineDiscount: this.extractDiscountInput(item.lineDiscount),
      };
    });

    const serviceCharge = this.extractServiceChargeInput(order.serviceCharge);
    const orderDiscount = this.extractDiscountInput(order.orderDiscount);
    const gstScheme = OUTLET_GST_SCHEMES.includes(order.gstScheme as OutletGstScheme)
      ? (order.gstScheme as GstScheme)
      : 'REGULAR';

    return calculateBill({
      lines,
      orderDiscount,
      pricesIncludeGst: order.pricesIncludeGst,
      gstScheme,
      serviceCharge,
      roundOff,
    });
  }

  private extractDiscountInput(raw: Prisma.JsonValue): BillDiscountInput | undefined {
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const obj = raw as Record<string, unknown>;
      if (
        (obj.type === 'PERCENT' || obj.type === 'AMOUNT') &&
        typeof obj.value === 'number' &&
        Number.isSafeInteger(obj.value) &&
        obj.value >= 0
      ) {
        return { type: obj.type, value: obj.value };
      }
    }
    return undefined;
  }

  private extractServiceChargeInput(
    raw: Prisma.JsonValue,
  ): BillServiceChargeInput | undefined {
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const obj = raw as Record<string, unknown>;
      if (
        obj.enabled === true &&
        typeof obj.rateBp === 'number' &&
        typeof obj.taxRateBp === 'number'
      ) {
        return { rateBp: obj.rateBp, taxRateBp: obj.taxRateBp };
      }
    }
    return undefined;
  }

  private parseOutletSettings(
    raw: Prisma.JsonValue,
    businessType: BusinessType = 'RESTAURANT',
  ): ParsedOutletSettings {
    const obj =
      raw && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : {};
    const rawSc =
      obj.serviceCharge && typeof obj.serviceCharge === 'object' && !Array.isArray(obj.serviceCharge)
        ? (obj.serviceCharge as Record<string, unknown>)
        : {};

    return {
      pricesIncludeGst:
        typeof obj.pricesIncludeGst === 'boolean'
          ? obj.pricesIncludeGst
          : DEFAULT_OUTLET_SETTINGS.pricesIncludeGst,
      gstScheme:
        typeof obj.gstScheme === 'string' &&
        OUTLET_GST_SCHEMES.includes(obj.gstScheme as OutletGstScheme)
          ? (obj.gstScheme as OutletGstScheme)
          : DEFAULT_OUTLET_SETTINGS.gstScheme,
      roundOff:
        typeof obj.roundOff === 'boolean'
          ? obj.roundOff
          : DEFAULT_OUTLET_SETTINGS.roundOff,
      businessDayStartHour:
        typeof obj.businessDayStartHour === 'number' &&
        Number.isSafeInteger(obj.businessDayStartHour) &&
        obj.businessDayStartHour >= 0 &&
        obj.businessDayStartHour <= 23
          ? obj.businessDayStartHour
          : DEFAULT_OUTLET_SETTINGS.businessDayStartHour,
      maxDiscountBpWithoutApproval:
        typeof obj.maxDiscountBpWithoutApproval === 'number' &&
        Number.isSafeInteger(obj.maxDiscountBpWithoutApproval) &&
        obj.maxDiscountBpWithoutApproval >= 0 &&
        obj.maxDiscountBpWithoutApproval <= 10000
          ? obj.maxDiscountBpWithoutApproval
          : DEFAULT_OUTLET_SETTINGS.maxDiscountBpWithoutApproval,
      serviceCharge: {
        enabled:
          typeof rawSc.enabled === 'boolean'
            ? rawSc.enabled
            : DEFAULT_OUTLET_SETTINGS.serviceCharge.enabled,
        rateBp:
          typeof rawSc.rateBp === 'number' && Number.isSafeInteger(rawSc.rateBp)
            ? rawSc.rateBp
            : DEFAULT_OUTLET_SETTINGS.serviceCharge.rateBp,
        taxRateBp:
          typeof rawSc.taxRateBp === 'number' && Number.isSafeInteger(rawSc.taxRateBp)
            ? rawSc.taxRateBp
            : DEFAULT_OUTLET_SETTINGS.serviceCharge.taxRateBp,
      },
      kotMode:
        typeof obj.kotMode === 'string' &&
        OUTLET_KOT_MODES.includes(obj.kotMode as OutletKotMode)
          ? (obj.kotMode as OutletKotMode)
          : defaultKotModeForBusinessType(businessType),
      autoSendOnlineOrders:
        typeof obj.autoSendOnlineOrders === 'boolean'
          ? obj.autoSendOnlineOrders
          : DEFAULT_OUTLET_SETTINGS.autoSendOnlineOrders,
      requireDayOpen:
        typeof obj.requireDayOpen === 'boolean'
          ? obj.requireDayOpen
          : DEFAULT_OUTLET_SETTINGS.requireDayOpen,
    };
  }

  private extractModules(raw: Prisma.JsonValue): Record<string, unknown> {
    return raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  }

  private async assertOutletAccess(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    outletId: string,
  ): Promise<{
    id: string;
    code: string;
    name: string;
    address: string | null;
    gstin: string | null;
    businessType: BusinessType;
    modules: Prisma.JsonValue;
    settings: Prisma.JsonValue;
  }> {
    const outlet = await tx.outlet.findFirst({
      where: { id: outletId, tenantId: user.tenantId, archivedAt: null },
      select: {
        id: true,
        code: true,
        name: true,
        address: true,
        gstin: true,
        businessType: true,
        modules: true,
        settings: true,
      },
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
