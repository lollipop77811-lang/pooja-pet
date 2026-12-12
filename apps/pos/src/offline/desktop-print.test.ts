import type {
  OutletSummary,
  PosMenuResponse,
  PosOrderSummary,
} from '@restaurant-saas/shared-types';
import { describe, expect, it } from 'vitest';
import {
  canPrintOffline,
  type PosDesktopBridge,
  printInvoiceDesktopOrFallback,
  printOfflineKotsThroughBridge,
  saveCachedPrintingMetadata,
} from './desktop-print.ts';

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
        objectStoreNames: { contains: (n: string) => stores.has(n) },
        createObjectStore: (n: string) => {
          const map = new Map<string, unknown>();
          stores.set(n, map);
          return {} as IDBObjectStore;
        },
        transaction: (n: string) => {
          const map = stores.get(n) ?? new Map<string, unknown>();
          stores.set(n, map);
          const kp = keyPaths[n] ?? 'id';
          return {
            objectStore: () => ({
              get: (k: string) => makeReq(() => map.get(k)),
              put: (v: Record<string, unknown>) =>
                makeReq(() => {
                  const key = String(v[kp]);
                  map.set(key, v);
                  return key;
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

describe('POS desktop ESC/POS bridge & offline KOT routing', () => {
  const outlet: OutletSummary = {
    id: 'out-1',
    tenantId: 'ten-1',
    name: 'Demo Kitchen',
    code: 'DK01',
    businessType: 'RESTAURANT',
    gstin: '29ABCDE1234F1Z5',
    address: 'Bengaluru',
    settings: {},
    modules: { tables: true, kds: true, aggregators: false, dineIn: true },
  };

  const order: PosOrderSummary = {
    id: 'ord-1',
    outletId: 'out-1',
    clientId: 'ord-1',
    orderNumber: 7,
    businessDate: '2026-12-09',
    orderType: 'DINE_IN',
    status: 'BILLED',
    version: 2,
    guests: 2,
    totals: {
      grossPaise: 20000,
      discountPaise: 0,
      taxablePaise: 20000,
      cgstPaise: 500,
      sgstPaise: 500,
      serviceChargePaise: 0,
      serviceChargeTaxPaise: 0,
      roundOffPaise: 0,
      grandTotalPaise: 21000,
    },
    items: [
      {
        id: 'it-1',
        clientId: 'it-1',
        menuItemId: 'menu-1',
        variantId: 'var-1',
        itemName: 'Masala Chai',
        variantName: 'Regular',
        unitPricePaise: 10000,
        addons: [],
        qty: 2,
        taxRateBp: 500,
        notes: null,
        status: 'ACTIVE',
      },
    ],
    payments: [],
    invoice: {
      id: 'inv-1',
      outletId: 'out-1',
      orderId: 'ord-1',
      documentType: 'TAX_INVOICE',
      invoiceNumber: 'DK01/26-27/00001',
      status: 'ISSUED',
      issuedAt: '2026-12-09T08:00:00.000Z',
    },
    table: { id: 't1', name: 'T1', areaId: 'a1' },
    channel: { id: 'ch1', code: 'DINE_IN', name: 'Dine In' },
  };

  it('generates ESC/POS bytes in POS and prints receipt & offline KOTs through desktop bridge', async () => {
    const idb = createMockIdbFactory();
    const sentJobs: Array<{ printerId: string; text: string }> = [];

    const mockBridge: PosDesktopBridge = {
      printEscPos: async (printerId, bytes) => {
        sentJobs.push({
          printerId,
          text: Buffer.from(bytes).toString('latin1'),
        });
        return { ok: true };
      },
      listPrinters: async () => [],
      getAppInfo: async () => ({
        platform: 'win32',
        arch: 'x64',
        version: '0.1.0',
        electronVersion: '35.1.5',
        posUrl: 'https://pos.poojapos.in',
        isPackaged: true,
      }),
    };

    await saveCachedPrintingMetadata(
      'out-1',
      {
        printers: [
          {
            id: 'bill-p1',
            name: 'Counter Printer',
            role: 'BILLING',
            connection: 'LAN',
            paperWidth: 80,
          },
        ],
        stations: [
          {
            id: 'st-hot',
            outletId: 'out-1',
            name: 'Hot Kitchen',
            isDefault: true,
            sortOrder: 1,
            archivedAt: null,
            printers: [
              {
                printer: {
                  id: 'kot-p1',
                  name: 'Kitchen Printer',
                  role: 'KOT',
                  connection: 'LAN',
                  paperWidth: 80,
                },
              },
            ],
          },
        ],
        routes: [{ categoryId: 'cat-1', itemId: null, stationId: 'st-hot' }],
      },
      idb,
    );

    const receiptResult = await printInvoiceDesktopOrFallback({
      order,
      outlet,
      isOffline: true,
      cloudPrint: async () => {
        throw new Error('Should not call cloud print when desktop bridge is present');
      },
      bridge: mockBridge,
      idb,
    });
    expect(receiptResult.mode).toBe('DESKTOP');
    expect(sentJobs).toHaveLength(1);
    expect(sentJobs[0]!.printerId).toBe('bill-p1');
    expect(sentJobs[0]!.text).toContain('DK01/26-27/00001');

    const menu: PosMenuResponse = {
      menuVersion: 1,
      generatedAt: '2026-12-09T07:00:00.000Z',
      categories: [{ id: 'cat-1', name: 'Beverages', sortOrder: 1 }],
      items: [
        {
          id: 'menu-1',
          categoryId: 'cat-1',
          name: 'Masala Chai',
          description: null,
          foodType: 'VEG',
          imageUrl: null,
          sortOrder: 1,
          isAvailable: true,
          taxRateBp: 500,
          variants: [{ id: 'var-1', name: 'Regular', pricePaise: 10000 }],
          addonGroupIds: [],
        },
      ],
      addonGroups: [],
      settings: { pricesIncludeGst: false },
    };

    const kotCount = await printOfflineKotsThroughBridge({
      order,
      kotItems: order.items,
      outletId: 'out-1',
      menu,
      bridge: mockBridge,
      idb,
    });
    expect(kotCount).toBe(1);
    expect(sentJobs).toHaveLength(2);
    expect(sentJobs[1]!.printerId).toBe('kot-p1');
    expect(sentJobs[1]!.text).toContain('HOT KITCHEN');
    expect(sentJobs[1]!.text).toContain('Masala Chai');
  });

  it('degrades gracefully in BROWSER mode (58/80mm HTML) and warns in CLOUD mode when offline', async () => {
    expect(canPrintOffline('DESKTOP_APP')).toBe(true);
    expect(canPrintOffline('BROWSER')).toBe(true);
    expect(canPrintOffline('CLOUD')).toBe(false);

    const idb = createMockIdbFactory();
    await saveCachedPrintingMetadata(
      'out-1',
      {
        printers: [
          {
            id: 'b1',
            name: 'Browser 58mm',
            role: 'BILLING',
            connection: 'BROWSER',
            paperWidth: 58,
          },
        ],
        stations: [],
        routes: [],
      },
      idb,
    );

    const browserReceipt = await printInvoiceDesktopOrFallback({
      order,
      outlet,
      isOffline: true,
      mode: 'BROWSER',
      cloudPrint: async () => {
        throw new Error('Should not call cloud print in BROWSER mode');
      },
      bridge: null,
      idb,
    });
    expect(browserReceipt.mode).toBe('BROWSER');
    expect(browserReceipt.html).toContain('size: 58mm auto');
    expect(browserReceipt.html).toContain('DK01/26-27/00001');

    const browserKotHtmls: Array<{ html: string; width: number }> = [];
    const kotCount = await printOfflineKotsThroughBridge({
      order,
      kotItems: order.items,
      outletId: 'out-1',
      menu: null,
      mode: 'BROWSER',
      bridge: null,
      idb,
      onBrowserPrint: (html, width) => {
        browserKotHtmls.push({ html, width });
      },
    });
    expect(kotCount).toBe(1);
    expect(browserKotHtmls[0]!.html).toContain('Masala Chai');
    expect(browserKotHtmls[0]!.html).toContain('@page');

    await expect(
      printInvoiceDesktopOrFallback({
        order,
        outlet,
        isOffline: true,
        mode: 'CLOUD',
        cloudPrint: async () => ({ mode: 'AGENT' }),
        bridge: null,
        idb,
      }),
    ).rejects.toThrow(/Cloud print mode requires internet/i);
  });
});
