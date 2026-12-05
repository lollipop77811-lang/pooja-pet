import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';

const outletSummary = {
  id: 'outlet-1',
  tenantId: 'tenant-1',
  name: 'Demo Kitchen',
  code: 'REST01',
  businessType: 'RESTAURANT',
  gstin: null,
  address: 'Koramangala',
  modules: { tables: false, kds: true, aggregators: true, dineIn: true },
  settings: { kdsWarnMinutes: 10, kdsLateMinutes: 20 },
};

const cashierMe = {
  user: {
    id: 'user-cashier',
    tenantId: 'tenant-1',
    name: 'Ravi Cashier',
    phone: null,
    email: null,
    username: 'rest_cashier',
    status: 'ACTIVE',
  },
  role: { id: 'role-cashier', name: 'Cashier', isSystem: true, tenantId: 'tenant-1' },
  permissions: ['order.create', 'payment.collect', 'item.toggle'],
  outlets: [outletSummary],
};

const kitchenMe = {
  user: {
    id: 'user-kitchen',
    tenantId: 'tenant-1',
    name: 'Chef Arjun',
    phone: null,
    email: null,
    username: 'kitchen_chef',
    status: 'ACTIVE',
  },
  role: { id: 'role-kitchen', name: 'Kitchen', isSystem: true, tenantId: 'tenant-1' },
  permissions: ['kitchen.update'],
  outlets: [outletSummary],
};

const mockMenu = {
  menuVersion: 1,
  generatedAt: '2026-12-05T10:00:00.000Z',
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
      variants: [{ id: 'var-1', name: 'Regular', pricePaise: 25000 }],
      addonGroupIds: [],
    },
  ],
  addonGroups: [],
  settings: { pricesIncludeGst: false },
};

const mockStations = [
  {
    id: 'station-1',
    outletId: 'outlet-1',
    name: 'Tandoor',
    isDefault: true,
    sortOrder: 1,
    archivedAt: null,
  },
];

function setupSocketMock(page: Page, sockets: Set<WebSocketRoute>) {
  return page.routeWebSocket(/\/socket\.io\//, (ws) => {
    sockets.add(ws);
    ws.send(
      '0{"sid":"mock-sid","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}',
    );
    ws.onMessage((msg) => {
      if (typeof msg !== 'string') return;
      if (msg.startsWith('40')) {
        ws.send('40{"sid":"mock-sid"}');
      } else if (msg === '2') {
        ws.send('3');
      } else if (msg.startsWith('42')) {
        const match = /^42(\d+)\[/.exec(msg);
        if (match) {
          ws.send(`43${match[1]}[{"ok":true,"joined":["outlet:outlet-1"]}]`);
        }
      }
    });
    ws.onClose(() => {
      sockets.delete(ws);
    });
  });
}

