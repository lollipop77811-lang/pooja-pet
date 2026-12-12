import type {
  AddOrderItemsRequest,
  ApplyDiscountRequest,
  CloseDaySessionRequest,
  CreateApprovalRequest,
  CreateApprovalResponse,
  CreateCashMovementRequest,
  CreateOrderRequest,
  CurrentDaySessionResponse,
  DaySessionSummary,
  CashMovementSummary,
  InvoiceSummary,
  KitchenStationSummary,
  KotFeedItem,
  KotStatus,
  MenuVersionResponse,
  MeResponse,
  OpenDaySessionRequest,
  PinLoginRequest,
  PinLoginResponse,
  PosDeviceRegistration,
  PosMenuResponse,
  PosOrderSummary,
  PrintDayCloseResponse,
  PrintInvoiceRequest,
  PrintInvoiceResponse,
  SendKotRequest,
  SendKotResponse,
  SettleOrderRequest,
  SyncBatchResponse,
  SyncCommandPayloadItem,
  TableStatusItem,
  UpdateOrderItemRequest,
  UpdateOrderRequest,
  UpdateServiceChargeRequest,
  VoidOrderItemRequest,
} from '@restaurant-saas/shared-types';
import { ApiError, apiFetch, getConnectionState, setAccessToken } from './http.ts';
import { readCachedMenu, writeCachedMenu } from './menu-cache.ts';
import {
  enqueueOfflineCommand,
  ensureDeviceConfig,
  getDeviceConfig,
} from '../offline/command-queue.ts';
import { clearAllOfflinePinVerifiers } from '../offline/offline-auth.ts';
import {
  printOfflineKotsThroughBridge,
  saveCachedPrintingMetadata,
  type CachedOutletPrinter,
  type CachedStationRoute,
} from '../offline/desktop-print.ts';
import {
  idbGet,
  idbGetAll,
  idbPut,
  OFFLINE_STORES,
  replaceOpenOrders,
  replaceTables,
} from '../offline/offline-db.ts';
import type { LocalOutletSettings } from '../offline/order-engine.ts';

interface OfflineRuntimeContext {
  outletId: string;
  outletCode: string;
  menu: PosMenuResponse | null;
  settings?: LocalOutletSettings | null;
}

let runtimeCtx: OfflineRuntimeContext | null = null;

export function setOfflineRuntimeContext(ctx: OfflineRuntimeContext | null): void {
  runtimeCtx = ctx;
}

export function getOfflineRuntimeContext(): OfflineRuntimeContext | null {
  return runtimeCtx;
}

function isNetworkOfflineError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 0;
}

export async function pairPosDevice(payload: {
  code: string;
  name: string;
  deviceCode?: string;
  outletCode: string;
}): Promise<PosDeviceRegistration> {
  const res = await apiFetch<PosDeviceRegistration>('/pos-devices/pair', {
    method: 'POST',
    body: JSON.stringify({
      code: payload.code,
      name: payload.name,
      ...(payload.deviceCode ? { deviceCode: payload.deviceCode } : {}),
    }),
  });
  await ensureDeviceConfig({
    outletId: res.outletId,
    outletCode: payload.outletCode,
    deviceId: res.id,
    deviceCode: res.deviceCode,
    invoiceSeries: res.invoiceSeries,
    deviceCredential: res.deviceCredential,
  });
  return res;
}

