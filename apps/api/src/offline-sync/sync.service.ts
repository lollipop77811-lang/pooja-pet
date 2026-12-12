import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  InvoiceDocumentType,
  OrderItemStatus,
  OrderStatus,
  OrderType,
  PaymentMethod,
  Prisma,
  SyncReviewStatus,
} from '@prisma/client';
import {
  type BillDiscountInput,
  type BillServiceChargeInput,
  calculateBill,
  type CalculateBillLineInput,
  type GstScheme,
} from '@restaurant-saas/pricing';
import type { PosMenuResponse } from '@restaurant-saas/shared-types';
import { randomUUID } from 'crypto';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import {
  enqueueInventoryOutboxEvent,
  INVENTORY_OUTBOX_EVENT_TYPES,
} from '../inventory/stock-outbox.helper.js';
import {
  computeFinancialYear,
  InvoicesService,
  toShortFinancialYear,
} from '../invoices/invoices.service.js';
import { KitchenService } from '../kitchen/kitchen.service.js';
import { computeBusinessDate } from '../orders/orders.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ListSyncReviewsQueryDto,
  ResolveSyncReviewDto,
  SyncBatchDto,
  SyncCommandDto,
} from './dto/offline-sync.dto.js';

const MAX_OFFLINE_AGE_MS = 48 * 60 * 60 * 1000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

export interface SyncCommandResult {
  clientId: string;
  type: string;
  status: 'APPLIED' | 'ALREADY_APPLIED' | 'REJECTED' | 'FLAGGED';
  reason?: string;
  orderId?: string;
  invoiceId?: string;
  invoiceNumber?: string;
  reviewId?: string;
  deviceTotals?: unknown;
  serverTotals?: unknown;
}

