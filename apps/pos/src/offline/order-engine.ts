import {
  type BillDiscountInput,
  type BillServiceChargeInput,
  calculateBill,
  type CalculateBillLineInput,
  type CalculateBillOutput,
  type GstScheme,
} from '@restaurant-saas/pricing';
import type {
  InvoiceSummary,
  OrderItemSummary,
  PaymentSummary,
  PosMenuResponse,
  PosOrderSummary,
  SyncCommandPayloadItem,
  TableStatusItem,
} from '@restaurant-saas/shared-types';
import type { DeviceConfig, IssuedBillRecord } from './offline-db.ts';

const IST_OFFSET_MINUTES = 330;

export interface LocalOutletSettings {
  invoicePrefix?: string;
  businessDayStartHour?: number;
  pricesIncludeGst?: boolean;
  gstScheme?: GstScheme;
  roundOff?: boolean;
  serviceCharge?: {
    enabled?: boolean;
    rateBp?: number;
    taxRateBp?: number;
  };
  maxCashierDiscountPercentBp?: number;
}

export type OfflineOrderItemSummary = OrderItemSummary & {
  lineDiscount?: BillDiscountInput | null;
};

export type OfflineOrderSummary = Omit<PosOrderSummary, 'items'> & {
  items: OfflineOrderItemSummary[];
  pricesIncludeGst?: boolean;
  gstScheme?: GstScheme;
  orderDiscount?: BillDiscountInput | null;
  notes?: string | null;
};

export function computeBusinessDateIst(now: Date, businessDayStartHour = 5): string {
  const istMs = now.getTime() + IST_OFFSET_MINUTES * 60_000;
  const shiftedMs = istMs - businessDayStartHour * 3_600_000;
  return new Date(shiftedMs).toISOString().slice(0, 10);
}

export function computeFinancialYearIst(now: Date): string {
  const istMs = now.getTime() + IST_OFFSET_MINUTES * 60_000;
  const ist = new Date(istMs);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth() + 1;
  if (month >= 4) {
    return `${year}-${String((year + 1) % 100).padStart(2, '0')}`;
  }
  return `${year - 1}-${String(year % 100).padStart(2, '0')}`;
}

export function toShortFinancialYear(financialYear: string): string {
  const match = financialYear.match(/^(\d{4})-(\d{2})$/);
  if (!match) return financialYear;
  return `${match[1]!.slice(2)}-${match[2]!}`;
}

export function formatDeviceInvoiceNumber(params: {
  invoicePrefix: string;
  deviceCode: string;
  financialYear: string;
  sequenceNo: number;
}): string {
  const cleanPrefix = params.invoicePrefix.trim().toUpperCase().slice(0, 2) || 'PS';
  const cleanDevice = params.deviceCode.trim().toUpperCase().slice(0, 2);
  const shortFy = toShortFinancialYear(params.financialYear);
  const seq = String(params.sequenceNo).padStart(cleanDevice ? 5 : 6, '0');
  const num = `${cleanPrefix}${cleanDevice}/${shortFy}/${seq}`;
  if (num.length > 16) {
    throw new Error(`Device invoice number "${num}" exceeds 16 characters`);
  }
  return num;
}

export interface LocalOrderEngineState {
  orders: OfflineOrderSummary[];
  bills: IssuedBillRecord[];
  tables: TableStatusItem[];
  device: DeviceConfig;
}

