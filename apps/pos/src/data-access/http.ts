export type ConnectionState = 'online' | 'slow' | 'offline';

const OUTLET_CODE_STORAGE_KEY = 'pooja_pos_outlet_code';
const IDLE_TIMEOUT_STORAGE_KEY = 'pooja_pos_idle_timeout_ms';
const SLOW_THRESHOLD_MS = 2_000;

let inMemoryAccessToken: string | null = null;
let connectionState: ConnectionState =
  typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'online';

const connectionListeners = new Set<(state: ConnectionState) => void>();

export interface PosEntitlementError {
  code: string;
  message: string;
}
const entitlementErrorListeners = new Set<(err: PosEntitlementError) => void>();

export function subscribeEntitlementError(
  listener: (err: PosEntitlementError) => void,
): () => void {
  entitlementErrorListeners.add(listener);
  return () => {
    entitlementErrorListeners.delete(listener);
  };
}

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function getStoredOutletCode(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(OUTLET_CODE_STORAGE_KEY);
}

export function saveStoredOutletCode(code: string): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(OUTLET_CODE_STORAGE_KEY, code.trim().toUpperCase());
}

export function clearStoredOutletCode(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(OUTLET_CODE_STORAGE_KEY);
}

export function getIdleTimeoutMs(): number {
  const envVal = Number(import.meta.env?.VITE_IDLE_LOCK_MS);
  if (Number.isFinite(envVal) && envVal > 0) {
    return envVal;
  }
  if (typeof window !== 'undefined') {
    const stored = Number(window.localStorage.getItem(IDLE_TIMEOUT_STORAGE_KEY));
    if (Number.isFinite(stored) && stored > 0) {
      return stored;
    }
  }
  return 5 * 60 * 1000;
}

export function getConnectionState(): ConnectionState {
  return connectionState;
}

export function setConnectionState(next: ConnectionState): void {
  if (connectionState === next) return;
  connectionState = next;
  for (const listener of connectionListeners) {
    listener(next);
  }
}

export function subscribeConnection(listener: (state: ConnectionState) => void): () => void {
  connectionListeners.add(listener);
  return () => {
    connectionListeners.delete(listener);
  };
}

const HEALTH_CHECK_INTERVAL_MS = 15_000;

export async function checkServerHealth(): Promise<ConnectionState> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    setConnectionState('offline');
    return 'offline';
  }
  const startedAt = performance.now();
  try {
    const res = await fetch(`${getApiBaseUrl()}/health`, {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) {
      setConnectionState('offline');
      return 'offline';
    }
    const elapsedMs = performance.now() - startedAt;
    const next: ConnectionState = elapsedMs > SLOW_THRESHOLD_MS ? 'slow' : 'online';
    setConnectionState(next);
    return next;
  } catch {
    setConnectionState('offline');
    return 'offline';
  }
}

export function initConnectionMonitor(): () => void {
  if (typeof window === 'undefined') return () => {};

  const handleOnline = () => {
    void checkServerHealth();
  };
  const handleOffline = () => setConnectionState('offline');

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);

  void checkServerHealth();
  const intervalId = window.setInterval(() => {
    void checkServerHealth();
  }, HEALTH_CHECK_INTERVAL_MS);

  return () => {
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
    window.clearInterval(intervalId);
  };
}

export function getApiBaseUrl(): string {
  const configured = import.meta.env?.VITE_API_BASE_URL;
  if (typeof configured === 'string' && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, '');
  }
  return '/api';
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly body?: unknown,
  ) {
    super(message);
  }
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    setConnectionState('offline');
    throw new ApiError(0, 'Device is offline');
  }

  const startedAt = performance.now();
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryAccessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryAccessToken}`);
  }

  let res: Response;
  try {
    res = await fetch(`${getApiBaseUrl()}${path}`, {
      ...init,
      headers,
      credentials: 'include',
    });
  } catch (err) {
    setConnectionState('offline');
    throw new ApiError(0, err instanceof Error ? err.message : 'Network error');
  }

  const elapsedMs = performance.now() - startedAt;
  setConnectionState(elapsedMs > SLOW_THRESHOLD_MS ? 'slow' : 'online');

  if (!res.ok) {
    let parsedBody: unknown;
    let message = `Request failed (${res.status})`;
    try {
      parsedBody = await res.json();
      if (
        parsedBody &&
        typeof parsedBody === 'object' &&
        'message' in parsedBody &&
        typeof (parsedBody as { message: unknown }).message === 'string'
      ) {
        message = (parsedBody as { message: string }).message;
      }
    } catch {
      // Ignore non-JSON error bodies
    }
    if (res.status === 403 && parsedBody && typeof parsedBody === 'object') {
      const code = (parsedBody as { code?: unknown }).code;
      if (
        code === 'PLAN_LIMIT' ||
        code === 'MODULE_NOT_IN_PLAN' ||
        code === 'ACCOUNT_READ_ONLY'
      ) {
        for (const listener of entitlementErrorListeners) {
          listener({ code, message });
        }
      }
    }
    throw new ApiError(res.status, message, parsedBody);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}
