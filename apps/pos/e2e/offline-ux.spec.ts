import { expect, test } from '@playwright/test';

const mockMe = {
  user: {
    id: 'user-1',
    tenantId: 'tenant-1',
    name: 'Ravi Cashier',
    phone: null,
    email: null,
    username: 'rest_cashier',
    status: 'ACTIVE',
  },
  role: {
    id: 'role-1',
    name: 'Cashier',
    isSystem: true,
    tenantId: 'tenant-1',
  },
  permissions: ['order.create', 'payment.collect', 'item.toggle', 'discount.apply'],
  outlets: [
    {
      id: 'outlet-1',
      tenantId: 'tenant-1',
      name: 'Demo Restaurant',
      code: 'REST01',
      businessType: 'RESTAURANT',
      gstin: null,
      address: 'Koramangala',
      modules: { tables: true, kds: true, aggregators: false, dineIn: true },
      settings: { invoicePrefix: 'DR', pricesIncludeGst: false, roundOff: true },
    },
  ],
};

const mockMenu = {
  menuVersion: 3,
  generatedAt: '2026-12-09T07:00:00.000Z',
  categories: [{ id: 'cat-1', name: 'Starters', sortOrder: 1 }],
  items: [
    {
      id: 'item-1',
      categoryId: 'cat-1',
      name: 'Masala Chai',
      description: null,
      foodType: 'VEG',
      imageUrl: null,
      sortOrder: 1,
      isAvailable: true,
      taxRateBp: 500,
      variants: [{ id: 'var-1', name: 'Regular', pricePaise: 2000 }],
      addonGroupIds: [],
    },
  ],
  addonGroups: [],
  settings: { pricesIncludeGst: false },
};

test('goes offline, takes an order, checks status bar & calm banner, goes online, and sees sync complete', async ({
  page,
}) => {
  let serverOnline = true;
  let syncBatchCalled = false;

  await page.route('**/api/health', async (route) => {
    if (!serverOnline) {
      await route.abort('failed');
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'ok' }),
    });
  });

  await page.route('**/api/auth/pin-login', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        accessToken: 'test-token',
        user: {
          id: 'user-1',
          name: 'Ravi Cashier',
          username: 'rest_cashier',
          tenantId: 'tenant-1',
          role: 'Cashier',
          outletId: 'outlet-1',
          deviceId: 'dev-online-1',
        },
      }),
    });
  });

  await page.route('**/api/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(mockMe),
    });
  });

  await page.route('**/api/menu/pos*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(mockMenu),
    });
  });

  await page.route('**/api/outlets/outlet-1/tables/status', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([]),
    });
  });

  await page.route('**/api/orders?*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([]),
    });
  });

  await page.route('**/api/day-sessions/current*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'OPEN',
        requireDayOpen: false,
        businessDate: '2026-12-09',
        session: { id: 'ds-1', status: 'OPEN', differencePaise: null },
      }),
    });
  });

  await page.route('**/api/attendance/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        open: null,
        recent: [],
        shift: null,
        businessDate: '2026-12-09',
        todayWorkedMinutes: 0,
      }),
    });
  });

  await page.route('**/api/sync/batch', async (route) => {
    syncBatchCalled = true;
    const body = route.request().postDataJSON() as {
      deviceId: string;
      commands: Array<{ clientId: string; type: string }>;
    };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        deviceId: body.deviceId,
        receivedAt: new Date().toISOString(),
        results: body.commands.map((c) => ({
          clientId: c.clientId,
          type: c.type,
          status: 'APPLIED',
          orderId: 'srv-order-1',
        })),
      }),
    });
  });

  // 1. Setup & PIN login while online
  await page.goto('/');
  await page.getByLabel('Outlet Code').fill('REST01');
  await page.getByRole('button', { name: 'Save Outlet Code' }).click();
  await page.getByLabel('Username').fill('rest_cashier');
  for (const d of ['1', '2', '3', '4']) {
    await page.getByRole('button', { name: d, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Sign In' }).click();

  await expect(page.getByText('Demo Restaurant')).toBeVisible();
  await expect(page.getByTestId('connection-indicator')).toHaveText('Online');
  await expect(page.getByText('Masala Chai')).toBeVisible();

  // 2. Go offline
  serverOnline = false;
  await page.context().setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));

  await expect(page.getByTestId('connection-indicator')).toContainText('Offline since');
  await expect(page.getByTestId('offline-calm-banner')).toContainText(
    'Offline: you can keep taking orders and printing bills. Kitchen screen and reports will update when the internet is back.',
  );

  // 3. Take a TAKEAWAY order while offline
  await page.getByRole('button', { name: 'TAKEAWAY', exact: true }).first().click();
  await page.getByRole('button', { name: /Masala Chai/ }).click();
  await expect(page.getByTestId('cart-qty-Masala Chai')).toHaveText('1');

  // 4. Open sync panel from status bar & verify queued command
  await page.getByTestId('connection-indicator').click();
  await expect(page.getByText('Offline Sync Panel')).toBeVisible();
  await expect(page.getByText('#1 · CREATE_ORDER')).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();

  // 5. Go back online and verify sync completes
  serverOnline = true;
  await page.context().setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));

  await expect(page.getByTestId('connection-indicator')).toHaveText('Online', {
    timeout: 15000,
  });
  expect(syncBatchCalled).toBe(true);

  // Open sync panel and verify queue is empty & last successful sync is populated
  await page.getByTestId('connection-indicator').click();
  await expect(page.getByText('All commands synced. Queue is empty.')).toBeVisible();
  await expect(page.getByTestId('last-successful-sync')).not.toContainText('Not yet synced');
});