export function computeOrderBill(
  order: Pick<
    OfflineOrderSummary,
    'items' | 'orderDiscount' | 'pricesIncludeGst' | 'gstScheme' | 'serviceCharge'
  >,
  settings?: LocalOutletSettings | null,
): CalculateBillOutput {
  const activeItems = order.items.filter((i) => i.status === 'ACTIVE');
  const lines: CalculateBillLineInput[] = activeItems.map((item) => ({
    lineId: item.id,
    unitPricePaise: item.unitPricePaise,
    addonPricesPaise: (item.addons ?? []).map((a) => a.pricePaise),
    qty: item.qty,
    taxRateBp: item.taxRateBp,
    ...(item.lineDiscount ? { lineDiscount: item.lineDiscount } : {}),
  }));

  const gstScheme = (order.gstScheme || settings?.gstScheme || 'REGULAR') as GstScheme;
  const scEnabled =
    order.serviceCharge?.enabled ?? settings?.serviceCharge?.enabled ?? false;
  const scRateBp = order.serviceCharge?.rateBp ?? settings?.serviceCharge?.rateBp ?? 0;
  const scTaxRateBp =
    order.serviceCharge?.taxRateBp ?? settings?.serviceCharge?.taxRateBp ?? 0;
  const serviceCharge: BillServiceChargeInput | undefined =
    scEnabled && scRateBp > 0 ? { rateBp: scRateBp, taxRateBp: scTaxRateBp } : undefined;

  return calculateBill({
    lines,
    orderDiscount: order.orderDiscount ?? undefined,
    pricesIncludeGst: order.pricesIncludeGst ?? settings?.pricesIncludeGst ?? false,
    gstScheme,
    serviceCharge,
    roundOff: settings?.roundOff !== false,
  });
}

function resolveOrderIndex(orders: OfflineOrderSummary[], payload: Record<string, unknown>): number {
  const orderId = typeof payload.orderId === 'string' ? payload.orderId : null;
  const orderClientId = typeof payload.orderClientId === 'string' ? payload.orderClientId : null;
  return orders.findIndex(
    (o) => (orderId && o.id === orderId) || (orderClientId && o.clientId === orderClientId),
  );
}

function buildItemsFromMenu(
  rawItems: Array<Record<string, unknown>>,
  menu: PosMenuResponse,
): OfflineOrderItemSummary[] {
  const itemById = new Map(menu.items.map((it) => [it.id, it]));
  const addonById = new Map<string, { id: string; name: string; pricePaise: number }>();
  for (const grp of menu.addonGroups) {
    for (const addon of grp.addons) {
      addonById.set(addon.id, {
        id: addon.id,
        name: addon.name,
        pricePaise: addon.pricePaise,
      });
    }
  }

  return rawItems.map((raw) => {
    const variantId = String(raw.variantId ?? '');
    let matchedItem: PosMenuResponse['items'][number] | undefined;
    let matchedVariant: PosMenuResponse['items'][number]['variants'][number] | undefined;

    for (const item of menu.items) {
      const v = item.variants.find((vr) => vr.id === variantId);
      if (v) {
        matchedItem = item;
        matchedVariant = v;
        break;
      }
    }
    if (!matchedItem && typeof raw.menuItemId === 'string') {
      matchedItem = itemById.get(raw.menuItemId);
      matchedVariant = matchedItem?.variants[0];
    }
    if (!matchedItem || !matchedVariant) {
      throw new Error(`Menu variant ${variantId} not found in cached menu snapshot`);
    }

    const addonIds = Array.isArray(raw.addonIds) ? (raw.addonIds as string[]) : [];
    const addons = addonIds
      .map((aid) => addonById.get(aid))
      .filter((a): a is { id: string; name: string; pricePaise: number } => Boolean(a));

    const qty = typeof raw.qty === 'number' && raw.qty > 0 ? Math.floor(raw.qty) : 1;
    const itemClientId =
      typeof raw.clientId === 'string' && raw.clientId.length > 0
        ? raw.clientId
        : crypto.randomUUID();

    return {
      id: itemClientId,
      clientId: itemClientId,
      menuItemId: matchedItem.id,
      variantId: matchedVariant.id,
      itemName: matchedItem.name,
      variantName: matchedVariant.name,
      unitPricePaise: matchedVariant.pricePaise,
      qty,
      sentQty: 0,
      status: 'ACTIVE',
      kitchenStatus: 'UNSENT',
      taxRateBp: matchedItem.taxRateBp,
      addons,
      lineDiscount: null,
      notes: typeof raw.notes === 'string' ? raw.notes : null,
    };
  });
}

function refreshTableStatuses(
  tables: TableStatusItem[],
  orders: OfflineOrderSummary[],
): TableStatusItem[] {
  return tables.map((table) => {
    const active = orders.find(
      (o) =>
        o.table?.id === table.id &&
        (o.status === 'OPEN' || o.status === 'HELD' || o.status === 'BILLED'),
    );
    return {
      ...table,
      openOrderId: active ? active.id : null,
      orderNumber: active ? active.orderNumber : null,
      orderStatus: active ? active.status : null,
      guests: active ? active.guests : null,
      runningTotalPaise: active ? (active.totals?.grandTotalPaise ?? 0) : null,
    };
  });
}

