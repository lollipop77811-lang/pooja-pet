import type { PosMenuResponse } from '@restaurant-saas/shared-types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  apiFetch,
  getAccessToken,
  getConnectionState,
  setAccessToken,
  setConnectionState,
} from './http.ts';
import { readCachedMenu, writeCachedMenu } from './menu-cache.ts';
import { clearSession, fetchMenuVersion, pinLogin } from './pos-api.ts';

function createMockIdbFactory(): IDBFactory {
  const stores = new Map<string, Map<string, unknown>>();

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
    open: (_name: string) => {
      const openReq: Record<string, unknown> = {
        result: undefined,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      const db = {
        objectStoreNames: {
          contains: (storeName: string) => stores.has(storeName),
        },
        createObjectStore: (storeName: string) => {
          const map = new Map<string, unknown>();
          stores.set(storeName, map);
          return {} as IDBObjectStore;
        },
        transaction: (storeName: string) => {
          const map = stores.get(storeName) ?? new Map<string, unknown>();
          stores.set(storeName, map);
          return {
            objectStore: () => ({
              get: (key: string) => makeReq(() => map.get(key)),
              put: (val: { key: string }) =>
                makeReq(() => {
                  map.set(val.key, val);
                  return val.key;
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

const sampleMenu: PosMenuResponse = {
  menuVersion: 3,
  generatedAt: '2026-12-02T12:00:00.000Z',
  categories: [{ id: 'cat-1', name: 'Starters', sortOrder: 1 }],
  items: [
    {
      id: 'item-1',
      categoryId: 'cat-1',
      name: 'Paneer Tikka',
      description: null,
      foodType: 'VEG',
      imageUrl: null,
      sortOrder: 1,
      isAvailable: true,
      taxRateBp: 500,
      variants: [{ id: 'var-1', name: 'Full', pricePaise: 25000 }],
      addonGroupIds: [],
    },
  ],
  addonGroups: [],
  settings: { pricesIncludeGst: false },
};

describe('POS data-access layer', () => {
  beforeEach(() => {
    setAccessToken(null);
    setConnectionState('online');
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('stores access token in memory only and sends credentials: include', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          accessToken: 'jwt-token-123',
          user: {
            id: 'u1',
            name: 'Ravi',
            username: 'rest_cashier',
            tenantId: 't1',
            role: 'Cashier',
            outletId: 'o1',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    await pinLogin({ outletCode: 'REST01', username: 'rest_cashier', pin: '1234' });
    expect(getAccessToken()).toBe('jwt-token-123');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/pin-login',
      expect.objectContaining({ credentials: 'include' }),
    );

    clearSession();
    expect(getAccessToken()).toBeNull();
  });

  it('tracks online, slow, and offline connection states from fetch timing and errors', async () => {
    const perfSpy = vi.spyOn(performance, 'now');
    perfSpy.mockReturnValueOnce(0).mockReturnValueOnce(2500);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ menuVersion: 4 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    const ver = await fetchMenuVersion('o1');
    expect(ver.menuVersion).toBe(4);
    expect(getConnectionState()).toBe('slow');

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network down')));
    await expect(apiFetch('/menu/version?outletId=o1')).rejects.toThrow('Network down');
    expect(getConnectionState()).toBe('offline');
  });

  it('persists and reads PosMenuResponse in IndexedDB cache', async () => {
    const mockIdb = createMockIdbFactory();
    await writeCachedMenu('o1', 'DINE_IN', sampleMenu, mockIdb);
    const cached = await readCachedMenu('o1', 'dine_in', mockIdb);
    expect(cached).not.toBeNull();
    expect(cached?.menu.menuVersion).toBe(3);
    expect(cached?.menu.items[0].name).toBe('Paneer Tikka');
  });
});
