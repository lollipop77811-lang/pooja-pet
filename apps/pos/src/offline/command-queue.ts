import type {
  OrderItemSummary,
  PosMenuResponse,
  PosOrderSummary,
  SyncCommandPayloadItem,
  SyncCommandType,
  TableStatusItem,
} from '@restaurant-saas/shared-types';
import {
  appendSyncLog,
  type DeviceConfig,
  getSetting,
  idbDelete,
  idbGetAll,
  idbPut,
  type IssuedBillRecord,
  OFFLINE_STORES,
  type QueuedCommandRecord,
  replaceOpenOrders,
  replaceTables,
  setSetting,
} from './offline-db.ts';
import { applyOfflineCommand, type LocalOutletSettings } from './order-engine.ts';

const DEVICE_CONFIG_KEY = 'device_config';
const QUEUE_SEQ_KEY = 'command_queue_seq';

export async function getDeviceConfig(idb?: IDBFactory): Promise<DeviceConfig | null> {
  return getSetting<DeviceConfig>(DEVICE_CONFIG_KEY, idb);
}

export async function saveDeviceConfig(
  config: DeviceConfig,
  idb?: IDBFactory,
): Promise<void> {
  await setSetting(DEVICE_CONFIG_KEY, config, idb);
}

export async function ensureDeviceConfig(
  params: {
    outletId: string;
    outletCode: string;
    invoicePrefix?: string;
    deviceId?: string | null;
    deviceCode?: string;
    invoiceSeries?: string;
    deviceCredential?: string;
  },
  idb?: IDBFactory,
): Promise<DeviceConfig> {
  const existing = await getDeviceConfig(idb);
  if (existing && existing.outletId === params.outletId) {
    const updated: DeviceConfig = {
      ...existing,
      outletCode: params.outletCode,
      invoicePrefix: params.invoicePrefix ?? existing.invoicePrefix,
      deviceId: params.deviceId ?? existing.deviceId,
      deviceCode: params.deviceCode ?? existing.deviceCode,
      invoiceSeries: params.invoiceSeries ?? existing.invoiceSeries,
      deviceCredential: params.deviceCredential ?? existing.deviceCredential,
    };
    await saveDeviceConfig(updated, idb);
    return updated;
  }

  const prefix = (params.invoicePrefix ?? params.outletCode.slice(0, 2)).toUpperCase();
  const deviceCode = params.deviceCode ?? '01';
  const fresh: DeviceConfig = {
    deviceId: params.deviceId ?? `local-${params.outletId.slice(0, 8)}`,
    outletId: params.outletId,
    outletCode: params.outletCode,
    deviceCode,
    invoiceSeries: params.invoiceSeries ?? `${prefix}${deviceCode}`,
    deviceCredential: params.deviceCredential ?? '',
    invoicePrefix: prefix,
    localOrderSeq: 0,
    lastInvoiceNoByFy: {},
  };
  await saveDeviceConfig(fresh, idb);
  return fresh;
}

export async function getQueuedCommands(
  idb?: IDBFactory,
): Promise<QueuedCommandRecord[]> {
  const items = await idbGetAll<QueuedCommandRecord>(OFFLINE_STORES.COMMAND_QUEUE, idb);
  return items.sort((a, b) => a.seq - b.seq);
}

export async function getUnsyncedCount(idb?: IDBFactory): Promise<number> {
  const items = await idbGetAll<QueuedCommandRecord>(OFFLINE_STORES.COMMAND_QUEUE, idb);
  return items.length;
}

export async function enqueueOfflineCommand(
  params: {
    clientId?: string;
    type: SyncCommandType;
    payload: Record<string, unknown>;
    menu: PosMenuResponse;
    settings?: LocalOutletSettings | null;
    outletId: string;
    outletCode: string;
  },
  idb?: IDBFactory,
): Promise<{
  command: QueuedCommandRecord;
  order?: PosOrderSummary;
  invoice?: IssuedBillRecord;
  kotItems?: OrderItemSummary[];
}> {
  const clientId = params.clientId ?? crypto.randomUUID();
  const createdAt = new Date().toISOString();

  const [orders, bills, tables, device] = await Promise.all([
    idbGetAll<PosOrderSummary>(OFFLINE_STORES.OPEN_ORDERS, idb),
    idbGetAll<IssuedBillRecord>(OFFLINE_STORES.ISSUED_BILLS, idb),
    idbGetAll<TableStatusItem>(OFFLINE_STORES.TABLES, idb),
    ensureDeviceConfig(
      {
        outletId: params.outletId,
        outletCode: params.outletCode,
        invoicePrefix: params.settings?.invoicePrefix,
      },
      idb,
    ),
  ]);

  const cmdItem: SyncCommandPayloadItem = {
    clientId,
    type: params.type,
    createdAt,
    menuVersion: params.menu.menuVersion,
    payload: params.payload,
  };

  const result = applyOfflineCommand(
    { orders, bills, tables, device },
    cmdItem,
    params.menu,
    params.settings,
  );

  // Persist updated local state
  await replaceOpenOrders(result.state.orders, idb);
  await replaceTables(result.state.tables, idb);
  for (const bill of result.state.bills) {
    await idbPut(OFFLINE_STORES.ISSUED_BILLS, bill, idb);
  }
  await saveDeviceConfig(result.state.device, idb);

  const enrichedPayload = { ...params.payload };
  if (params.type === 'ISSUE_INVOICE' && result.invoice) {
    enrichedPayload.invoiceNumber = result.invoice.invoiceNumber;
    enrichedPayload.deviceTotals = result.invoice.totals;
  }

  const prevSeq = (await getSetting<number>(QUEUE_SEQ_KEY, idb)) ?? 0;
  const nextSeq = prevSeq + 1;
  await setSetting(QUEUE_SEQ_KEY, nextSeq, idb);

  const queued: QueuedCommandRecord = {
    clientId,
    seq: nextSeq,
    deviceId: result.state.device.deviceId,
    outletId: params.outletId,
    type: params.type,
    createdAt,
    menuVersion: params.menu.menuVersion,
    payload: enrichedPayload,
    status: 'PENDING',
    attempts: 0,
    nextRetryAt: 0,
    lastError: null,
  };
  await idbPut(OFFLINE_STORES.COMMAND_QUEUE, queued, idb);
  await appendSyncLog(
    {
      clientId,
      type: params.type,
      outcome: 'INFO',
      message: `Queued ${params.type} offline (#${nextSeq})`,
    },
    idb,
  );

  return {
    command: queued,
    order: result.order,
    invoice: result.invoice,
    kotItems: result.kotItems,
  };
}

export async function retryNeedsAttentionCommand(
  clientId: string,
  idb?: IDBFactory,
): Promise<void> {
  const all = await getQueuedCommands(idb);
  const target = all.find((c) => c.clientId === clientId);
  if (!target) return;
  await idbPut(
    OFFLINE_STORES.COMMAND_QUEUE,
    { ...target, status: 'PENDING', attempts: 0, nextRetryAt: 0, lastError: null },
    idb,
  );
}

export async function dismissNeedsAttentionCommand(
  clientId: string,
  idb?: IDBFactory,
): Promise<void> {
  await idbDelete(OFFLINE_STORES.COMMAND_QUEUE, clientId, idb);
  await appendSyncLog(
    {
      clientId,
      outcome: 'INFO',
      message: `Manager dismissed needs-attention command ${clientId}`,
    },
    idb,
  );
}
