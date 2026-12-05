import type {
  AddOrderItemsRequest,
  ApplyDiscountRequest,
  CreateApprovalRequest,
  CreateApprovalResponse,
  CreateOrderRequest,
  InvoiceSummary,
  KitchenStationSummary,
  KotFeedItem,
  KotStatus,
  MenuVersionResponse,
  MeResponse,
  PinLoginRequest,
  PinLoginResponse,
  PosMenuResponse,
  PosOrderSummary,
  PrintInvoiceRequest,
  PrintInvoiceResponse,
  SendKotRequest,
  SendKotResponse,
  SettleOrderRequest,
  TableStatusItem,
  UpdateOrderItemRequest,
  UpdateOrderRequest,
  UpdateServiceChargeRequest,
  VoidOrderItemRequest,
} from '@restaurant-saas/shared-types';
import { apiFetch, setAccessToken } from './http.ts';
import { readCachedMenu, writeCachedMenu } from './menu-cache.ts';

export async function pinLogin(payload: PinLoginRequest): Promise<PinLoginResponse> {
  const res = await apiFetch<PinLoginResponse>('/auth/pin-login', {
    method: 'POST',
    body: JSON.stringify(payload),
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
    channelCode: channelCode.trim().toUpperCase(),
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
  return apiFetch<TableStatusItem[]>(`/outlets/${outletId}/tables/status`);
}

export async function fetchOrders(outletId: string): Promise<PosOrderSummary[]> {
  const params = new URLSearchParams({ outletId });
  return apiFetch<PosOrderSummary[]>(`/orders?${params.toString()}`);
}

export async function fetchOrder(orderId: string): Promise<PosOrderSummary> {
  return apiFetch<PosOrderSummary>(`/orders/${orderId}`);
}

export async function createOrder(payload: CreateOrderRequest): Promise<PosOrderSummary> {
  return apiFetch<PosOrderSummary>('/orders', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function addOrderItems(
  orderId: string,
  payload: AddOrderItemsRequest,
): Promise<PosOrderSummary> {
  return apiFetch<PosOrderSummary>(`/orders/${orderId}/items`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateOrderItem(
  orderId: string,
  itemId: string,
  payload: UpdateOrderItemRequest,
): Promise<PosOrderSummary> {
  return apiFetch<PosOrderSummary>(`/orders/${orderId}/items/${itemId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function voidOrderItem(
  orderId: string,
  itemId: string,
  payload: VoidOrderItemRequest,
): Promise<PosOrderSummary> {
  return apiFetch<PosOrderSummary>(`/orders/${orderId}/items/${itemId}/void`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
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
  return apiFetch<PosOrderSummary>(`/orders/${orderId}/discount`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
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
  return apiFetch<InvoiceSummary>(`/orders/${orderId}/bill`, {
    method: 'POST',
    body: JSON.stringify({ version }),
  });
}

export async function settleOrder(
  orderId: string,
  payload: SettleOrderRequest,
): Promise<PosOrderSummary> {
  return apiFetch<PosOrderSummary>(`/orders/${orderId}/settle`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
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

export async function sendOrderKot(
  orderId: string,
  payload: SendKotRequest,
): Promise<SendKotResponse> {
  return apiFetch<SendKotResponse>(`/orders/${orderId}/send-kot`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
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
