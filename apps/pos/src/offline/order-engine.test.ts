import fs from 'fs';
import path from 'path';
import type { GstScheme } from '@restaurant-saas/pricing';
import type {
  BillDiscountInput,
  PosMenuResponse,
  SyncBatchResponse,
} from '@restaurant-saas/shared-types';
import { describe, expect, it } from 'vitest';
import {
  enqueueOfflineCommand,
  getQueuedCommands,
  getUnsyncedCount,
} from './command-queue.ts';
import {
  clearAllOfflinePinVerifiers,
  saveOfflinePinVerifier,
  verifyOfflinePin,
} from './offline-auth.ts';
import { OFFLINE_STORES, idbGetAll } from './offline-db.ts';
import {
  applyOfflineCommand,
  formatDeviceInvoiceNumber,
  type LocalOrderEngineState,
  type LocalOutletSettings,
} from './order-engine.ts';
import { runSyncCycle } from './sync-worker.ts';

function createMockIdbFactory(): IDBFactory {
  const stores = new Map<string, Map<string, unknown>>();
  const keyPaths: Record<string, string> = {
    menu_snapshot: 'key',
    settings: 'key',
    tables: 'id',
    open_orders: 'id',
    issued_bills: 'id',
    command_queue: 'clientId',
    sync_log: 'id',
  };

  const makeReq = <T>(exec: () => T): IDBRequest<T> => {
    const req: Record<string, unknown> = {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
    };
    queueMicrotask(() => {
      try {
        req.result = exec();
        (req.onsuccess as ((ev: Event) => void) | null)?.(new Event('success'));
      } catch (err) {
        req.error = err;
        (req.onerror as ((ev: Event) => void) | null)?.(new Event('error'));
      }
    });
    return req as unknown as IDBRequest<T>;
  };

  return {
    open: () => {
      const openReq: Record<string, unknown> = {
        result: undefined,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      const db = {
        objectStoreNames: {
          contains: (name: string) => stores.has(name),
        },
        createObjectStore: (name: string) => {
          const map = new Map<string, unknown>();
          stores.set(name, map);
          return {} as IDBObjectStore;
        },
        transaction: (name: string) => {
          const map = stores.get(name) ?? new Map<string, unknown>();
          stores.set(name, map);
          const kp = keyPaths[name] ?? 'id';
          return {
            objectStore: () => ({
              get: (key: string) => makeReq(() => map.get(key)),
              getAll: () => makeReq(() => Array.from(map.values())),
              put: (val: Record<string, unknown>) =>
                makeReq(() => {
                  const key = String(val[kp]);
                  map.set(key, val);
                  return key;
                }),
              delete: (key: string) =>
                makeReq(() => {
                  map.delete(key);
                  return undefined;
                }),
              clear: () =>
                makeReq(() => {
                  map.clear();
                  return undefined;
                }),
            }),
          } as unknown as IDBTransaction;
        },
        close: () => {},
      };
      openReq.result = db;
      queueMicrotask(() => {
        (openReq.onupgradeneeded as ((ev: Event) => void) | null)?.(new Event('upgradeneeded'));
        (openReq.onsuccess as ((ev: Event) => void) | null)?.(new Event('success'));
      });
      return openReq as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
}

function parseSimpleCsv(filePath: string): Array<Record<string, string>> {
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  const lines = raw.split(/\r?\n/);
  const headers = lines[0]!.split(',').map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const cols = line.split(',');
    const row: Record<string, string> = {};
    headers.forEach((h, i) => {
      row[h] = (cols[i] ?? '').trim();
    });
    return row;
  });
}

function parseDiscountSpec(raw: string): BillDiscountInput | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '0') return null;
  if (trimmed.endsWith('%')) {
    return { type: 'PERCENT', value: Math.round(Number(trimmed.slice(0, -1)) * 100) };
  }
  return { type: 'AMOUNT', value: Number.parseInt(trimmed, 10) };
}