@Injectable()
export class SyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly invoicesService: InvoicesService,
    private readonly kitchenService: KitchenService,
  ) {}

  async processBatch(
    user: AuthenticatedUser,
    dto: SyncBatchDto,
    ip: string,
  ): Promise<{ deviceId: string; receivedAt: string; results: SyncCommandResult[] }> {
    const receivedAt = new Date();

    if (user.deviceId && user.deviceId !== dto.deviceId) {
      throw new ForbiddenException('Token deviceId does not match batch deviceId');
    }

    const device = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const found = await tx.posDevice.findFirst({
        where: { id: dto.deviceId, tenantId: user.tenantId },
      });
      if (!found) {
        throw new NotFoundException('POS device not found');
      }
      if (found.revokedAt) {
        throw new ForbiddenException('POS device has been revoked');
      }
      await tx.posDevice.update({
        where: { id: found.id },
        data: { lastSyncedAt: receivedAt },
      });
      return found;
    });

    const results: SyncCommandResult[] = [];
    for (const command of dto.commands) {
      const result = await this.processSingleCommand(
        user,
        device.id,
        device.outletId,
        device.deviceCode,
        device.invoiceSeries,
        command,
        receivedAt,
        ip,
      );
      results.push(result);
    }

    return {
      deviceId: device.id,
      receivedAt: receivedAt.toISOString(),
      results,
    };
  }

  private async processSingleCommand(
    user: AuthenticatedUser,
    deviceId: string,
    outletId: string,
    deviceCode: string,
    invoiceSeries: string,
    command: SyncCommandDto,
    receivedAt: Date,
    ip: string,
  ): Promise<SyncCommandResult> {
    const commandDate = new Date(command.createdAt);
    if (Number.isNaN(commandDate.getTime())) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: 'Invalid createdAt timestamp',
      };
    }

    const diffMs = receivedAt.getTime() - commandDate.getTime();
    if (commandDate.getTime() > receivedAt.getTime() + MAX_FUTURE_SKEW_MS) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: 'Command timestamp is in the future',
      };
    }
    if (diffMs > MAX_OFFLINE_AGE_MS) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: 'Command timestamp is older than 48 hours',
      };
    }

    try {
      if (command.type === 'SEND_KOT') {
        return await this.handleSendKot(user, command, ip);
      }
      return await this.prisma.withTenant(user.tenantId, async (tx) => {
        switch (command.type) {
          case 'CREATE_ORDER':
            return this.handleCreateOrder(
              tx,
              user,
              deviceId,
              outletId,
              command,
              commandDate,
              receivedAt,
            );
          case 'ADD_ITEMS':
            return this.handleAddItems(tx, user, outletId, command, commandDate);
          case 'UPDATE_ITEM':
            return this.handleUpdateItem(tx, user, command);
          case 'VOID_UNSENT_ITEM':
            return this.handleVoidUnsentItem(tx, user, command);
          case 'APPLY_DISCOUNT':
            return this.handleApplyDiscount(tx, user, outletId, command);
          case 'ADD_PAYMENT':
            return this.handleAddPayment(tx, user, outletId, command, commandDate);
          case 'ISSUE_INVOICE':
            return this.handleIssueInvoice(
              tx,
              user,
              deviceId,
              outletId,
              deviceCode,
              invoiceSeries,
              command,
              commandDate,
              receivedAt,
              ip,
            );
          case 'CLOSE_ORDER':
            return this.handleCloseOrder(tx, user, command, commandDate);
          default:
            return {
              clientId: command.clientId,
              type: command.type,
              status: 'REJECTED',
              reason: `Unsupported command type: ${String(command.type)}`,
            };
        }
      });
    } catch (error) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: error instanceof Error ? error.message : 'Command failed',
      };
    }
  }

  private async handleCreateOrder(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    deviceId: string,
    outletId: string,
    command: SyncCommandDto,
    commandDate: Date,
    receivedAt: Date,
  ): Promise<SyncCommandResult> {
    const existing = await tx.posOrder.findFirst({
      where: { tenantId: user.tenantId, clientId: command.clientId },
      select: { id: true },
    });
    if (existing) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'ALREADY_APPLIED',
        orderId: existing.id,
      };
    }

    const p = command.payload;
    const outlet = await tx.outlet.findFirstOrThrow({
      where: { id: outletId, tenantId: user.tenantId, archivedAt: null },
      select: { id: true, settings: true },
    });
    const settingsObj =
      outlet.settings && typeof outlet.settings === 'object' && !Array.isArray(outlet.settings)
        ? (outlet.settings as Record<string, unknown>)
        : {};
    const startHour =
      typeof settingsObj.businessDayStartHour === 'number'
        ? settingsObj.businessDayStartHour
        : 5;
    const businessDate = computeBusinessDate(commandDate, startHour);
    const channelCode =
      typeof p.channelCode === 'string' && p.channelCode.trim().length > 0
        ? p.channelCode.trim().toUpperCase()
        : 'TAKEAWAY';
    const orderType =
      typeof p.orderType === 'string' &&
      (p.orderType === 'DINE_IN' || p.orderType === 'TAKEAWAY' || p.orderType === 'DELIVERY')
        ? (p.orderType as OrderType)
        : OrderType.TAKEAWAY;
    const tableId = typeof p.tableId === 'string' && p.tableId.length > 0 ? p.tableId : null;

    const channel = await tx.salesChannel.findFirst({
      where: {
        tenantId: user.tenantId,
        archivedAt: null,
        code: { equals: channelCode, mode: 'insensitive' },
      },
      select: { id: true },
    });
    if (!channel) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: `Sales channel ${channelCode} not found`,
      };
    }

    let duplicateTableOrders: string[] = [];
    if (tableId) {
      const openForTable = await tx.posOrder.findMany({
        where: {
          tenantId: user.tenantId,
          outletId,
          tableId,
          status: { in: [OrderStatus.OPEN, OrderStatus.HELD, OrderStatus.BILLED] },
        },
        select: { id: true },
      });
      duplicateTableOrders = openForTable.map((o) => o.id);
    }

    await tx.$executeRaw`
      INSERT INTO order_sequence (id, tenant_id, outlet_id, business_date, next_no, created_at, updated_at)
      VALUES (gen_random_uuid(), ${user.tenantId}::uuid, ${outletId}::uuid, ${businessDate}, 1, NOW(), NOW())
      ON CONFLICT (outlet_id, business_date) DO NOTHING;
    `;
    const seqRows = await tx.$queryRaw<Array<{ id: string; next_no: number }>>`
      SELECT id, next_no FROM order_sequence
      WHERE outlet_id = ${outletId}::uuid AND business_date = ${businessDate}
      FOR UPDATE;
    `;
    const orderNumber = seqRows[0]!.next_no;
    await tx.orderSequence.update({
      where: { id: seqRows[0]!.id },
      data: { nextNo: orderNumber + 1 },
    });

    const createdOrder = await tx.posOrder.create({
      data: {
        tenantId: user.tenantId,
        outletId,
        clientId: command.clientId,
        orderNumber,
        businessDate,
        orderType,
        channelId: channel.id,
        tableId,
        customerName: typeof p.customerName === 'string' ? p.customerName : null,
        customerPhone: typeof p.customerPhone === 'string' ? p.customerPhone : null,
        guests: typeof p.guests === 'number' ? p.guests : null,
        pricesIncludeGst: settingsObj.pricesIncludeGst === true,
        gstScheme:
          typeof settingsObj.gstScheme === 'string' ? settingsObj.gstScheme : 'REGULAR',
        notes: typeof p.notes === 'string' ? p.notes : null,
        deviceId,
        receivedAt,
        createdAt: commandDate,
        createdBy: user.userId,
      },
    });

    const rawItems = Array.isArray(p.items) ? (p.items as Array<Record<string, unknown>>) : [];
    if (rawItems.length > 0) {
      await this.insertItemsInTx(
        tx,
        user.tenantId,
        outletId,
        createdOrder.id,
        businessDate,
        channel.id,
        rawItems,
        commandDate,
      );
      await this.recomputeOrderTotals(tx, user.tenantId, createdOrder.id, outlet.settings);
    }

    if (duplicateTableOrders.length > 0) {
      const review = await tx.syncReview.create({
        data: {
          tenantId: user.tenantId,
          outletId,
          deviceId,
          orderId: createdOrder.id,
          clientId: command.clientId,
          reason: 'possible duplicate table',
          details: {
            tableId,
            existingOrderIds: duplicateTableOrders,
            newOrderId: createdOrder.id,
          },
        },
      });
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'FLAGGED',
        reason: 'possible duplicate table',
        orderId: createdOrder.id,
        reviewId: review.id,
      };
    }

    return {
      clientId: command.clientId,
      type: command.type,
      status: 'APPLIED',
      orderId: createdOrder.id,
    };
  }

  private async handleAddItems(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    outletId: string,
    command: SyncCommandDto,
    commandDate: Date,
  ): Promise<SyncCommandResult> {
    const p = command.payload;
    const order = await this.findOrderByPayload(tx, user.tenantId, p);
    if (!order) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: 'Order not found',
      };
    }

    const rawItems = Array.isArray(p.items) ? (p.items as Array<Record<string, unknown>>) : [];
    if (rawItems.length === 0) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: 'No items provided',
      };
    }

    const firstClientId =
      typeof rawItems[0]?.clientId === 'string' ? rawItems[0].clientId : command.clientId;
    const existingItem = await tx.orderItem.findFirst({
      where: { tenantId: user.tenantId, clientId: firstClientId },
      select: { id: true },
    });
    if (existingItem) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'ALREADY_APPLIED',
        orderId: order.id,
      };
    }

    await this.insertItemsInTx(
      tx,
      user.tenantId,
      outletId,
      order.id,
      order.businessDate,
      order.channelId,
      rawItems,
      commandDate,
    );
    const outlet = await tx.outlet.findUniqueOrThrow({
      where: { id: outletId },
      select: { settings: true },
    });
    await this.recomputeOrderTotals(tx, user.tenantId, order.id, outlet.settings);

    return {
      clientId: command.clientId,
      type: command.type,
      status: 'APPLIED',
      orderId: order.id,
    };
  }

  private async handleUpdateItem(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    command: SyncCommandDto,
  ): Promise<SyncCommandResult> {
    const p = command.payload;
    const itemClientId = typeof p.itemClientId === 'string' ? p.itemClientId : undefined;
    const itemId = typeof p.itemId === 'string' ? p.itemId : undefined;
    const item = await tx.orderItem.findFirst({
      where: {
        tenantId: user.tenantId,
        ...(itemId ? { id: itemId } : { clientId: itemClientId }),
      },
    });
    if (!item) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: 'Order item not found',
      };
    }
    if (item.sentQty > 0) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: 'Cannot edit sent item offline',
      };
    }
    const nextQty = typeof p.qty === 'number' && p.qty >= 1 ? p.qty : item.qty;
    await tx.orderItem.update({
      where: { id: item.id },
      data: {
        qty: nextQty,
        ...(typeof p.notes === 'string' ? { notes: p.notes } : {}),
      },
    });
    const outlet = await tx.outlet.findUniqueOrThrow({
      where: { id: item.outletId },
      select: { settings: true },
    });
    await this.recomputeOrderTotals(tx, user.tenantId, item.orderId, outlet.settings);
    return {
      clientId: command.clientId,
      type: command.type,
      status: 'APPLIED',
      orderId: item.orderId,
    };
  }

  private async handleVoidUnsentItem(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    command: SyncCommandDto,
  ): Promise<SyncCommandResult> {
    const p = command.payload;
    const itemClientId = typeof p.itemClientId === 'string' ? p.itemClientId : undefined;
    const itemId = typeof p.itemId === 'string' ? p.itemId : undefined;
    const item = await tx.orderItem.findFirst({
      where: {
        tenantId: user.tenantId,
        ...(itemId ? { id: itemId } : { clientId: itemClientId }),
      },
    });
    if (!item) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: 'Order item not found',
      };
    }
    if (item.status === OrderItemStatus.VOIDED) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'ALREADY_APPLIED',
        orderId: item.orderId,
      };
    }
    if (item.sentQty > 0) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: 'Item already sent to kitchen; manager approval required online',
      };
    }
    await tx.orderItem.update({
      where: { id: item.id },
      data: {
        status: OrderItemStatus.VOIDED,
        voidReason: typeof p.reason === 'string' ? p.reason : 'Offline unsent void',
        voidedBy: user.userId,
      },
    });
    const outlet = await tx.outlet.findUniqueOrThrow({
      where: { id: item.outletId },
      select: { settings: true },
    });
    await this.recomputeOrderTotals(tx, user.tenantId, item.orderId, outlet.settings);
    return {
      clientId: command.clientId,
      type: command.type,
      status: 'APPLIED',
      orderId: item.orderId,
    };
  }

  private async handleSendKot(
    user: AuthenticatedUser,
    command: SyncCommandDto,
    ip: string,
  ): Promise<SyncCommandResult> {
    const order = await this.prisma.withTenant(user.tenantId, (tx) =>
      this.findOrderByPayload(tx, user.tenantId, command.payload),
    );
    if (!order) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: 'Order not found',
      };
    }
    const unsent = await this.prisma.withTenant(user.tenantId, (tx) =>
      tx.orderItem.findMany({
        where: {
          tenantId: user.tenantId,
          orderId: order.id,
          status: OrderItemStatus.ACTIVE,
        },
      }),
    );
    const hasPending = unsent.some((i) => i.qty > i.sentQty);
    if (!hasPending) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'ALREADY_APPLIED',
        orderId: order.id,
      };
    }
    await this.kitchenService.sendKot(
      user,
      order.id,
      { clientId: command.clientId, version: order.version },
      ip,
    );
    return {
      clientId: command.clientId,
      type: command.type,
      status: 'APPLIED',
      orderId: order.id,
    };
  }

  private async handleApplyDiscount(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    outletId: string,
    command: SyncCommandDto,
  ): Promise<SyncCommandResult> {
    const p = command.payload;
    const order = await this.findOrderByPayload(tx, user.tenantId, p);
    if (!order) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: 'Order not found',
      };
    }
    const outlet = await tx.outlet.findUniqueOrThrow({
      where: { id: outletId },
      select: { settings: true },
    });
    const settingsObj =
      outlet.settings && typeof outlet.settings === 'object' && !Array.isArray(outlet.settings)
        ? (outlet.settings as Record<string, unknown>)
        : {};
    const maxDiscountBp =
      typeof settingsObj.maxDiscountBpWithoutApproval === 'number'
        ? settingsObj.maxDiscountBpWithoutApproval
        : 1000;

    const discountType = p.discountType === 'AMOUNT' ? 'AMOUNT' : 'PERCENT';
    const value = typeof p.value === 'number' ? p.value : 0;
    if (discountType === 'PERCENT' && value > maxDiscountBp) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: 'Discount exceeds offline limit (requires manager approval)',
        orderId: order.id,
      };
    }

    await tx.posOrder.update({
      where: { id: order.id },
      data: {
        orderDiscount: { type: discountType, value },
        version: { increment: 1 },
      },
    });
    await this.recomputeOrderTotals(tx, user.tenantId, order.id, outlet.settings);
    return {
      clientId: command.clientId,
      type: command.type,
      status: 'APPLIED',
      orderId: order.id,
    };
  }

  private async handleAddPayment(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    outletId: string,
    command: SyncCommandDto,
    commandDate: Date,
  ): Promise<SyncCommandResult> {
    const existing = await tx.payment.findFirst({
      where: { tenantId: user.tenantId, clientId: command.clientId },
      select: { id: true, orderId: true },
    });
    if (existing) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'ALREADY_APPLIED',
        orderId: existing.orderId,
      };
    }

    const p = command.payload;
    const order = await this.findOrderByPayload(tx, user.tenantId, p);
    if (!order) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: 'Order not found',
      };
    }

    const method =
      typeof p.method === 'string' &&
      ['CASH', 'UPI', 'CARD', 'OTHER'].includes(p.method)
        ? (p.method as PaymentMethod)
        : PaymentMethod.CASH;
    const amountPaise = typeof p.amountPaise === 'number' ? Math.round(p.amountPaise) : 0;
    if (amountPaise <= 0) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: 'Invalid payment amount',
      };
    }

    await tx.payment.create({
      data: {
        tenantId: user.tenantId,
        outletId,
        orderId: order.id,
        businessDate: order.businessDate,
        clientId: command.clientId,
        method,
        amountPaise,
        tenderedPaise: typeof p.tenderedPaise === 'number' ? p.tenderedPaise : null,
        changePaise: typeof p.changePaise === 'number' ? p.changePaise : null,
        reference: typeof p.reference === 'string' ? p.reference : null,
        receivedBy: user.userId,
        createdAt: commandDate,
      },
    });

    return {
      clientId: command.clientId,
      type: command.type,
      status: 'APPLIED',
      orderId: order.id,
    };
  }

  private async handleIssueInvoice(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    deviceId: string,
    outletId: string,
    deviceCode: string,
    invoiceSeries: string,
    command: SyncCommandDto,
    commandDate: Date,
    receivedAt: Date,
    ip: string,
  ): Promise<SyncCommandResult> {
    const p = command.payload;
    const order = await this.findOrderByPayload(tx, user.tenantId, p);
    if (!order) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: 'Order not found',
      };
    }

    const existingInvoice = await tx.invoice.findFirst({
      where: { tenantId: user.tenantId, orderId: order.id },
      select: { id: true, invoiceNumber: true },
    });
    if (existingInvoice) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'ALREADY_APPLIED',
        orderId: order.id,
        invoiceId: existingInvoice.id,
        invoiceNumber: existingInvoice.invoiceNumber,
      };
    }

    const rawInvNo =
      typeof p.invoiceNumber === 'string' ? p.invoiceNumber.trim().toUpperCase() : '';
    const financialYear = computeFinancialYear(commandDate);
    const shortFy = toShortFinancialYear(financialYear);
    const outlet = await tx.outlet.findUniqueOrThrow({
      where: { id: outletId },
    });
    const prefix = this.invoicesService.resolveInvoicePrefix(outlet.settings, outlet.code);
    const expectedSeries = `${prefix}${deviceCode}`;
    const expectedPattern = new RegExp(`^${expectedSeries}/${shortFy}/(\\d{5})$`);
    const match = rawInvNo.match(expectedPattern);
    if (!match || rawInvNo.length > 16) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: `Invoice number "${rawInvNo}" must match device series ${expectedSeries}/${shortFy}/NNNNN`,
      };
    }
    const seq = Number(match[1]);

    const deviceRow = await tx.posDevice.findUniqueOrThrow({
      where: { id: deviceId },
      select: { lastInvoiceNoByFy: true },
    });
    const lastByFy =
      deviceRow.lastInvoiceNoByFy &&
      typeof deviceRow.lastInvoiceNoByFy === 'object' &&
      !Array.isArray(deviceRow.lastInvoiceNoByFy)
        ? (deviceRow.lastInvoiceNoByFy as Record<string, number>)
        : {};
    const expectedSeq = (lastByFy[financialYear] ?? 0) + 1;

    if (seq < expectedSeq) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: `Out-of-order invoice sequence ${seq} (expected ${expectedSeq})`,
      };
    }
    if (seq > expectedSeq) {
      const gapReview = await tx.syncReview.create({
        data: {
          tenantId: user.tenantId,
          outletId,
          deviceId,
          orderId: order.id,
          clientId: command.clientId,
          reason: 'INVOICE_GAP',
          details: {
            invoiceNumber: rawInvNo,
            financialYear,
            expectedSeq,
            receivedSeq: seq,
          },
        },
      });
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: `Invoice sequence gap: expected ${expectedSeq}, got ${seq}`,
        reviewId: gapReview.id,
      };
    }

    // Recalculate totals using menu_snapshot for command.menuVersion (Rule 63)
    const snapshot = await tx.menuSnapshot.findFirst({
      where: {
        tenantId: user.tenantId,
        outletId,
        menuVersion: command.menuVersion,
      },
      orderBy: { createdAt: 'desc' },
    });

    const items = await tx.orderItem.findMany({
      where: { tenantId: user.tenantId, orderId: order.id, status: OrderItemStatus.ACTIVE },
    });

    const snapshotPayload = snapshot?.payload as unknown as PosMenuResponse | undefined;
    const snapItemMap = new Map(
      (snapshotPayload?.items ?? []).map((it) => [it.id, it]),
    );

    const lines: CalculateBillLineInput[] = items.map((item) => {
      const snapItem = snapItemMap.get(item.menuItemId);
      const snapVariant = snapItem?.variants.find((v) => v.id === item.variantId);
      const unitPricePaise = snapVariant?.pricePaise ?? item.unitPricePaise;
      const taxRateBp = snapItem?.taxRateBp ?? item.taxRateBp;
      const addons = Array.isArray(item.addons)
        ? (item.addons as Array<{ pricePaise: number }>)
        : [];
      const lineDiscount =
        item.lineDiscount && typeof item.lineDiscount === 'object'
          ? (item.lineDiscount as unknown as BillDiscountInput)
          : undefined;
      return {
        lineId: item.id,
        unitPricePaise,
        addonPricesPaise: addons.map((a) => Number(a.pricePaise || 0)),
        qty: item.qty,
        taxRateBp,
        ...(lineDiscount ? { lineDiscount } : {}),
      };
    });

    const settingsObj =
      outlet.settings && typeof outlet.settings === 'object' && !Array.isArray(outlet.settings)
        ? (outlet.settings as Record<string, unknown>)
        : {};
    const gstScheme = (order.gstScheme || 'REGULAR') as GstScheme;
    const serviceCharge =
      settingsObj.serviceCharge && typeof settingsObj.serviceCharge === 'object'
        ? (settingsObj.serviceCharge as BillServiceChargeInput)
        : undefined;
    const serverBill = calculateBill({
      lines,
      orderDiscount:
        order.orderDiscount && typeof order.orderDiscount === 'object'
          ? (order.orderDiscount as unknown as BillDiscountInput)
          : undefined,
      pricesIncludeGst:
        snapshotPayload?.settings?.pricesIncludeGst ?? order.pricesIncludeGst,
      gstScheme,
      serviceCharge,
      roundOff: settingsObj.roundOff !== false,
    });

    const deviceTotals =
      p.deviceTotals && typeof p.deviceTotals === 'object'
        ? (p.deviceTotals as {
            taxablePaise?: number;
            taxTotalPaise?: number;
            grandTotalPaise?: number;
          })
        : null;

    const serverTaxTotalPaise =
      serverBill.totals.cgstPaise + serverBill.totals.sgstPaise;
    const priceMismatch =
      deviceTotals !== null &&
      ((typeof deviceTotals.grandTotalPaise === 'number' &&
        deviceTotals.grandTotalPaise !== serverBill.totals.grandTotalPaise) ||
        (typeof deviceTotals.taxablePaise === 'number' &&
          deviceTotals.taxablePaise !== serverBill.totals.taxablePaise) ||
        (typeof deviceTotals.taxTotalPaise === 'number' &&
          deviceTotals.taxTotalPaise !== serverTaxTotalPaise));

    const storedTotals = priceMismatch
      ? {
          ...serverBill.totals,
          ...deviceTotals,
          taxSummary: serverBill.taxSummary,
          documentType: serverBill.documentType,
          serverTotals: serverBill.totals,
          deviceTotals,
        }
      : {
          ...serverBill.totals,
          taxSummary: serverBill.taxSummary,
          documentType: serverBill.documentType,
        };

    const documentType =
      serverBill.documentType === 'BILL_OF_SUPPLY'
        ? InvoiceDocumentType.BILL_OF_SUPPLY
        : InvoiceDocumentType.TAX_INVOICE;

    const invoice = await tx.invoice.create({
      data: {
        tenantId: user.tenantId,
        outletId,
        orderId: order.id,
        businessDate: order.businessDate,
        documentType,
        series: invoiceSeries,
        financialYear,
        sequenceNo: seq,
        invoiceNumber: rawInvNo,
        issuedAt: commandDate,
        receivedAt,
        deviceId,
        isFlagged: priceMismatch,
        totals: storedTotals as unknown as Prisma.InputJsonValue,
        sellerSnapshot: {
          legalName: outlet.name,
          outletName: outlet.name,
          address: outlet.address,
          gstin: outlet.gstin,
          gstScheme,
        },
      },
    });

    await tx.posDevice.update({
      where: { id: deviceId },
      data: {
        lastInvoiceNoByFy: {
          ...lastByFy,
          [financialYear]: seq,
        },
      },
    });

    await tx.$executeRaw`
      INSERT INTO invoice_sequence (id, tenant_id, outlet_id, series, financial_year, next_no, created_at, updated_at)
      VALUES (gen_random_uuid(), ${user.tenantId}::uuid, ${outletId}::uuid, ${invoiceSeries}, ${financialYear}, ${seq + 1}, NOW(), NOW())
      ON CONFLICT (outlet_id, series, financial_year)
      DO UPDATE SET next_no = GREATEST(invoice_sequence.next_no, ${seq + 1}), updated_at = NOW();
    `;

    await tx.posOrder.update({
      where: { id: order.id },
      data: {
        status: OrderStatus.BILLED,
        totals: storedTotals as unknown as Prisma.InputJsonValue,
        version: { increment: 1 },
      },
    });

    await enqueueInventoryOutboxEvent(tx, {
      tenantId: user.tenantId,
      type: INVENTORY_OUTBOX_EVENT_TYPES.INVOICE_ISSUED,
      payload: { invoiceId: invoice.id },
    });

    await this.auditService.record({
      tx,
      tenantId: user.tenantId,
      userId: user.userId,
      action: 'OFFLINE_INVOICE_SYNCED',
      entityType: 'invoice',
      entityId: invoice.id,
      metadata: {
        deviceId,
        invoiceNumber: invoice.invoiceNumber,
        isFlagged: priceMismatch,
      },
      ip,
    });

    if (priceMismatch) {
      const review = await tx.syncReview.create({
        data: {
          tenantId: user.tenantId,
          outletId,
          deviceId,
          orderId: order.id,
          invoiceId: invoice.id,
          clientId: command.clientId,
          reason: 'PRICE_MISMATCH',
          details: {
            menuVersion: command.menuVersion,
            deviceTotals,
            serverTotals: serverBill.totals,
          } as unknown as Prisma.InputJsonValue,
        },
      });
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'FLAGGED',
        reason: 'Menu price mismatch between device and server snapshot',
        orderId: order.id,
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        reviewId: review.id,
        deviceTotals,
        serverTotals: serverBill.totals,
      };
    }

    return {
      clientId: command.clientId,
      type: command.type,
      status: 'APPLIED',
      orderId: order.id,
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
    };
  }

  private async handleCloseOrder(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    command: SyncCommandDto,
    commandDate: Date,
  ): Promise<SyncCommandResult> {
    const order = await this.findOrderByPayload(tx, user.tenantId, command.payload);
    if (!order) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'REJECTED',
        reason: 'Order not found',
      };
    }
    if (order.status === OrderStatus.PAID) {
      return {
        clientId: command.clientId,
        type: command.type,
        status: 'ALREADY_APPLIED',
        orderId: order.id,
      };
    }
    await tx.posOrder.update({
      where: { id: order.id },
      data: {
        status: OrderStatus.PAID,
        closedAt: commandDate,
        version: { increment: 1 },
      },
    });
    return {
      clientId: command.clientId,
      type: command.type,
      status: 'APPLIED',
      orderId: order.id,
    };
  }

  async listReviews(user: AuthenticatedUser, query: ListSyncReviewsQueryDto) {
    return this.prisma.withTenant(user.tenantId, (tx) =>
      tx.syncReview.findMany({
        where: {
          tenantId: user.tenantId,
          outletId: query.outletId,
          ...(query.status ? { status: query.status } : {}),
        },
        orderBy: { createdAt: 'desc' },
      }),
    );
  }

  async resolveReview(
    user: AuthenticatedUser,
    reviewId: string,
    dto: ResolveSyncReviewDto,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.syncReview.findFirst({
        where: { id: reviewId, tenantId: user.tenantId },
      });
      if (!existing) {
        throw new NotFoundException('Sync review item not found');
      }

      const nextStatus =
        dto.action === 'APPROVE'
          ? SyncReviewStatus.APPROVED
          : dto.action === 'DISMISS'
            ? SyncReviewStatus.DISMISSED
            : SyncReviewStatus.RESOLVED;

      const updated = await tx.syncReview.update({
        where: { id: reviewId },
        data: {
          status: nextStatus,
          resolvedBy: user.userId,
          resolvedAt: new Date(),
          resolutionNote: dto.note.trim(),
        },
      });

      await this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SYNC_REVIEW_RESOLVED',
        entityType: 'sync_review',
        entityId: reviewId,
        metadata: { action: dto.action, note: dto.note.trim(), reason: existing.reason },
        ip,
      });

      return updated;
    });
  }

  private async findOrderByPayload(
    tx: Prisma.TransactionClient,
    tenantId: string,
    payload: Record<string, unknown>,
  ) {
    const orderId = typeof payload.orderId === 'string' ? payload.orderId : undefined;
    const orderClientId =
      typeof payload.orderClientId === 'string' ? payload.orderClientId : undefined;
    if (!orderId && !orderClientId) {
      return null;
    }
    return tx.posOrder.findFirst({
      where: {
        tenantId,
        ...(orderId ? { id: orderId } : { clientId: orderClientId }),
      },
    });
  }

  private async insertItemsInTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    outletId: string,
    orderId: string,
    businessDate: string,
    channelId: string,
    rawItems: Array<Record<string, unknown>>,
    commandDate: Date,
  ) {
    for (const raw of rawItems) {
      const variantId = typeof raw.variantId === 'string' ? raw.variantId : '';
      const qty = typeof raw.qty === 'number' && raw.qty >= 1 ? Math.round(raw.qty) : 1;
      const itemClientId =
        typeof raw.clientId === 'string' ? raw.clientId : randomUUID();

      const variant = await tx.variant.findFirst({
        where: { id: variantId, tenantId, archivedAt: null },
        include: {
          item: { include: { taxRule: true } },
          channelPrices: { where: { channelId }, select: { pricePaise: true } },
        },
      });
      if (!variant) {
        throw new BadRequestException(`Variant ${variantId} not found`);
      }

      const unitPricePaise = variant.channelPrices[0]?.pricePaise ?? variant.pricePaise;
      await tx.orderItem.create({
        data: {
          tenantId,
          outletId,
          orderId,
          businessDate,
          clientId: itemClientId,
          menuItemId: variant.itemId,
          variantId: variant.id,
          itemName: variant.item.name,
          variantName: variant.name,
          unitPricePaise,
          qty,
          taxRateBp: variant.item.taxRule.rateBp,
          hsnCode: variant.item.taxRule.hsnCode,
          notes: typeof raw.notes === 'string' ? raw.notes : null,
          createdAt: commandDate,
        },
      });
    }
  }

  private async recomputeOrderTotals(
    tx: Prisma.TransactionClient,
    tenantId: string,
    orderId: string,
    outletSettings: Prisma.JsonValue,
  ) {
    const order = await tx.posOrder.findUniqueOrThrow({
      where: { id: orderId },
      include: {
        items: { where: { tenantId, status: OrderItemStatus.ACTIVE } },
      },
    });
    const settingsObj =
      outletSettings && typeof outletSettings === 'object' && !Array.isArray(outletSettings)
        ? (outletSettings as Record<string, unknown>)
        : {};
    const bill = calculateBill({
      lines: order.items.map((i) => ({
        lineId: i.id,
        unitPricePaise: i.unitPricePaise,
        addonPricesPaise: Array.isArray(i.addons)
          ? (i.addons as Array<{ pricePaise?: number }>).map((a) => Number(a.pricePaise || 0))
          : [],
        qty: i.qty,
        taxRateBp: i.taxRateBp,
      })),
      orderDiscount:
        order.orderDiscount && typeof order.orderDiscount === 'object'
          ? (order.orderDiscount as unknown as BillDiscountInput)
          : undefined,
      pricesIncludeGst: order.pricesIncludeGst,
      gstScheme: (order.gstScheme || 'REGULAR') as GstScheme,
      serviceCharge:
        settingsObj.serviceCharge && typeof settingsObj.serviceCharge === 'object'
          ? (settingsObj.serviceCharge as BillServiceChargeInput)
          : undefined,
      roundOff: settingsObj.roundOff !== false,
    });
    await tx.posOrder.update({
      where: { id: orderId },
      data: {
        totals: bill.totals as unknown as Prisma.InputJsonValue,
        version: { increment: 1 },
      },
    });
  }
}
