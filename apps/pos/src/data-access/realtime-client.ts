import { io, type Socket } from 'socket.io-client';
import { getAccessToken, getApiBaseUrl } from './http.ts';

export interface RealtimeEventBase {
  seq: number;
  outletId: string;
  emittedAt: string;
}

export interface KotCreatedRealtimePayload extends RealtimeEventBase {
  orderId: string;
  kotIds: string[];
  stationIds?: string[];
}

export interface KotUpdatedRealtimePayload extends RealtimeEventBase {
  orderId: string;
  kotId: string;
  stationId?: string;
  status: string;
  version?: number;
}

export interface OrderUpdatedRealtimePayload extends RealtimeEventBase {
  orderId: string;
  status: string;
  version: number;
}

export interface OrderReadyRealtimePayload extends RealtimeEventBase {
  orderId: string;
  status: string;
  version: number;
  readyAt: string;
}

export interface PrintFailedRealtimePayload extends RealtimeEventBase {
  printerId: string;
  jobId: string;
  kind: string;
  kotId?: string;
  error?: string | null;
}

export interface RealtimeClientOptions {
  outletId: string;
  stationId?: string | null;
  onConnectionChange?: (connected: boolean) => void;
  onResyncNeeded?: (reason: 'reconnect' | 'seq_gap') => void;
  onKotCreated?: (payload: KotCreatedRealtimePayload) => void;
  onKotUpdated?: (payload: KotUpdatedRealtimePayload) => void;
  onKotRecalled?: (payload: KotUpdatedRealtimePayload) => void;
  onOrderUpdated?: (payload: OrderUpdatedRealtimePayload) => void;
  onOrderReady?: (payload: OrderReadyRealtimePayload) => void;
  onPrintFailed?: (payload: PrintFailedRealtimePayload) => void;
}

function resolveSocketOrigin(): string {
  const baseUrl = getApiBaseUrl();
  if (baseUrl.startsWith('http://') || baseUrl.startsWith('https://')) {
    return new URL(baseUrl).origin;
  }
  if (typeof window !== 'undefined') {
    return window.location.origin;
  }
  return 'http://127.0.0.1:3000';
}

export function connectRealtimeSocket(options: RealtimeClientOptions): () => void {
  const token = getAccessToken();
  if (!token) {
    options.onConnectionChange?.(false);
    return () => {};
  }

  let hasConnectedOnce = false;
  let lastSeq: number | null = null;
  let disposed = false;

  const socket: Socket = io(resolveSocketOrigin(), {
    transports: ['websocket'],
    auth: (cb) => cb({ token: getAccessToken() }),
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
    randomizationFactor: 0.5,
    timeout: 10000,
  });

  const handleSeq = (payload: RealtimeEventBase) => {
    if (payload.outletId !== options.outletId) return;
    if (typeof payload.seq === 'number') {
      if (lastSeq !== null && payload.seq > lastSeq + 1) {
        options.onResyncNeeded?.('seq_gap');
      }
      if (lastSeq === null || payload.seq > lastSeq) {
        lastSeq = payload.seq;
      }
    }
  };

  socket.on('connect', () => {
    if (disposed) return;
    options.onConnectionChange?.(true);

    const joinPayload = options.stationId
      ? { stationId: options.stationId }
      : { outletId: options.outletId };
    socket.emit('join', joinPayload, () => {
      if (hasConnectedOnce) {
        options.onResyncNeeded?.('reconnect');
      }
      hasConnectedOnce = true;
    });
  });

  socket.on('disconnect', () => {
    if (!disposed) {
      options.onConnectionChange?.(false);
    }
  });

  socket.on('connect_error', () => {
    if (!disposed) {
      options.onConnectionChange?.(false);
    }
  });

  socket.on('kot.created', (payload: KotCreatedRealtimePayload) => {
    handleSeq(payload);
    options.onKotCreated?.(payload);
  });

  socket.on('kot.updated', (payload: KotUpdatedRealtimePayload) => {
    handleSeq(payload);
    options.onKotUpdated?.(payload);
  });

  socket.on('kot.recalled', (payload: KotUpdatedRealtimePayload) => {
    handleSeq(payload);
    options.onKotRecalled?.(payload);
  });

  socket.on('order.updated', (payload: OrderUpdatedRealtimePayload) => {
    handleSeq(payload);
    options.onOrderUpdated?.(payload);
  });

  socket.on('order.ready', (payload: OrderReadyRealtimePayload) => {
    handleSeq(payload);
    options.onOrderReady?.(payload);
  });

  socket.on('print.failed', (payload: PrintFailedRealtimePayload) => {
    handleSeq(payload);
    options.onPrintFailed?.(payload);
  });

  return () => {
    disposed = true;
    socket.disconnect();
  };
}
