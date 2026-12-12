import type {
  PosOrderSummary,
  SyncBatchResponse,
  SyncCommandPayloadItem,
  TableStatusItem,
} from '@restaurant-saas/shared-types';
import { getQueuedCommands } from './command-queue.ts';
import {
  appendSyncLog,
  idbDelete,
  idbPut,
  OFFLINE_STORES,
  type QueuedCommandRecord,
  replaceOpenOrders,
  replaceTables,
  setSetting,
} from './offline-db.ts';

const SYNC_BATCH_SIZE = 10;
const BASE_BACKOFF_MS = 2_000;
const MAX_BACKOFF_MS = 60_000;

export interface SyncCycleDeps {
  deviceId: string;
  outletId: string;
  sendBatch: (body: {
    deviceId: string;
    commands: SyncCommandPayloadItem[];
  }) => Promise<SyncBatchResponse>;
  refreshFromServer: (outletId: string) => Promise<{
    orders: PosOrderSummary[];
    tables: TableStatusItem[];
  }>;
  onProgress?: (current: number, total: number) => void;
}

export interface SyncCycleOutcome {
  syncedCount: number;
  flaggedCount: number;
  rejectedCommand: QueuedCommandRecord | null;
  transientError: string | null;
}

export async function runSyncCycle(
  deps: SyncCycleDeps,
  idb?: IDBFactory,
  nowMs: number = Date.now(),
): Promise<SyncCycleOutcome> {
  const queue = await getQueuedCommands(idb);
  if (queue.length === 0) {
    return { syncedCount: 0, flaggedCount: 0, rejectedCommand: null, transientError: null };
  }

  // Rule 62: stop if a prior command is already in NEEDS_ATTENTION
  const blocked = queue.find((c) => c.status === 'NEEDS_ATTENTION');
  if (blocked) {
    return {
      syncedCount: 0,
      flaggedCount: 0,
      rejectedCommand: blocked,
      transientError: null,
    };
  }

  const ready = queue.filter((c) => c.status === 'PENDING' && c.nextRetryAt <= nowMs);
  if (ready.length === 0) {
    return { syncedCount: 0, flaggedCount: 0, rejectedCommand: null, transientError: null };
  }

  let syncedCount = 0;
  let flaggedCount = 0;
  let rejectedCommand: QueuedCommandRecord | null = null;

  for (let i = 0; i < ready.length; i += SYNC_BATCH_SIZE) {
    const batch = ready.slice(i, i + SYNC_BATCH_SIZE);
    let response: SyncBatchResponse;
    try {
      response = await deps.sendBatch({
        deviceId: deps.deviceId,
        commands: batch.map((c) => ({
          clientId: c.clientId,
          type: c.type,
          createdAt: c.createdAt,
          menuVersion: c.menuVersion,
          payload: c.payload,
        })),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync network error';
      for (const cmd of batch) {
        const attempts = cmd.attempts + 1;
        const delay = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** (attempts - 1));
        await idbPut(
          OFFLINE_STORES.COMMAND_QUEUE,
          {
            ...cmd,
            attempts,
            nextRetryAt: nowMs + delay,
            lastError: msg,
          },
          idb,
        );
      }
      await appendSyncLog(
        { outcome: 'ERROR', message: `Sync batch failed (retry scheduled): ${msg}` },
        idb,
      );
      return { syncedCount, flaggedCount, rejectedCommand: null, transientError: msg };
    }

    for (let idx = 0; idx < response.results.length; idx++) {
      const res = response.results[idx]!;
      const cmd = batch.find((c) => c.clientId === res.clientId) ?? batch[idx];
      if (!cmd) continue;

      if (res.status === 'APPLIED' || res.status === 'ALREADY_APPLIED') {
        await idbDelete(OFFLINE_STORES.COMMAND_QUEUE, cmd.clientId, idb);
        syncedCount += 1;
        deps.onProgress?.(syncedCount + flaggedCount, ready.length);
        await appendSyncLog(
          {
            clientId: cmd.clientId,
            type: cmd.type,
            outcome: 'SYNCED',
            message: `${cmd.type} ${res.status.toLowerCase()}${res.invoiceNumber ? ` (${res.invoiceNumber})` : ''}`,
          },
          idb,
        );
      } else if (res.status === 'FLAGGED') {
        await idbDelete(OFFLINE_STORES.COMMAND_QUEUE, cmd.clientId, idb);
        flaggedCount += 1;
        deps.onProgress?.(syncedCount + flaggedCount, ready.length);
        await appendSyncLog(
          {
            clientId: cmd.clientId,
            type: cmd.type,
            outcome: 'FLAGGED',
            message: `${cmd.type} flagged for manager review: ${res.reason ?? 'review required'}`,
          },
          idb,
        );
      } else if (res.status === 'REJECTED') {
        const updated: QueuedCommandRecord = {
          ...cmd,
          status: 'NEEDS_ATTENTION',
          attempts: cmd.attempts + 1,
          lastError: res.reason ?? 'Rejected by server',
        };
        await idbPut(OFFLINE_STORES.COMMAND_QUEUE, updated, idb);
        await appendSyncLog(
          {
            clientId: cmd.clientId,
            type: cmd.type,
            outcome: 'REJECTED',
            message: `${cmd.type} rejected: ${updated.lastError}`,
          },
          idb,
        );
        rejectedCommand = updated;
        break;
      }
    }

    if (rejectedCommand) {
      break;
    }
  }

  if (syncedCount > 0 || flaggedCount > 0) {
    await setSetting('last_successful_sync_at', new Date(nowMs).toISOString(), idb);
    try {
      const fresh = await deps.refreshFromServer(deps.outletId);
      await replaceOpenOrders(fresh.orders, idb);
      await replaceTables(fresh.tables, idb);
    } catch {
      // Refresh will retry on next online cycle
    }
  }

  return { syncedCount, flaggedCount, rejectedCommand, transientError: null };
}
