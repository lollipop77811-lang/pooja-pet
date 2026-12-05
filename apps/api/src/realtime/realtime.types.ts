export const REALTIME_EVENTS = {
  KOT_CREATED: 'kot.created',
  KOT_UPDATED: 'kot.updated',
  KOT_RECALLED: 'kot.recalled',
  ORDER_UPDATED: 'order.updated',
  ORDER_READY: 'order.ready',
  PRINT_FAILED: 'print.failed',
} as const;

export type RealtimeEventName = (typeof REALTIME_EVENTS)[keyof typeof REALTIME_EVENTS];

export const REALTIME_HEARTBEAT_CONFIG = {
  pingIntervalMs: 25_000,
  pingTimeoutMs: 20_000,
} as const;

export function outletRoom(outletId: string): string {
  return `outlet:${outletId}`;
}

export function stationRoom(stationId: string): string {
  return `station:${stationId}`;
}

export interface BaseRealtimePayload {
  seq: number;
  outletId: string;
  emittedAt: string;
}

export interface KotCreatedPayload extends BaseRealtimePayload {
  orderId: string;
  kotIds: string[];
  stationIds?: string[];
  status?: string;
  version?: number;
}

export interface KotUpdatedPayload extends BaseRealtimePayload {
  orderId: string;
  kotId: string;
  stationId?: string;
  status: string;
  version?: number;
}

export interface KotRecalledPayload extends BaseRealtimePayload {
  orderId: string;
  kotId: string;
  stationId?: string;
  status: string;
  version?: number;
}

export interface OrderUpdatedPayload extends BaseRealtimePayload {
  orderId: string;
  status: string;
  version: number;
}

export interface OrderReadyPayload extends BaseRealtimePayload {
  orderId: string;
  status: string;
  version: number;
  readyAt: string;
}

export interface PrintFailedPayload extends BaseRealtimePayload {
  printerId: string;
  jobId: string;
  kind: string;
  kotId?: string;
  error?: string | null;
}

export interface JoinRoomsRequest {
  outletId?: string;
  stationId?: string;
  rooms?: string[];
}

export interface JoinRoomsResponse {
  ok: boolean;
  joined?: string[];
  error?: string;
}
