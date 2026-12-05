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
  settings: { kotMode: 'MANUAL', kdsWarnMinutes: 10, kdsLateMinutes: 20 },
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

const mockMenu = {
  menuVersion: 1,
  generatedAt: '2026-12-05T11:00:00.000Z',
  categories: [{ id: 'cat-1', name: 'Mains', sortOrder: 1 }],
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
    {
      id: 'item-2',
      categoryId: 'cat-1',
      name: 'Butter Naan',
      description: null,
      foodType: 'VEG',
      imageUrl: null,
      sortOrder: 2,
      isAvailable: true,
      taxRateBp: 500,
      variants: [{ id: 'var-2', name: 'Piece', pricePaise: 5000 }],
      addonGroupIds: [],
    },
  ],
  addonGroups: [],
  settings: { pricesIncludeGst: false },
};

test('POS kitchen flow: add, send, add more & send only new, reduce sent with approval, and receive Ready', async ({
  page,
}) => {
  const posSockets = new Set<WebSocketRoute>();
  let seq = 0;

  await page.routeWebSocket(/\/socket\.io\//, (ws) => {
    posSockets.add(ws);
    ws.send(
      '0{"sid":"pos-sid","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}',
    );
    ws.onMessage((msg) => {
      if (typeof msg !== 'string') return;
      if (msg.startsWith('40')) ws.send('40{"sid":"pos-sid"}');
      else if (msg === '2') ws.send('3');
      else if (msg.startsWith('42')) {
        const match = /^42(\d+)\[/.exec(msg);
        if (match) ws.send(`43${match[1]}[{"ok":true,"joined":["outlet:outlet-1"]}]`);
      }
    });
    ws.onClose(() => posSockets.delete(ws));
  });

  const emitSocket = (event: string, payload: unknown) => {
    const frame = `42${JSON.stringify([event, payload])}`;
    for (const ws of posSockets) ws.send(frame);
  };

  interface MockItem {
    id: string;
    clientId: string;
    menuItemId: string;
    variantId: string;
    itemName: string;
    variantName: string;
    unitPricePaise: number;
    addons: [];
    qty: number;
    sentQty: number;
    kitchenStatus: 'UNSENT' | 'SENT' | 'PREPARING' | 'READY' | 'SERVED';
    taxRateBp: number;
    notes: string | null;
    status: 'ACTIVE' | 'VOIDED';
  }

  let orderVersion = 1;
  let readyAt: string | null = null;
  const items: MockItem[] = [];
  const createdKots: Array<{ kotNumber: number; kind: string; items: Array<{ itemName: string; qty: number }> }> = [];

  const buildOrder = () => ({
    id: 'order-1',
    outletId: 'outlet-1',
    clientId: 'client-order-1',
    orderNumber: 201,
    businessDate: '2026-12-05',
    orderType: 'TAKEAWAY',
    status: 'OPEN',
    version: orderVersion,
    guests: null,
    readyAt,
    totals: {
      grossPaise: items.reduce((s, i) => s + i.unitPricePaise * i.qty, 0),
      taxablePaise: items.reduce((s, i) => s + i.unitPricePaise * i.qty, 0),
      cgstPaise: 0,
      sgstPaise: 0,
      grandTotalPaise: items.reduce((s, i) => s + i.unitPricePaise * i.qty, 0),
    },
    items: items.map((i) => ({ ...i })),
    table: null,
    channel: { id: 'ch-1', code: 'TAKEAWAY', name: 'Takeaway' },
  });

  await page.route('**/api/auth/pin-login', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        accessToken: 'cashier-token',
        user: {
          id: 'user-cashier',
          name: 'Ravi Cashier',
          username: 'rest_cashier',
          tenantId: 'tenant-1',
          role: 'Cashier',
          outletId: 'outlet-1',
        },
      }),
    });
  });

  await page.route('**/api/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(cashierMe),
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

  await page.route('**/api/outlets/outlet-1/tables/status', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });

  await page.route('**/api/orders', async (route) => {
    if (route.request().method() === 'POST') {
      items.push({
        id: 'oi-1',
        clientId: 'c-1',
        menuItemId: 'item-1',
        variantId: 'var-1',
        itemName: 'Paneer Tikka',
        variantName: 'Regular',
        unitPricePaise: 25000,
        addons: [],
        qty: 1,
        sentQty: 0,
        kitchenStatus: 'UNSENT',
        taxRateBp: 500,
        notes: null,
        status: 'ACTIVE',
      });
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify(buildOrder()),
      });
      return;
    }
    await route.continue();
  });

  await page.route('**/api/orders/order-1/items', async (route) => {
    items.push({
      id: 'oi-2',
      clientId: 'c-2',
      menuItemId: 'item-2',
      variantId: 'var-2',
      itemName: 'Butter Naan',
      variantName: 'Piece',
      unitPricePaise: 5000,
      addons: [],
      qty: 1,
      sentQty: 0,
      kitchenStatus: 'UNSENT',
      taxRateBp: 500,
      notes: null,
      status: 'ACTIVE',
    });
    orderVersion += 1;
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify(buildOrder()),
    });
  });

  await page.route('**/api/orders/order-1/items/oi-1', async (route) => {
    const body = route.request().postDataJSON() as { qty?: number; approvalId?: string };
    if (typeof body.qty === 'number') {
      if (body.qty < items[0].sentQty && !body.approvalId) {
        await route.fulfill({ status: 403, contentType: 'application/json', body: '{}' });
        return;
      }
      if (body.qty < items[0].sentQty) {
        createdKots.push({
          kotNumber: createdKots.length + 1,
          kind: 'CANCEL',
          items: [{ itemName: 'Paneer Tikka', qty: items[0].sentQty - body.qty }],
        });
        items[0].sentQty = body.qty;
      }
      items[0].qty = body.qty;
      orderVersion += 1;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(buildOrder()),
    });
  });

  await page.route('**/api/orders/order-1/send-kot', async (route) => {
    const unsent = items.filter((i) => i.qty > i.sentQty);
    const kotNo = createdKots.length + 1;
    const kot = {
      id: `kot-${kotNo}`,
      kotNumber: kotNo,
      kind: 'NEW',
      items: unsent.map((i) => ({ itemName: i.itemName, qty: i.qty - i.sentQty })),
    };
    createdKots.push(kot);
    for (const i of unsent) {
      i.sentQty = i.qty;
      i.kitchenStatus = 'SENT';
    }
    orderVersion += 1;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ kots: [kot] }),
    });
  });

  await page.route('**/api/approvals', async (route) => {
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ approvalId: 'appr-1', expiresAt: '2026-12-05T12:00:00.000Z' }),
    });
  });

  await page.route('**/api/orders/order-1', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(buildOrder()),
    });
  });

  await page.route('**/api/orders?*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([buildOrder()]),
    });
  });

  const pinLogin = async (p: Page) => {
    await p.goto('/');
    await p.getByLabel('Outlet Code').fill('REST01');
    await p.getByRole('button', { name: 'Save Outlet Code' }).click();
    await p.getByLabel('Username').fill('rest_cashier');
    for (const d of ['1', '2', '3', '4']) {
      await p.getByRole('button', { name: d, exact: true }).click();
    }
    await p.getByRole('button', { name: 'Sign In' }).click();
  };

  await pinLogin(page);
  await page.getByRole('button', { name: 'Takeaway' }).first().click();

  // 1. Add Paneer Tikka -> badge shows 1, line shows Unsent
  await page.getByRole('button', { name: /Paneer Tikka/ }).click();
  await expect(page.getByTestId('unsent-kot-badge')).toHaveText('1');
  await expect(page.getByTestId('cart-line-status-Paneer Tikka')).toHaveText('Unsent');

  // 2. Increase qty to 2 and send to kitchen -> line becomes Sent, badge becomes 0
  await page.getByRole('button', { name: 'Increase Paneer Tikka' }).click();
  await expect(page.getByTestId('unsent-kot-badge')).toHaveText('2');
  await page.getByTestId('send-kot-btn').click();
  await expect(page.getByTestId('cart-line-status-Paneer Tikka')).toHaveText('Sent');
  await expect(page.getByTestId('unsent-kot-badge')).toHaveText('0');
  expect(createdKots[0].items).toEqual([{ itemName: 'Paneer Tikka', qty: 2 }]);

  // 3. Add Butter Naan and send again -> only Butter Naan goes out in KOT #2
  await page.getByRole('button', { name: /Butter Naan/ }).click();
  await expect(page.getByTestId('unsent-kot-badge')).toHaveText('1');
  await page.getByTestId('send-kot-btn').click();
  await expect(page.getByTestId('cart-line-status-Butter Naan')).toHaveText('Sent');
  expect(createdKots[1].items).toEqual([{ itemName: 'Butter Naan', qty: 1 }]);

  // 4. Reduce sent Paneer Tikka from 2 -> 1 -> opens manager approval with cancellation slip explanation
  await page.getByRole('button', { name: 'Decrease Paneer Tikka' }).click();
  await expect(page.getByText('A cancellation slip will print for the kitchen.')).toBeVisible();
  await page.getByLabel('Manager Username').fill('mgr1');
  await page.getByLabel('Manager PIN').fill('9999');
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByTestId('cart-qty-Paneer Tikka')).toHaveText('1');
  expect(createdKots[2]).toEqual({
    kotNumber: 3,
    kind: 'CANCEL',
    items: [{ itemName: 'Paneer Tikka', qty: 1 }],
  });

  // 5. Simulate kitchen marking order READY via WebSocket -> POS sees Ready on cart & Ready for pick-up list
  readyAt = new Date().toISOString();
  items.forEach((i) => {
    i.kitchenStatus = 'READY';
  });
  seq += 1;
  emitSocket('order.ready', {
    seq,
    outletId: 'outlet-1',
    orderId: 'order-1',
    status: 'OPEN',
    version: orderVersion,
    readyAt,
    emittedAt: readyAt,
  });

  await expect(page.getByTestId('cart-line-status-Paneer Tikka')).toHaveText('Ready');
  await expect(page.getByTestId('order-ready-banner')).toBeVisible();

  await page.getByRole('button', { name: 'Running Orders' }).click();
  await expect(page.getByTestId('ready-for-pickup-list')).toBeVisible();
  await expect(page.getByTestId('pickup-ready-order-201')).toBeVisible();
});
