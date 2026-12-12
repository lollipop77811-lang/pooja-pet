import type { PosMenuResponse } from '@restaurant-saas/shared-types';
import {
  idbGet,
  idbPut,
  type MenuSnapshotRecord,
  OFFLINE_STORES,
} from '../offline/offline-db.ts';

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

export async function readCachedMenu(
  outletId: string,
  channelCode: string,
  idb?: IDBFactory,
): Promise<CachedPosMenu | null> {
  return idbGet<MenuSnapshotRecord>(
    OFFLINE_STORES.MENU_SNAPSHOT,
    makeKey(outletId, channelCode),
    idb,
  );
}

export async function writeCachedMenu(
  outletId: string,
  channelCode: string,
  menu: PosMenuResponse,
  idb?: IDBFactory,
): Promise<CachedPosMenu> {
  const entry: MenuSnapshotRecord = {
    key: makeKey(outletId, channelCode),
    outletId,
    channelCode: channelCode.trim().toUpperCase(),
    menu,
    cachedAt: new Date().toISOString(),
  };
  await idbPut(OFFLINE_STORES.MENU_SNAPSHOT, entry, idb);
  return entry;
}