export interface ApplyOfflineCommandResult {
  state: LocalOrderEngineState;
  order?: OfflineOrderSummary;
  invoice?: IssuedBillRecord;
  kotItems?: OfflineOrderItemSummary[];
}

export function applyOfflineCommand(
  inputState: LocalOrderEngineState,
  command: SyncCommandPayloadItem,
  menu: PosMenuResponse,
  settings?: LocalOutletSettings | null,
): ApplyOfflineCommandResult {
  const orders: OfflineOrderSummary[] = inputState.orders.map((o) => ({
    ...o,
    items: o.items.map((i) => ({ ...i })),
    payments: [...(o.payments ?? [])],
  }));
  const bills = [...inputState.bills];
  const device: DeviceConfig = {
    ...inputState.device,
    lastInvoiceNoByFy: { ...inputState.device.lastInvoiceNoByFy },
  };
  const now = new Date(command.createdAt);
  const p = command.payload;

  switch (command.type) {
    case 'CREATE_ORDER': {
      const existing = orders.find((o) => o.clientId === command.clientId);
      if (existing) {
        return { state: { ...inputState, orders, bills, device }, order: existing };
      }

      const nextSeq = device.localOrderSeq + 1;
      device.localOrderSeq = nextSeq;
      const businessDate = computeBusinessDateIst(now, settings?.businessDayStartHour ?? 5);
      const rawItems = Array.isArray(p.items) ? (p.items as Array<Record<string, unknown>>) : [];
      const builtItems = rawItems.length > 0 ? buildItemsFromMenu(rawItems, menu) : [];

      const tableId = typeof p.tableId === 'string' && p.tableId.length > 0 ? p.tableId : null;
      const matchedTable = tableId
        ? inputState.tables.find((t) => t.id === tableId)
        : undefined;

      const newOrder: OfflineOrderSummary = {
        id: command.clientId,
        outletId: device.outletId,
        clientId: command.clientId,
        orderNumber: nextSeq,
        businessDate,
        orderType:
          p.orderType === 'DINE_IN' || p.orderType === 'TAKEAWAY' || p.orderType === 'DELIVERY'
            ? p.orderType
            : 'TAKEAWAY',
        status: 'OPEN',
        version: 1,
        guests: typeof p.guests === 'number' ? p.guests : null,
        customerName: typeof p.customerName === 'string' ? p.customerName : null,
        customerPhone: typeof p.customerPhone === 'string' ? p.customerPhone : null,
        pricesIncludeGst: menu.settings?.pricesIncludeGst ?? settings?.pricesIncludeGst ?? false,
        gstScheme: (settings?.gstScheme ?? 'REGULAR') as GstScheme,
        orderDiscount: null,
        totals: {
          grossPaise: 0,
          discountPaise: 0,
          taxablePaise: 0,
          cgstPaise: 0,
          sgstPaise: 0,
          serviceChargePaise: 0,
          serviceChargeTaxPaise: 0,
          roundOffPaise: 0,
          grandTotalPaise: 0,
        },
        notes: typeof p.notes === 'string' ? p.notes : null,
        table: tableId
          ? {
              id: tableId,
              name: matchedTable?.name ?? tableId.slice(0, 6),
              areaId: matchedTable?.areaId ?? '',
            }
          : null,
        channel: {
          id: 'offline',
          code: typeof p.channelCode === 'string' ? p.channelCode : 'TAKEAWAY',
          name: typeof p.channelCode === 'string' ? p.channelCode : 'Takeaway',
        },
        items: builtItems,
        payments: [],
        invoice: null,
      };

      const bill = computeOrderBill(newOrder, settings);
      newOrder.totals = bill.totals;
      orders.unshift(newOrder);

      return {
        state: {
          orders,
          bills,
          tables: refreshTableStatuses(inputState.tables, orders),
          device,
        },
        order: newOrder,
      };
    }

    case 'ADD_ITEMS': {
      const idx = resolveOrderIndex(orders, p);
      if (idx === -1) throw new Error('Order not found locally');
      const order = orders[idx]!;
      const rawItems = Array.isArray(p.items) ? (p.items as Array<Record<string, unknown>>) : [];
      const builtItems = buildItemsFromMenu(rawItems, menu);
      for (const item of builtItems) {
        if (!order.items.some((existing) => existing.clientId === item.clientId)) {
          order.items.push(item);
        }
      }
      order.version += 1;
      order.totals = computeOrderBill(order, settings).totals;
      return {
        state: {
          orders,
          bills,
          tables: refreshTableStatuses(inputState.tables, orders),
          device,
        },
        order,
      };
    }

    case 'UPDATE_ITEM': {
      const idx = resolveOrderIndex(orders, p);
      if (idx === -1) throw new Error('Order not found locally');
      const order = orders[idx]!;
      const itemId = String(p.itemId ?? '');
      const item = order.items.find((i) => i.id === itemId || i.clientId === itemId);
      if (!item) throw new Error('Order item not found locally');
      if (typeof p.qty === 'number') {
        if (p.qty < (item.sentQty ?? 0)) {
          throw new Error('Reducing sent item quantity requires manager approval (online only)');
        }
        item.qty = Math.floor(p.qty);
      }
      if (typeof p.notes === 'string' || p.notes === null) {
        item.notes = p.notes;
      }
      order.version += 1;
      order.totals = computeOrderBill(order, settings).totals;
      return {
        state: {
          orders,
          bills,
          tables: refreshTableStatuses(inputState.tables, orders),
          device,
        },
        order,
      };
    }

    case 'VOID_UNSENT_ITEM': {
      const idx = resolveOrderIndex(orders, p);
      if (idx === -1) throw new Error('Order not found locally');
      const order = orders[idx]!;
      const itemId = String(p.itemId ?? '');
      const item = order.items.find((i) => i.id === itemId || i.clientId === itemId);
      if (!item) throw new Error('Order item not found locally');
      if ((item.sentQty ?? 0) > 0) {
        throw new Error('Voiding sent items requires manager approval (online only)');
      }
      item.status = 'VOIDED';
      order.version += 1;
      order.totals = computeOrderBill(order, settings).totals;
      return {
        state: {
          orders,
          bills,
          tables: refreshTableStatuses(inputState.tables, orders),
          device,
        },
        order,
      };
    }

    case 'SEND_KOT': {
      const idx = resolveOrderIndex(orders, p);
      if (idx === -1) throw new Error('Order not found locally');
      const order = orders[idx]!;
      const kotItems: OfflineOrderItemSummary[] = [];
      for (const item of order.items) {
        const sent = item.sentQty ?? 0;
        if (item.status === 'ACTIVE' && item.qty > sent) {
          kotItems.push({ ...item, qty: item.qty - sent });
          item.sentQty = item.qty;
          item.kitchenStatus = 'SENT';
        }
      }
      order.version += 1;
      return {
        state: {
          orders,
          bills,
          tables: refreshTableStatuses(inputState.tables, orders),
          device,
        },
        order,
        kotItems,
      };
    }

    case 'APPLY_DISCOUNT': {
      const idx = resolveOrderIndex(orders, p);
      if (idx === -1) throw new Error('Order not found locally');
      const order = orders[idx]!;
      const discountType = p.discountType === 'AMOUNT' ? 'AMOUNT' : 'PERCENT';
      const discountValue = typeof p.value === 'number' ? Math.round(p.value) : 0;
      if (discountType === 'PERCENT') {
        const limitBp = settings?.maxCashierDiscountPercentBp ?? 1000;
        if (discountValue > limitBp) {
          throw new Error(
            'Discount exceeds offline limit; manager approval requires internet (Rule 60)',
          );
        }
      }
      const discount: BillDiscountInput | null =
        discountValue > 0 ? { type: discountType, value: discountValue } : null;

      if (typeof p.itemId === 'string' && p.itemId.length > 0) {
        const item = order.items.find((i) => i.id === p.itemId || i.clientId === p.itemId);
        if (!item) throw new Error('Order item not found locally');
        item.lineDiscount = discount;
      } else {
        order.orderDiscount = discount;
      }
      order.version += 1;
      order.totals = computeOrderBill(order, settings).totals;
      return {
        state: {
          orders,
          bills,
          tables: refreshTableStatuses(inputState.tables, orders),
          device,
        },
        order,
      };
    }

    case 'ISSUE_INVOICE': {
      const idx = resolveOrderIndex(orders, p);
      if (idx === -1) throw new Error('Order not found locally');
      const order = orders[idx]!;
      if (order.invoice) {
        const existingBill = bills.find((b) => b.id === order.invoice!.id);
        return {
          state: { ...inputState, orders, bills, device },
          order,
          invoice: existingBill,
        };
      }

      const fy = computeFinancialYearIst(now);
      const nextInvNo = (device.lastInvoiceNoByFy[fy] ?? 0) + 1;
      device.lastInvoiceNoByFy[fy] = nextInvNo;
      const invoiceNumber =
        typeof p.invoiceNumber === 'string' && p.invoiceNumber.length > 0
          ? p.invoiceNumber
          : formatDeviceInvoiceNumber({
              invoicePrefix: device.invoicePrefix,
              deviceCode: device.deviceCode,
              financialYear: fy,
              sequenceNo: nextInvNo,
            });

      const billCalc = computeOrderBill(order, settings);
      order.totals = billCalc.totals;
      order.status = 'BILLED';
      order.version += 1;

      const invoiceSummary: InvoiceSummary = {
        id: command.clientId,
        outletId: device.outletId,
        orderId: order.id,
        documentType: billCalc.documentType,
        invoiceNumber,
        status: 'ISSUED',
        issuedAt: command.createdAt,
      };
      order.invoice = invoiceSummary;

      const issuedRecord: IssuedBillRecord = {
        ...invoiceSummary,
        orderClientId: order.clientId,
        totals: {
          ...billCalc.totals,
          taxSummary: billCalc.taxSummary,
          documentType: billCalc.documentType,
        },
        offlineIssued: true,
      };
      bills.unshift(issuedRecord);

      return {
        state: {
          orders,
          bills,
          tables: refreshTableStatuses(inputState.tables, orders),
          device,
        },
        order,
        invoice: issuedRecord,
      };
    }

    case 'ADD_PAYMENT': {
      const idx = resolveOrderIndex(orders, p);
      if (idx === -1) throw new Error('Order not found locally');
      const order = orders[idx]!;
      const existingPayments = order.payments ?? [];
      if (existingPayments.some((pay) => pay.clientId === command.clientId)) {
        return { state: { ...inputState, orders, bills, device }, order };
      }
      const method =
        p.method === 'CASH' || p.method === 'UPI' || p.method === 'CARD' || p.method === 'OTHER'
          ? p.method
          : 'CASH';
      const amountPaise = typeof p.amountPaise === 'number' ? Math.round(p.amountPaise) : 0;
      if (amountPaise <= 0) {
        throw new Error('Payment amount must be positive');
      }
      const payment: PaymentSummary = {
        id: command.clientId,
        clientId: command.clientId,
        method,
        amountPaise,
        tenderedPaise: typeof p.tenderedPaise === 'number' ? p.tenderedPaise : null,
        changePaise: typeof p.changePaise === 'number' ? p.changePaise : null,
        reference: typeof p.reference === 'string' ? p.reference : null,
        status: 'COMPLETED',
      };
      order.payments = [...existingPayments, payment];
      order.version += 1;
      return {
        state: {
          orders,
          bills,
          tables: refreshTableStatuses(inputState.tables, orders),
          device,
        },
        order,
      };
    }

    case 'CLOSE_ORDER': {
      const idx = resolveOrderIndex(orders, p);
      if (idx === -1) throw new Error('Order not found locally');
      const order = orders[idx]!;
      order.status = 'PAID';
      order.version += 1;
      return {
        state: {
          orders,
          bills,
          tables: refreshTableStatuses(inputState.tables, orders),
          device,
        },
        order,
      };
    }

    default:
      throw new Error(`Unsupported offline command: ${String(command.type)}`);
  }
}