test('POS sends an order, kitchen sees it without reload, moves to Ready, and POS sees it marked ready', async ({
  browser,
}) => {
  const posContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const kitchenContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });

  const posPage = await posContext.newPage();
  const kitchenPage = await kitchenContext.newPage();

  const posSockets = new Set<WebSocketRoute>();
  const kitchenSockets = new Set<WebSocketRoute>();
  let seq = 0;

  let currentOrder: Record<string, unknown> | null = null;
  let currentKot: Record<string, unknown> | null = null;

  const emitTo = (sockets: Set<WebSocketRoute>, event: string, payload: unknown) => {
    const frame = `42${JSON.stringify([event, payload])}`;
    for (const ws of sockets) {
      ws.send(frame);
    }
  };

  await setupSocketMock(posPage, posSockets);
  await setupSocketMock(kitchenPage, kitchenSockets);

  const setupCommonRoutes = async (page: Page, role: 'cashier' | 'kitchen') => {
    await page.route('**/api/auth/pin-login', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          accessToken: `${role}-token`,
          user: {
            id: role === 'cashier' ? 'user-cashier' : 'user-kitchen',
            name: role === 'cashier' ? 'Ravi Cashier' : 'Chef Arjun',
            username: role === 'cashier' ? 'rest_cashier' : 'kitchen_chef',
            tenantId: 'tenant-1',
            role: role === 'cashier' ? 'Cashier' : 'Kitchen',
            outletId: 'outlet-1',
          },
        }),
      });
    });

    await page.route('**/api/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(role === 'cashier' ? cashierMe : kitchenMe),
      });
    });

    await page.route('**/api/menu/pos*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockMenu),
      });
    });

    await page.route('**/api/menu/version*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ menuVersion: 1 }),
      });
    });

    await page.route('**/api/outlets/outlet-1/stations', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockStations),
      });
    });

    await page.route('**/api/outlets/outlet-1/tables/status', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      });
    });

    await page.route('**/api/orders', async (route) => {
      if (route.request().method() === 'POST') {
        currentOrder = {
          id: 'order-1',
          outletId: 'outlet-1',
          clientId: 'client-order-1',
          orderNumber: 101,
          businessDate: '2026-12-05',
          orderType: 'TAKEAWAY',
          status: 'OPEN',
          version: 1,
          guests: null,
          readyAt: null,
          totals: {
            grossPaise: 25000,
            taxablePaise: 25000,
            cgstPaise: 625,
            sgstPaise: 625,
            grandTotalPaise: 26250,
          },
          items: [
            {
              id: 'oi-1',
              clientId: 'client-oi-1',
              menuItemId: 'item-1',
              variantId: 'var-1',
              itemName: 'Paneer Tikka',
              variantName: 'Regular',
              qty: 1,
              unitPricePaise: 25000,
              addons: [],
              taxRateBp: 500,
              notes: null,
              status: 'ACTIVE',
            },
          ],
          table: null,
          channel: { id: 'ch-1', code: 'TAKEAWAY', name: 'Takeaway' },
        };
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(currentOrder),
        });
        return;
      }
      await route.continue();
    });

    await page.route('**/api/orders?*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(currentOrder ? [currentOrder] : []),
      });
    });

    await page.route('**/api/orders/order-1', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(currentOrder),
      });
    });

    await page.route('**/api/orders/order-1/send-kot', async (route) => {
      currentKot = {
        id: 'kot-1',
        outletId: 'outlet-1',
        orderId: 'order-1',
        stationId: 'station-1',
        kotNumber: 1,
        kind: 'NEW',
        status: 'NEW',
        version: 1,
        sentAt: new Date().toISOString(),
        readyAt: null,
        servedAt: null,
        acknowledgedAt: null,
        printStatus: 'QUEUED',
        reprintCount: 0,
        station: { id: 'station-1', name: 'Tandoor', isDefault: true },
        items: [
          {
            id: 'ki-1',
            kotId: 'kot-1',
            orderItemId: 'oi-1',
            itemName: 'Paneer Tikka',
            variantName: 'Regular',
            addons: [],
            qty: 1,
            notes: null,
            status: 'NEW',
          },
        ],
        order: {
          id: 'order-1',
          orderNumber: 101,
          orderType: 'TAKEAWAY',
          aggregator: null,
          aggregatorOrderRef: null,
          readyAt: null,
          table: null,
        },
        orderNumber: 101,
        orderType: 'TAKEAWAY',
        tableName: null,
        aggregator: null,
        minutesSinceSent: 0,
      };
      if (currentOrder) {
        currentOrder = { ...currentOrder, version: 2 };
      }
      seq += 1;
      emitTo(kitchenSockets, 'kot.created', {
        seq,
        outletId: 'outlet-1',
        orderId: 'order-1',
        kotIds: ['kot-1'],
        stationIds: ['station-1'],
        emittedAt: new Date().toISOString(),
      });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ kots: [currentKot] }),
      });
    });

    await page.route('**/api/kots?*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(currentKot ? [currentKot] : []),
      });
    });

    await page.route('**/api/kots/kot-1/status', async (route) => {
      const body = route.request().postDataJSON() as { status: string; version: number };
      const nextStatus = body.status;
      const nowIso = new Date().toISOString();
      if (currentKot) {
        currentKot = {
          ...currentKot,
          status: nextStatus,
          version: body.version + 1,
          ...(nextStatus === 'READY' ? { readyAt: nowIso } : {}),
          items: (currentKot.items as Array<Record<string, unknown>>).map((it) => ({
            ...it,
            status: nextStatus,
          })),
        };
      }
      if (nextStatus === 'READY' && currentOrder) {
        currentOrder = { ...currentOrder, readyAt: nowIso };
        seq += 1;
        emitTo(posSockets, 'order.ready', {
          seq,
          outletId: 'outlet-1',
          orderId: 'order-1',
          status: 'OPEN',
          version: 2,
          readyAt: nowIso,
          emittedAt: nowIso,
        });
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(currentKot),
      });
    });
  };

  await setupCommonRoutes(posPage, 'cashier');
  await setupCommonRoutes(kitchenPage, 'kitchen');

  const pinLoginHelper = async (page: Page, path: string, username: string) => {
    await page.goto(path);
    await page.getByLabel('Outlet Code').fill('REST01');
    await page.getByRole('button', { name: 'Save Outlet Code' }).click();
    await page.getByLabel('Username').fill(username);
    for (const d of ['1', '2', '3', '4']) {
      await page.getByRole('button', { name: d, exact: true }).click();
    }
    await page.getByRole('button', { name: 'Sign In' }).click();
  };

  // 1. Login kitchen session at /kitchen and choose All Stations
  await pinLoginHelper(kitchenPage, '/kitchen', 'kitchen_chef');
  await kitchenPage.getByTestId('station-choice-all').click();
  await expect(kitchenPage.getByTestId('kitchen-board')).toBeVisible();
  await kitchenPage.getByTestId('enable-sound-btn').click();

  // 2. Login POS session at /, create Takeaway order and click Send KOT
  await pinLoginHelper(posPage, '/', 'rest_cashier');
  await posPage.getByRole('button', { name: 'Takeaway' }).first().click();
  await posPage.getByRole('button', { name: /Paneer Tikka/ }).click();
  await expect(posPage.getByTestId('send-kot-btn')).toBeVisible();
  await posPage.getByTestId('send-kot-btn').click();

  // Switch POS to Running Orders tab to watch for Ready status
  await posPage.getByRole('button', { name: 'Running Orders' }).click();
  await expect(posPage.getByTestId('running-order-101')).toBeVisible();

  // 3. Kitchen sees KOT #1 appear in NEW column without a reload
  const newCol = kitchenPage.getByTestId('kds-column-NEW');
  await expect(newCol.getByTestId('kot-card-1')).toBeVisible();

  // 4. Kitchen taps card to move NEW -> PREPARING, then PREPARING -> READY
  await newCol.getByTestId('kot-card-1').click({ position: { x: 20, y: 20 } });
  const prepCol = kitchenPage.getByTestId('kds-column-PREPARING');
  await expect(prepCol.getByTestId('kot-card-1')).toBeVisible();

  await prepCol.getByTestId('kot-card-1').click({ position: { x: 20, y: 20 } });
  const readyCol = kitchenPage.getByTestId('kds-column-READY');
  await expect(readyCol.getByTestId('kot-card-1')).toBeVisible();

  // 5. POS sees Order #101 marked READY without a reload
  await expect(posPage.getByTestId('order-ready-badge-101')).toBeVisible();

  await posContext.close();
  await kitchenContext.close();
});