export async function syncBatch(body: {
  deviceId: string;
  commands: SyncCommandPayloadItem[];
}): Promise<SyncBatchResponse> {
  return apiFetch<SyncBatchResponse>('/sync/batch', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function pinLogin(payload: PinLoginRequest): Promise<PinLoginResponse> {
  const device = await getDeviceConfig();
  const withDevice: PinLoginRequest =
    device && device.deviceId && !device.deviceId.startsWith('local-') && device.deviceCredential
      ? {
          ...payload,
          deviceId: device.deviceId,
          deviceCredential: device.deviceCredential,
        }
      : payload;
  const res = await apiFetch<PinLoginResponse>('/auth/pin-login', {
    method: 'POST',
    body: JSON.stringify(withDevice),
  });
  setAccessToken(res.accessToken);
  return res;
}

export async function fetchMe(): Promise<MeResponse> {
  return apiFetch<MeResponse>('/me');
}

export function clearSession(): void {
  setAccessToken(null);
}

export async function fetchPosMenu(
  outletId: string,
  channelCode: string,
): Promise<PosMenuResponse> {
  const params = new URLSearchParams({
    outletId,
    channel: channelCode.trim().toUpperCase(),
  });
  const menu = await apiFetch<PosMenuResponse>(`/menu/pos?${params.toString()}`);
  await writeCachedMenu(outletId, channelCode, menu);
  return menu;
}

export async function loadPosMenuWithCache(
  outletId: string,
  channelCode: string,
  onCached?: (menu: PosMenuResponse) => void,
): Promise<{ menu: PosMenuResponse; fromCache: boolean }> {
  const cached = await readCachedMenu(outletId, channelCode);
  if (cached) {
    onCached?.(cached.menu);
  }

  try {
    const fresh = await fetchPosMenu(outletId, channelCode);
    return { menu: fresh, fromCache: false };
  } catch (err) {
    if (cached) {
      return { menu: cached.menu, fromCache: true };
    }
    throw err;
  }
}

export async function fetchMenuVersion(outletId: string): Promise<MenuVersionResponse> {
  const params = new URLSearchParams({ outletId });
  return apiFetch<MenuVersionResponse>(`/menu/version?${params.toString()}`);
}

export async function fetchTablesStatus(outletId: string): Promise<TableStatusItem[]> {
  if (getConnectionState() === 'offline') {
    return idbGetAll<TableStatusItem>(OFFLINE_STORES.TABLES);
  }
  try {
    const tables = await apiFetch<TableStatusItem[]>(`/outlets/${outletId}/tables/status`);
    await replaceTables(tables);
    return tables;
  } catch (err) {
    if (isNetworkOfflineError(err)) {
      return idbGetAll<TableStatusItem>(OFFLINE_STORES.TABLES);
    }
    throw err;
  }
}

export async function fetchOrders(outletId: string): Promise<PosOrderSummary[]> {
  if (getConnectionState() === 'offline') {
    return idbGetAll<PosOrderSummary>(OFFLINE_STORES.OPEN_ORDERS);
  }
  try {
    const orders = await apiFetch<PosOrderSummary[]>(
      `/orders?${new URLSearchParams({ outletId }).toString()}`,
    );
    await replaceOpenOrders(orders);
    return orders;
  } catch (err) {
    if (isNetworkOfflineError(err)) {
      return idbGetAll<PosOrderSummary>(OFFLINE_STORES.OPEN_ORDERS);
    }
    throw err;
  }
}

export async function fetchOrder(orderId: string): Promise<PosOrderSummary> {
  if (getConnectionState() === 'offline') {
    const local = await idbGet<PosOrderSummary>(OFFLINE_STORES.OPEN_ORDERS, orderId);
    if (!local) throw new ApiError(404, 'Order not found offline');
    return local;
  }
  try {
    const order = await apiFetch<PosOrderSummary>(`/orders/${orderId}`);
    await idbPut(OFFLINE_STORES.OPEN_ORDERS, order);
    return order;
  } catch (err) {
    if (isNetworkOfflineError(err)) {
      const local = await idbGet<PosOrderSummary>(OFFLINE_STORES.OPEN_ORDERS, orderId);
      if (local) return local;
    }
    throw err;
  }
}

async function runOrderCommandOffline(
  type: SyncCommandPayloadItem['type'],
  clientId: string | undefined,
  payload: Record<string, unknown>,
) {
  if (!runtimeCtx || !runtimeCtx.menu) {
    throw new ApiError(0, 'Device is offline and no cached menu snapshot is loaded');
  }
  return enqueueOfflineCommand({
    clientId,
    type,
    payload,
    menu: runtimeCtx.menu,
    settings: runtimeCtx.settings,
    outletId: runtimeCtx.outletId,
    outletCode: runtimeCtx.outletCode,
  });
}

export async function createOrder(payload: CreateOrderRequest): Promise<PosOrderSummary> {
  if (getConnectionState() === 'offline') {
    const res = await runOrderCommandOffline('CREATE_ORDER', payload.clientId, {
      orderType: payload.orderType,
      channelCode: payload.channelCode,
      tableId: payload.tableId,
      guests: payload.guests,
      customerName: payload.customerName,
      customerPhone: payload.customerPhone,
      notes: payload.notes,
      items: payload.items,
    });
    return res.order!;
  }
  try {
    const order = await apiFetch<PosOrderSummary>('/orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await idbPut(OFFLINE_STORES.OPEN_ORDERS, order);
    return order;
  } catch (err) {
    if (isNetworkOfflineError(err)) {
      const res = await runOrderCommandOffline('CREATE_ORDER', payload.clientId, {
        orderType: payload.orderType,
        channelCode: payload.channelCode,
        tableId: payload.tableId,
        guests: payload.guests,
        customerName: payload.customerName,
        customerPhone: payload.customerPhone,
        notes: payload.notes,
        items: payload.items,
      });
      return res.order!;
    }
    throw err;
  }
}

export async function addOrderItems(
  orderId: string,
  payload: AddOrderItemsRequest,
): Promise<PosOrderSummary> {
  if (getConnectionState() === 'offline') {
    const res = await runOrderCommandOffline('ADD_ITEMS', undefined, {
      orderId,
      items: payload.items,
    });
    return res.order!;
  }
  try {
    const order = await apiFetch<PosOrderSummary>(`/orders/${orderId}/items`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await idbPut(OFFLINE_STORES.OPEN_ORDERS, order);
    return order;
  } catch (err) {
    if (isNetworkOfflineError(err)) {
      const res = await runOrderCommandOffline('ADD_ITEMS', undefined, {
        orderId,
        items: payload.items,
      });
      return res.order!;
    }
    throw err;
  }
}

export async function updateOrderItem(
  orderId: string,
  itemId: string,
  payload: UpdateOrderItemRequest,
): Promise<PosOrderSummary> {
  if (getConnectionState() === 'offline') {
    const res = await runOrderCommandOffline('UPDATE_ITEM', undefined, {
      orderId,
      itemId,
      qty: payload.qty,
      notes: payload.notes,
    });
    return res.order!;
  }
  try {
    const order = await apiFetch<PosOrderSummary>(`/orders/${orderId}/items/${itemId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    await idbPut(OFFLINE_STORES.OPEN_ORDERS, order);
    return order;
  } catch (err) {
    if (isNetworkOfflineError(err)) {
      const res = await runOrderCommandOffline('UPDATE_ITEM', undefined, {
        orderId,
        itemId,
        qty: payload.qty,
        notes: payload.notes,
      });
      return res.order!;
    }
    throw err;
  }
}

export async function voidOrderItem(
  orderId: string,
  itemId: string,
  payload: VoidOrderItemRequest,
): Promise<PosOrderSummary> {
  if (getConnectionState() === 'offline') {
    const res = await runOrderCommandOffline('VOID_UNSENT_ITEM', undefined, {
      orderId,
      itemId,
      reason: payload.reason,
    });
    return res.order!;
  }
  try {
    const order = await apiFetch<PosOrderSummary>(`/orders/${orderId}/items/${itemId}/void`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await idbPut(OFFLINE_STORES.OPEN_ORDERS, order);
    return order;
  } catch (err) {
    if (isNetworkOfflineError(err)) {
      const res = await runOrderCommandOffline('VOID_UNSENT_ITEM', undefined, {
        orderId,
        itemId,
        reason: payload.reason,
      });
      return res.order!;
    }
    throw err;
  }
}

export async function updateOrder(
  orderId: string,
  payload: UpdateOrderRequest,
): Promise<PosOrderSummary> {
  return apiFetch<PosOrderSummary>(`/orders/${orderId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function holdOrder(
  orderId: string,
  version: number,
): Promise<PosOrderSummary> {
  return apiFetch<PosOrderSummary>(`/orders/${orderId}/hold`, {
    method: 'POST',
    body: JSON.stringify({ version }),
  });
}

export async function resumeOrder(
  orderId: string,
  version: number,
): Promise<PosOrderSummary> {
  return apiFetch<PosOrderSummary>(`/orders/${orderId}/resume`, {
    method: 'POST',
    body: JSON.stringify({ version }),
  });
}

export async function cancelOrder(
  orderId: string,
  version: number,
  reason: string,
): Promise<PosOrderSummary> {
  return apiFetch<PosOrderSummary>(`/orders/${orderId}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ version, reason }),
  });
}

export async function requestApproval(
  payload: CreateApprovalRequest,
): Promise<CreateApprovalResponse> {
  return apiFetch<CreateApprovalResponse>('/approvals', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function applyDiscount(
  orderId: string,
  payload: ApplyDiscountRequest,
): Promise<PosOrderSummary> {
  const firstLine = payload.lineDiscounts?.[0];
  const offlinePayload = {
    orderId,
    discountType:
      firstLine?.discount?.type ?? payload.orderDiscount?.type ?? 'PERCENT',
    value: firstLine?.discount?.value ?? payload.orderDiscount?.value ?? 0,
    itemId: firstLine?.itemId,
    reason: payload.reason,
  };
  if (getConnectionState() === 'offline') {
    const res = await runOrderCommandOffline('APPLY_DISCOUNT', undefined, offlinePayload);
    return res.order!;
  }
  try {
    const order = await apiFetch<PosOrderSummary>(`/orders/${orderId}/discount`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    await idbPut(OFFLINE_STORES.OPEN_ORDERS, order);
    return order;
  } catch (err) {
    if (isNetworkOfflineError(err)) {
      const res = await runOrderCommandOffline('APPLY_DISCOUNT', undefined, offlinePayload);
      return res.order!;
    }
    throw err;
  }
}

export async function updateServiceCharge(
  orderId: string,
  payload: UpdateServiceChargeRequest,
): Promise<PosOrderSummary> {
  return apiFetch<PosOrderSummary>(`/orders/${orderId}/service-charge`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function billOrder(
  orderId: string,
  version: number,
): Promise<InvoiceSummary> {
  if (getConnectionState() === 'offline') {
    const res = await runOrderCommandOffline('ISSUE_INVOICE', undefined, {
      orderId,
      version,
    });
    return res.invoice!;
  }
  try {
    const inv = await apiFetch<InvoiceSummary>(`/orders/${orderId}/bill`, {
      method: 'POST',
      body: JSON.stringify({ version }),
    });
    await idbPut(OFFLINE_STORES.ISSUED_BILLS, inv);
    return inv;
  } catch (err) {
    if (isNetworkOfflineError(err)) {
      const res = await runOrderCommandOffline('ISSUE_INVOICE', undefined, {
        orderId,
        version,
      });
      return res.invoice!;
    }
    throw err;
  }
}

export async function settleOrder(
  orderId: string,
  payload: SettleOrderRequest,
): Promise<PosOrderSummary> {
  if (getConnectionState() === 'offline') {
    let lastOrder: PosOrderSummary | undefined;
    for (const p of payload.payments) {
      const payRes = await runOrderCommandOffline('ADD_PAYMENT', p.clientId, {
        orderId,
        method: p.method,
        amountPaise: p.amountPaise,
        tenderedPaise: p.tenderedPaise,
        reference: p.reference,
      });
      lastOrder = payRes.order;
    }
    const closeRes = await runOrderCommandOffline('CLOSE_ORDER', undefined, { orderId });
    return closeRes.order ?? lastOrder!;
  }
  try {
    const order = await apiFetch<PosOrderSummary>(`/orders/${orderId}/settle`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await idbPut(OFFLINE_STORES.OPEN_ORDERS, order);
    return order;
  } catch (err) {
    if (isNetworkOfflineError(err)) {
      let lastOrder: PosOrderSummary | undefined;
      for (const p of payload.payments) {
        const payRes = await runOrderCommandOffline('ADD_PAYMENT', p.clientId, {
          orderId,
          method: p.method,
          amountPaise: p.amountPaise,
          tenderedPaise: p.tenderedPaise,
          reference: p.reference,
        });
        lastOrder = payRes.order;
      }
      const closeRes = await runOrderCommandOffline('CLOSE_ORDER', undefined, { orderId });
      return closeRes.order ?? lastOrder!;
    }
    throw err;
  }
}

export async function printInvoice(
  invoiceId: string,
  payload: PrintInvoiceRequest = {},
): Promise<PrintInvoiceResponse> {
  return apiFetch<PrintInvoiceResponse>(`/invoices/${invoiceId}/print`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchKitchenStations(outletId: string): Promise<KitchenStationSummary[]> {
  return apiFetch<KitchenStationSummary[]>(`/outlets/${outletId}/stations`);
}

export async function fetchKots(params: {
  outletId: string;
  stationId?: string;
  since?: string;
}): Promise<KotFeedItem[]> {
  const qs = new URLSearchParams({ outletId: params.outletId });
  if (params.stationId) {
    qs.set('stationId', params.stationId);
  }
  if (params.since) {
    qs.set('since', params.since);
  }
  return apiFetch<KotFeedItem[]>(`/kots?${qs.toString()}`);
}

export async function refreshPrintingMetadata(outletId: string): Promise<void> {
  if (getConnectionState() === 'offline') return;
  try {
    const [printers, stations, routesRes] = await Promise.all([
      apiFetch<CachedOutletPrinter[]>(`/outlets/${outletId}/printers`),
      apiFetch<KitchenStationSummary[]>(`/outlets/${outletId}/stations`),
      apiFetch<CachedStationRoute[] | { routes?: CachedStationRoute[] }>(
        `/outlets/${outletId}/station-routes`,
      ),
    ]);
    const routes = Array.isArray(routesRes) ? routesRes : (routesRes?.routes ?? []);
    await saveCachedPrintingMetadata(outletId, { printers, stations, routes });
  } catch {
    // Ignore transient errors when offline or unconfigured
  }
}

export async function sendOrderKot(
  orderId: string,
  payload: SendKotRequest,
): Promise<SendKotResponse> {
  if (getConnectionState() === 'offline') {
    const res = await runOrderCommandOffline('SEND_KOT', payload.clientId, {
      orderId,
      version: payload.version,
    });
    if (res.order && res.kotItems && res.kotItems.length > 0 && runtimeCtx) {
      await printOfflineKotsThroughBridge({
        order: res.order,
        kotItems: res.kotItems,
        outletId: runtimeCtx.outletId,
        menu: runtimeCtx.menu,
      }).catch(() => 0);
    }
    return { kots: [] };
  }
  try {
    return await apiFetch<SendKotResponse>(`/orders/${orderId}/send-kot`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  } catch (err) {
    if (isNetworkOfflineError(err)) {
      const res = await runOrderCommandOffline('SEND_KOT', payload.clientId, {
        orderId,
        version: payload.version,
      });
      if (res.order && res.kotItems && res.kotItems.length > 0 && runtimeCtx) {
        await printOfflineKotsThroughBridge({
          order: res.order,
          kotItems: res.kotItems,
          outletId: runtimeCtx.outletId,
          menu: runtimeCtx.menu,
        }).catch(() => 0);
      }
      return { kots: [] };
    }
    throw err;
  }
}

export async function updateKotStatus(
  kotId: string,
  status: KotStatus,
  version: number,
): Promise<KotFeedItem> {
  return apiFetch<KotFeedItem>(`/kots/${kotId}/status`, {
    method: 'POST',
    body: JSON.stringify({ status, version }),
  });
}

export async function updateKotItemStatus(
  kotId: string,
  kotItemId: string,
  status: KotStatus,
  version: number,
): Promise<KotFeedItem> {
  return apiFetch<KotFeedItem>(`/kots/${kotId}/items/${kotItemId}/status`, {
    method: 'POST',
    body: JSON.stringify({ status, version }),
  });
}

export async function recallKot(
  kotId: string,
  version: number,
  reason?: string,
): Promise<KotFeedItem> {
  return apiFetch<KotFeedItem>(`/kots/${kotId}/recall`, {
    method: 'POST',
    body: JSON.stringify({ version, ...(reason ? { reason } : {}) }),
  });
}

export async function acknowledgeCancelKot(
  kotId: string,
  version: number,
): Promise<KotFeedItem> {
  return apiFetch<KotFeedItem>(`/kots/${kotId}/acknowledge`, {
    method: 'POST',
    body: JSON.stringify({ version }),
  });
}

export async function reprintKot(kotId: string): Promise<{
  kotId: string;
  reprintCount: number;
  printStatus: string;
  html?: string;
}> {
  return apiFetch(`/kots/${kotId}/reprint`, {
    method: 'POST',
  });
}

export async function fetchCurrentDaySession(
  outletId: string,
): Promise<CurrentDaySessionResponse> {
  const params = new URLSearchParams({ outletId });
  return apiFetch<CurrentDaySessionResponse>(`/day-sessions/current?${params.toString()}`);
}

export async function openDaySession(
  payload: OpenDaySessionRequest,
): Promise<DaySessionSummary> {
  return apiFetch<DaySessionSummary>('/day-sessions/open', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function recordCashMovement(
  sessionId: string,
  payload: CreateCashMovementRequest,
): Promise<CashMovementSummary> {
  return apiFetch<CashMovementSummary>(`/day-sessions/${sessionId}/cash-movements`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function closeDaySession(
  sessionId: string,
  payload: CloseDaySessionRequest,
): Promise<DaySessionSummary> {
  const closed = await apiFetch<DaySessionSummary>(`/day-sessions/${sessionId}/close`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  await clearAllOfflinePinVerifiers();
  return closed;
}

export async function reopenDaySession(
  sessionId: string,
  reason: string,
): Promise<DaySessionSummary> {
  return apiFetch<DaySessionSummary>(`/day-sessions/${sessionId}/reopen`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
}

export async function printDayCloseReport(
  sessionId: string,
): Promise<PrintDayCloseResponse> {
  return apiFetch<PrintDayCloseResponse>(`/day-sessions/${sessionId}/print`, {
    method: 'POST',
  });
}

export interface AttendanceRecordSummary {
  id: string;
  businessDate: string;
  clockInAt: string;
  clockOutAt: string | null;
  source: string;
  isLate: boolean;
  workedMinutes: number | null;
}

export interface MyAttendanceResponse {
  open: AttendanceRecordSummary | null;
  recent: AttendanceRecordSummary[];
  shift: { id: string; name: string; startTime: string; endTime: string } | null;
  businessDate: string;
  todayWorkedMinutes: number;
}

export async function fetchMyAttendance(): Promise<MyAttendanceResponse> {
  return apiFetch<MyAttendanceResponse>('/attendance/me');
}

export async function clockInAttendance(): Promise<AttendanceRecordSummary> {
  return apiFetch<AttendanceRecordSummary>('/attendance/clock-in', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function clockOutAttendance(): Promise<AttendanceRecordSummary> {
  return apiFetch<AttendanceRecordSummary>('/attendance/clock-out', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export interface PosSupportTicket {
  id: string;
  subject: string;
  category: string;
  status: string;
  createdAt: string;
}

export async function listSupportTickets(): Promise<PosSupportTicket[]> {
  return apiFetch<PosSupportTicket[]>('/support/tickets');
}

export async function createSupportTicket(payload: {
  subject: string;
  message: string;
  category: 'BILLING' | 'PRINTING' | 'MENU' | 'ACCOUNT' | 'OTHER';
  outletId?: string;
}): Promise<PosSupportTicket> {
  return apiFetch<PosSupportTicket>('/support/tickets', {
    method: 'POST',
    body: JSON.stringify({
      ...payload,
      app: 'pos',
      appVersion: '1.0.0',
      currentPage: typeof window !== 'undefined' ? window.location.pathname : '/',
    }),
  });
}
