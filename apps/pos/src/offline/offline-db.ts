import type {
  InvoiceSummary,
  PosMenuResponse,
  PosOrderSummary,
  SyncCommandType,
  TableStatusItem,
} from '@restaurant-saas/shared-types';

const OFFLINE_DB_NAME = 'pooja-pos-offline-db';
const OFFLINE_DB_VERSION = 1;

export const OFFLINE_STORES = {
  MENU_SNAPSHOT: 'menu_snapshot',
  SETTINGS: 'settings',
  TABLES: 'tables',
  OPEN_ORDERS: 'open_orders',
  ISSUED_BILLS: 'issued_bills',
  COMMAND_QUEUE: 'command_queue',
  SYNC_LOG: 'sync_log',
} as const;

export type OfflineStoreName = (typeof OFFLINE_STORES)[keyof typeof OFFLINE_STORES];

export interface MenuSnapshotRecord {
  key: string; // `${outletId}:${channelCode}`
  outletId: string;
  channelCode: string;
  menu: PosMenuResponse;
  cachedAt: string;
}

export interface SettingsRecord {
  key: string;
  value: unknown;
  updatedAt: string;
}

export interface DeviceConfig {
  deviceId: string;
  outletId: string;
  outletCode: string;
  deviceCode: string;
  invoiceSeries: string;
  deviceCredential: string;
  invoicePrefix: string;
  localOrderSeq: number;
  lastInvoiceNoByFy: Record<string, number>;
}

export type QueuedCommandStatus = 'PENDING' | 'NEEDS_ATTENTION';

export interface QueuedCommandRecord {
  clientId: string;
  seq: number;
  deviceId: string;
  outletId: string;
  type: SyncCommandType;
  createdAt: string;
  menuVersion: number;
  payload: Record<string, unknown>;
  status: QueuedCommandStatus;
  attempts: number;
  nextRetryAt: number;
  lastError: string | null;
}

export interface IssuedBillRecord extends InvoiceSummary {
  orderClientId?: string;
  totals?: unknown;
  isFlagged?: boolean;
  offlineIssued?: boolean;
}

export interface SyncLogRecord {
  id: string;
  at: string;
  clientId?: string;
  type?: string;
  outcome: 'SYNCED' | 'FLAGGED' | 'REJECTED' | 'ERROR' | 'INFO';
  message: string;
}

function getDefaultIdb(): IDBFactory | undefined {
  return typeof indexedDB !== 'undefined' ? indexedDB : undefined;
}

