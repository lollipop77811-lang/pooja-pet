import type { PosMenuResponse } from '@restaurant-saas/shared-types';

const DB_NAME = 'pooja-pos-db';
const STORE_NAME = 'pos_menus';
const DB_VERSION = 1;

export interface CachedPosMenu {
  key: string;
  outletId: string;
  channelCode: string;
  menu: PosMenuResponse;
  cachedAt: string;
}

function makeKey(outletId: string, channelCode: string): string {
  return `${outletId}:${channelCode.trim().toUpperCase()}`;
}

function openMenuDb(idb: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = idb.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function readCachedMenu(
  outletId: string,
  channelCode: string,
  idb: IDBFactory | undefined = typeof indexedDB !== 'undefined' ? indexedDB : undefined,
): Promise<CachedPosMenu | null> {
  if (!idb) return null;
  const db = await openMenuDb(idb);
  try {
    return await new Promise<CachedPosMenu | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(makeKey(outletId, channelCode));
      req.onsuccess = () => resolve((req.result as CachedPosMenu | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed'));
    });
  } finally {
    db.close();
  }
}

export async function writeCachedMenu(
  outletId: string,
  channelCode: string,
  menu: PosMenuResponse,
  idb: IDBFactory | undefined = typeof indexedDB !== 'undefined' ? indexedDB : undefined,
): Promise<CachedPosMenu> {
  const entry: CachedPosMenu = {
    key: makeKey(outletId, channelCode),
    outletId,
    channelCode: channelCode.trim().toUpperCase(),
    menu,
    cachedAt: new Date().toISOString(),
  };
  if (!idb) return entry;

  const db = await openMenuDb(idb);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(entry);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error ?? new Error('IndexedDB write failed'));
    });
    return entry;
  } finally {
    db.close();
  }
}