describe('Offline POS Order Engine, Golden Cases, Auth & Sync Worker', () => {
  it('matches Stage 3 golden billing cases (ORD-001..ORD-020) to the exact paisa', () => {
    const goldenDir = path.resolve(process.cwd(), '../api/test/golden');
    const orderRows = parseSimpleCsv(path.join(goldenDir, 'orders.csv'));
    const expectedRows = parseSimpleCsv(path.join(goldenDir, 'expected.csv'));
    const expectedByRef = new Map(expectedRows.map((r) => [r.order_ref!, r]));

    const grouped = new Map<string, Array<Record<string, string>>>();
    for (const row of orderRows) {
      const ref = row.order_ref!;
      const arr = grouped.get(ref) ?? [];
      arr.push(row);
      grouped.set(ref, arr);
    }

    for (const [orderRef, lines] of grouped.entries()) {
      const first = lines[0]!;
      const menuItems: PosMenuResponse['items'] = [];
      const addons: Array<{
        id: string;
        name: string;
        pricePaise: number;
        foodType: 'VEG' | 'NON_VEG' | 'EGG';
      }> = [];
      const itemInputs: Array<Record<string, unknown>> = [];

      lines.forEach((row, idx) => {
        const itemId = `item-${orderRef}-${idx}`;
        const variantId = `var-${orderRef}-${idx}`;
        const addonPrice = Number.parseInt(row.addons_paise || '0', 10);
        const addonIds: string[] = [];
        if (addonPrice > 0) {
          const addonId = `addon-${orderRef}-${idx}`;
          addons.push({ id: addonId, name: 'Extra', pricePaise: addonPrice, foodType: 'VEG' });
          addonIds.push(addonId);
        }
        menuItems.push({
          id: itemId,
          categoryId: 'cat-1',
          name: row.item!,
          description: null,
          foodType: 'VEG',
          imageUrl: null,
          sortOrder: idx + 1,
          isAvailable: true,
          taxRateBp: Number.parseInt(row.tax_rate_bp || '0', 10),
          variants: [
            {
              id: variantId,
              name: row.variant!,
              pricePaise: Number.parseInt(row.unit_price_paise || '0', 10),
            },
          ],
          addonGroupIds: addons.length > 0 ? ['grp-1'] : [],
        });

        itemInputs.push({
          clientId: `line-${orderRef}-${idx}`,
          variantId,
          qty: Number.parseInt(row.qty || '1', 10),
          addonIds,
        });
      });

      const menu: PosMenuResponse = {
        menuVersion: 1,
        generatedAt: '2026-12-09T07:00:00.000Z',
        categories: [{ id: 'cat-1', name: 'All', sortOrder: 1 }],
        items: menuItems,
        addonGroups:
          addons.length > 0
            ? [{ id: 'grp-1', name: 'Addons', minSelect: 0, maxSelect: 5, addons }]
            : [],
        settings: { pricesIncludeGst: first.prices_include_gst === 'TRUE' },
      };

      const scBp = Number.parseInt(first.service_charge_bp || '0', 10);
      const settings: LocalOutletSettings = {
        pricesIncludeGst: first.prices_include_gst === 'TRUE',
        gstScheme: (first.gst_scheme?.toUpperCase() || 'REGULAR') as GstScheme,
        roundOff: first.round_off !== 'none',
        serviceCharge: {
          enabled: scBp > 0,
          rateBp: scBp,
          taxRateBp: 0,
        },
        maxCashierDiscountPercentBp: 5000,
      };

      let state: LocalOrderEngineState = {
        orders: [],
        bills: [],
        tables: [],
        device: {
          deviceId: 'dev-1',
          outletId: 'out-1',
          outletCode: 'TEST01',
          deviceCode: '01',
          invoiceSeries: 'TS01',
          deviceCredential: 'secret',
          invoicePrefix: 'TS',
          localOrderSeq: 0,
          lastInvoiceNoByFy: {},
        },
      };

      const createdAt = '2026-12-09T07:10:00.000Z';
      const orderClientId = `order-${orderRef}`;
      state = applyOfflineCommand(
        state,
        {
          clientId: orderClientId,
          type: 'CREATE_ORDER',
          createdAt,
          menuVersion: 1,
          payload: {
            orderType: 'DINE_IN',
            channelCode: 'DINE_IN',
            items: itemInputs,
          },
        },
        menu,
        settings,
      ).state;

      // Apply line discounts if present
      lines.forEach((row, idx) => {
        const lineDisc = parseDiscountSpec(row.line_discount || '0');
        if (lineDisc) {
          state = applyOfflineCommand(
            state,
            {
              clientId: `ldisc-${orderRef}-${idx}`,
              type: 'APPLY_DISCOUNT',
              createdAt,
              menuVersion: 1,
              payload: {
                orderClientId,
                itemId: `line-${orderRef}-${idx}`,
                discountType: lineDisc.type,
                value: lineDisc.value,
              },
            },
            menu,
            settings,
          ).state;
        }
      });

      // Apply order discount if present
      const orderDisc = parseDiscountSpec(first.order_discount || '0');
      if (orderDisc) {
        state = applyOfflineCommand(
          state,
          {
            clientId: `odisc-${orderRef}`,
            type: 'APPLY_DISCOUNT',
            createdAt,
            menuVersion: 1,
            payload: {
              orderClientId,
              discountType: orderDisc.type,
              value: orderDisc.value,
            },
          },
          menu,
          settings,
        ).state;
      }

      const issued = applyOfflineCommand(
        state,
        {
          clientId: `inv-${orderRef}`,
          type: 'ISSUE_INVOICE',
          createdAt,
          menuVersion: 1,
          payload: { orderClientId },
        },
        menu,
        settings,
      );

      const totals = issued.order!.totals!;
      const exp = expectedByRef.get(orderRef)!;

      expect(totals.taxablePaise, `${orderRef} taxablePaise`).toBe(
        Number.parseInt(exp.expected_taxable_paise!, 10),
      );
      expect(totals.cgstPaise, `${orderRef} cgstPaise`).toBe(
        Number.parseInt(exp.expected_cgst_paise!, 10),
      );
      expect(totals.sgstPaise, `${orderRef} sgstPaise`).toBe(
        Number.parseInt(exp.expected_sgst_paise!, 10),
      );
      expect(totals.serviceChargePaise, `${orderRef} serviceChargePaise`).toBe(
        Number.parseInt(exp.expected_service_charge_paise!, 10),
      );
      expect(totals.roundOffPaise, `${orderRef} roundOffPaise`).toBe(
        Number.parseInt(exp.expected_round_off_paise!, 10),
      );
      expect(totals.grandTotalPaise, `${orderRef} grandTotalPaise`).toBe(
        Number.parseInt(exp.expected_grand_total_paise!, 10),
      );
      expect(issued.invoice!.invoiceNumber).toBe('TS01/26-27/00001');
      expect(issued.invoice!.invoiceNumber.length).toBeLessThanOrEqual(16);
    }
  });

  it('enforces Rule 60 (no sent-item void or over-limit discount offline) & Rule 61 invoice formatting', () => {
    expect(
      formatDeviceInvoiceNumber({
        invoicePrefix: 'RS',
        deviceCode: 'A2',
        financialYear: '2026-27',
        sequenceNo: 42,
      }),
    ).toBe('RSA2/26-27/00042');

    const menu: PosMenuResponse = {
      menuVersion: 2,
      generatedAt: '2026-12-09T07:00:00.000Z',
      categories: [{ id: 'c1', name: 'Food', sortOrder: 1 }],
      items: [
        {
          id: 'i1',
          categoryId: 'c1',
          name: 'Dosa',
          description: null,
          foodType: 'VEG',
          imageUrl: null,
          sortOrder: 1,
          isAvailable: true,
          taxRateBp: 500,
          variants: [{ id: 'v1', name: 'Plain', pricePaise: 10000 }],
          addonGroupIds: [],
        },
      ],
      addonGroups: [],
      settings: { pricesIncludeGst: false },
    };

    let state: LocalOrderEngineState = {
      orders: [],
      bills: [],
      tables: [],
      device: {
        deviceId: 'd1',
        outletId: 'o1',
        outletCode: 'REST01',
        deviceCode: '01',
        invoiceSeries: 'RS01',
        deviceCredential: 'cred',
        invoicePrefix: 'RS',
        localOrderSeq: 0,
        lastInvoiceNoByFy: {},
      },
    };

    const t = '2026-12-09T07:00:00.000Z';
    state = applyOfflineCommand(
      state,
      {
        clientId: 'ord-1',
        type: 'CREATE_ORDER',
        createdAt: t,
        menuVersion: 2,
        payload: {
          orderType: 'TAKEAWAY',
          channelCode: 'TAKEAWAY',
          items: [{ clientId: 'item-1', variantId: 'v1', qty: 1 }],
        },
      },
      menu,
    ).state;

    // Send KOT marks item as sent
    const kotRes = applyOfflineCommand(
      state,
      {
        clientId: 'kot-1',
        type: 'SEND_KOT',
        createdAt: t,
        menuVersion: 2,
        payload: { orderClientId: 'ord-1' },
      },
      menu,
    );
    state = kotRes.state;
    expect(kotRes.kotItems).toHaveLength(1);

    // Voiding sent item offline is refused (Rule 60)
    expect(() =>
      applyOfflineCommand(
        state,
        {
          clientId: 'void-1',
          type: 'VOID_UNSENT_ITEM',
          createdAt: t,
          menuVersion: 2,
          payload: { orderClientId: 'ord-1', itemId: 'item-1' },
        },
        menu,
      ),
    ).toThrow(/manager approval/i);

    // Over-limit discount offline is refused (Rule 60)
    expect(() =>
      applyOfflineCommand(
        state,
        {
          clientId: 'disc-1',
          type: 'APPLY_DISCOUNT',
          createdAt: t,
          menuVersion: 2,
          payload: { orderClientId: 'ord-1', discountType: 'PERCENT', value: 2500 },
        },
        menu,
        { maxCashierDiscountPercentBp: 1000 },
      ),
    ).toThrow(/offline limit/i);
  });

  it('queues commands in IndexedDB, stops on REJECTED -> NEEDS_ATTENTION, and enforces offline PBKDF2 24h lock screen', async () => {
    const idb = createMockIdbFactory();
    const menu: PosMenuResponse = {
      menuVersion: 5,
      generatedAt: '2026-12-09T07:00:00.000Z',
      categories: [{ id: 'c1', name: 'Food', sortOrder: 1 }],
      items: [
        {
          id: 'i1',
          categoryId: 'c1',
          name: 'Chai',
          description: null,
          foodType: 'VEG',
          imageUrl: null,
          sortOrder: 1,
          isAvailable: true,
          taxRateBp: 500,
          variants: [{ id: 'v1', name: 'Regular', pricePaise: 2000 }],
          addonGroupIds: [],
        },
      ],
      addonGroups: [],
      settings: { pricesIncludeGst: false },
    };

    await enqueueOfflineCommand(
      {
        clientId: 'c-1',
        type: 'CREATE_ORDER',
        payload: {
          orderType: 'TAKEAWAY',
          channelCode: 'TAKEAWAY',
          items: [{ clientId: 'it-1', variantId: 'v1', qty: 1 }],
        },
        menu,
        outletId: 'out-1',
        outletCode: 'REST01',
      },
      idb,
    );
    await enqueueOfflineCommand(
      {
        clientId: 'c-2',
        type: 'ISSUE_INVOICE',
        payload: { orderClientId: 'c-1' },
        menu,
        outletId: 'out-1',
        outletCode: 'REST01',
      },
      idb,
    );

    expect(await getUnsyncedCount(idb)).toBe(2);

    // Sync worker: first succeeds, second rejected -> stops and marks NEEDS_ATTENTION
    let refreshed = false;
    const outcome = await runSyncCycle(
      {
        deviceId: 'local-out-1',
        outletId: 'out-1',
        sendBatch: async () =>
          ({
            deviceId: 'local-out-1',
            receivedAt: new Date().toISOString(),
            results: [
              { clientId: 'c-1', type: 'CREATE_ORDER', status: 'APPLIED', orderId: 'srv-1' },
              {
                clientId: 'c-2',
                type: 'ISSUE_INVOICE',
                status: 'REJECTED',
                reason: 'Invoice sequence gap',
              },
            ],
          }) satisfies SyncBatchResponse,
        refreshFromServer: async () => {
          refreshed = true;
          return { orders: [], tables: [] };
        },
      },
      idb,
    );

    expect(outcome.syncedCount).toBe(1);
    expect(outcome.rejectedCommand?.status).toBe('NEEDS_ATTENTION');
    expect(refreshed).toBe(true);

    const remaining = await getQueuedCommands(idb);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.status).toBe('NEEDS_ATTENTION');

    const logs = await idbGetAll(OFFLINE_STORES.SYNC_LOG, idb);
    expect(logs.length).toBeGreaterThanOrEqual(4);

    // Offline PBKDF2 lock-screen test
    const now = Date.now();
    await saveOfflinePinVerifier(
      {
        outletCode: 'REST01',
        username: 'cashier1',
        pin: '2580',
        me: {
          user: {
            id: 'u1',
            tenantId: 't1',
            name: 'Cashier 1',
            phone: null,
            email: null,
            username: 'cashier1',
            status: 'ACTIVE',
          },
          role: { id: 'r1', name: 'Cashier', isSystem: true, tenantId: 't1' },
          permissions: ['order.create'],
          outlets: [],
        },
        outlet: {
          id: 'out-1',
          tenantId: 't1',
          name: 'Main',
          code: 'REST01',
          businessType: 'RESTAURANT',
          gstin: null,
          address: null,
          settings: {},
          modules: { tables: true, kds: false, aggregators: false, dineIn: true },
        },
        nowMs: now,
      },
      idb,
    );

    const validUnlock = await verifyOfflinePin(
      { outletCode: 'REST01', username: 'cashier1', pin: '2580', nowMs: now + 60_000 },
      idb,
    );
    expect(validUnlock.ok).toBe(true);

    const wrongPin = await verifyOfflinePin(
      { outletCode: 'REST01', username: 'cashier1', pin: '0000', nowMs: now + 60_000 },
      idb,
    );
    expect(wrongPin.ok).toBe(false);

    const expired = await verifyOfflinePin(
      {
        outletCode: 'REST01',
        username: 'cashier1',
        pin: '2580',
        nowMs: now + 25 * 60 * 60 * 1000,
      },
      idb,
    );
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.reason).toBe('EXPIRED');

    const uncached = await verifyOfflinePin(
      { outletCode: 'REST01', username: 'new_cashier', pin: '1234', nowMs: now },
      idb,
    );
    expect(uncached.ok).toBe(false);
    if (!uncached.ok) expect(uncached.reason).toBe('NOT_CACHED');

    await clearAllOfflinePinVerifiers(idb);
    const afterDayClose = await verifyOfflinePin(
      { outletCode: 'REST01', username: 'cashier1', pin: '2580', nowMs: now + 60_000 },
      idb,
    );
    expect(afterDayClose.ok).toBe(false);
  });
});