export function openOfflineDb(
  idb: IDBFactory | undefined = getDefaultIdb(),
): Promise<IDBDatabase> {
  if (!idb) {
    return Promise.reject(new Error('IndexedDB is not available'));
  }
  return new Promise((resolve, reject) => {
    const req = idb.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OFFLINE_STORES.MENU_SNAPSHOT)) {
        db.createObjectStore(OFFLINE_STORES.MENU_SNAPSHOT, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(OFFLINE_STORES.SETTINGS)) {
        db.createObjectStore(OFFLINE_STORES.SETTINGS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(OFFLINE_STORES.TABLES)) {
        db.createObjectStore(OFFLINE_STORES.TABLES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(OFFLINE_STORES.OPEN_ORDERS)) {
        db.createObjectStore(OFFLINE_STORES.OPEN_ORDERS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(OFFLINE_STORES.ISSUED_BILLS)) {
        db.createObjectStore(OFFLINE_STORES.ISSUED_BILLS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(OFFLINE_STORES.COMMAND_QUEUE)) {
        db.createObjectStore(OFFLINE_STORES.COMMAND_QUEUE, { keyPath: 'clientId' });
      }
      if (!db.objectStoreNames.contains(OFFLINE_STORES.SYNC_LOG)) {
        db.createObjectStore(OFFLINE_STORES.SYNC_LOG, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open offline IndexedDB'));
  });
}

async function withStore<T>(
  storeName: OfflineStoreName,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
  idb?: IDBFactory,
): Promise<T> {
  const db = await openOfflineDb(idb);
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const req = fn(store);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error(`IndexedDB ${mode} failed`));
    });
  } finally {
    db.close();
  }
}

export async function idbGet<T>(
  storeName: OfflineStoreName,
  key: string,
  idb?: IDBFactory,
): Promise<T | null> {
  if (!getDefaultIdb() && !idb) return null;
  const result = await withStore<T | undefined>(storeName, 'readonly', (s) => s.get(key), idb);
  return result ?? null;
}

export async function idbGetAll<T>(
  storeName: OfflineStoreName,
  idb?: IDBFactory,
): Promise<T[]> {
  if (!getDefaultIdb() && !idb) return [];
  const result = await withStore<T[]>(storeName, 'readonly', (s) => s.getAll(), idb);
  return Array.isArray(result) ? result : [];
}

export async function idbPut<T>(
  storeName: OfflineStoreName,
  value: T,
  idb?: IDBFactory,
): Promise<void> {
  if (!getDefaultIdb() && !idb) return;
  await withStore(storeName, 'readwrite', (s) => s.put(value), idb);
}

export async function idbDelete(
  storeName: OfflineStoreName,
  key: string,
  idb?: IDBFactory,
): Promise<void> {
  if (!getDefaultIdb() && !idb) return;
  await withStore(storeName, 'readwrite', (s) => s.delete(key), idb);
}

export async function idbClear(
  storeName: OfflineStoreName,
  idb?: IDBFactory,
): Promise<void> {
  if (!getDefaultIdb() && !idb) return;
  await withStore(storeName, 'readwrite', (s) => s.clear(), idb);
}

export async function getSetting<T>(key: string, idb?: IDBFactory): Promise<T | null> {
  const row = await idbGet<SettingsRecord>(OFFLINE_STORES.SETTINGS, key, idb);
  return row ? (row.value as T) : null;
}

export async function setSetting<T>(key: string, value: T, idb?: IDBFactory): Promise<void> {
  await idbPut<SettingsRecord>(
    OFFLINE_STORES.SETTINGS,
    { key, value, updatedAt: new Date().toISOString() },
    idb,
  );
}

export async function deleteSetting(key: string, idb?: IDBFactory): Promise<void> {
  await idbDelete(OFFLINE_STORES.SETTINGS, key, idb);
}

export async function replaceOpenOrders(
  orders: PosOrderSummary[],
  idb?: IDBFactory,
): Promise<void> {
  await idbClear(OFFLINE_STORES.OPEN_ORDERS, idb);
  for (const order of orders) {
    await idbPut(OFFLINE_STORES.OPEN_ORDERS, order, idb);
  }
}

export async function replaceTables(
  tables: TableStatusItem[],
  idb?: IDBFactory,
): Promise<void> {
  await idbClear(OFFLINE_STORES.TABLES, idb);
  for (const table of tables) {
    await idbPut(OFFLINE_STORES.TABLES, table, idb);
  }
}

export async function appendSyncLog(
  entry: Omit<SyncLogRecord, 'id' | 'at'>,
  idb?: IDBFactory,
): Promise<SyncLogRecord> {
  const rec: SyncLogRecord = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at: new Date().toISOString(),
    ...entry,
  };
  await idbPut(OFFLINE_STORES.SYNC_LOG, rec, idb);
  return rec;
}

export interface PersistentStorageResult {
  supported: boolean;
  persisted: boolean;
}

export async function requestPersistentStorage(): Promise<PersistentStorageResult> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.persist !== 'function'
  ) {
    return { supported: false, persisted: false };
  }
  try {
    const already =
      typeof navigator.storage.persisted === 'function'
        ? await navigator.storage.persisted()
        : false;
    if (already) {
      await setSetting('storage_persisted', true);
      return { supported: true, persisted: true };
    }
    const granted = await navigator.storage.persist();
    await setSetting('storage_persisted', granted);
    return { supported: true, persisted: granted };
  } catch {
    return { supported: true, persisted: false };
  }
}
