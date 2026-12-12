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
      settings: {},
    },
  ],
};

const mockMenu = {
  menuVersion: 1,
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
      variants: [
        { id: 'var-half', name: 'Half', pricePaise: 20000 },
        { id: 'var-full', name: 'Full', pricePaise: 30000 },
      ],
      addonGroupIds: ['ag-1'],
    },
  ],
  addonGroups: [
    {
      id: 'ag-1',
      name: 'Extras',
      minSelect: 1,
      maxSelect: 1,
      addons: [{ id: 'ad-1', name: 'Extra Cheese', pricePaise: 5000, foodType: 'VEG' }],
    },
  ],
  settings: { pricesIncludeGst: false },
};

test.beforeEach(async ({ page }) => {
  await page.route('**/api/health', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'ok' }),
    });
  });
});

test('POS device setup, PIN login, lock, unlock, and offline guard', async ({ page }) => {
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

  await page.route('**/api/menu/version*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ menuVersion: 1 }),
    });
  });

  await page.route('**/api/outlets/outlet-1/tables/status', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([]),
    });
  });

  // 1. Device setup screen
  await page.goto('/');
  await expect(page.getByText('Connect POS to Outlet')).toBeVisible();
  await page.getByLabel('Outlet Code').fill('REST01');
  await page.getByRole('button', { name: 'Save Outlet Code' }).click();

  // 2. PIN login screen
  await expect(page.getByText('Staff PIN Sign In')).toBeVisible();
  await page.getByLabel('Username').fill('rest_cashier');
  for (const d of ['1', '2', '3', '4']) {
    await page.getByRole('button', { name: d, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Sign In' }).click();

  // 3. POS workspace rendered with permission/module-gated tabs & cached menu
  await expect(page.getByText('Demo Restaurant')).toBeVisible();
  await expect(page.getByTestId('connection-indicator')).toHaveText('Online');
  await expect(page.getByRole('button', { name: 'Orders', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tables', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Running Orders', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Billing', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Kitchen' })).toHaveCount(0);
  await expect(page.getByText('Paneer Tikka')).toBeVisible();

  // 4. Lock and unlock with PIN
  await page.getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(page.getByText('Unlock (rest_cashier)')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Switch User' })).toBeVisible();

  for (const d of ['1', '2', '3', '4']) {
    await page.getByRole('button', { name: d, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Unlock POS' }).click();
  await expect(page.getByText('Demo Restaurant')).toBeVisible();

  // 5. Offline status bar & calm banner while offline ordering remains enabled (Stage 7)
  await page.context().setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(page.getByTestId('connection-indicator')).toContainText('Offline since');
  await expect(page.getByTestId('offline-calm-banner')).toBeVisible();
  await expect(page.getByRole('button', { name: /Paneer Tikka/ })).toBeEnabled();
});

test('creates a takeaway order with variant and add-ons, changes qty, and matches API total', async ({
  page,
}) => {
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

  await page.route('**/api/orders', async (route) => {
    const body = route.request().postDataJSON() as {
      orderType: string;
      items: Array<{ clientId: string; variantId: string; addonIds: string[] }>;
    };
    expect(body.orderType).toBe('TAKEAWAY');
    expect(body.items[0].variantId).toBe('var-full');
    expect(body.items[0].addonIds).toEqual(['ad-1']);

    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'order-1',
        outletId: 'outlet-1',
        clientId: 'ord-client-1',
        orderNumber: 1,
        businessDate: '2026-12-02',
        orderType: 'TAKEAWAY',
        status: 'OPEN',
        version: 1,
        guests: null,
        totals: {
          grossPaise: 35000,
          discountPaise: 0,
          taxablePaise: 35000,
          cgstPaise: 875,
          sgstPaise: 875,
          grandTotalPaise: 36750,
        },
        items: [
          {
            id: 'oi-1',
            clientId: body.items[0].clientId,
            menuItemId: 'item-1',
            variantId: 'var-full',
            itemName: 'Paneer Tikka',
            variantName: 'Full',
            unitPricePaise: 30000,
            addons: [{ id: 'ad-1', name: 'Extra Cheese', pricePaise: 5000 }],
            qty: 1,
            taxRateBp: 500,
            notes: null,
            status: 'ACTIVE',
          },
        ],
        table: null,
        channel: { id: 'ch-1', code: 'DINE_IN', name: 'Dine In' },
      }),
    });
  });

  await page.route('**/api/orders/order-1/items/oi-1', async (route) => {
    const body = route.request().postDataJSON() as { version: number; qty: number };
    expect(body.version).toBe(1);
    expect(body.qty).toBe(2);

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'order-1',
        outletId: 'outlet-1',
        clientId: 'ord-client-1',
        orderNumber: 1,
        businessDate: '2026-12-02',
        orderType: 'TAKEAWAY',
        status: 'OPEN',
        version: 2,
        guests: null,
        totals: {
          grossPaise: 70000,
          discountPaise: 0,
          taxablePaise: 70000,
          cgstPaise: 1750,
          sgstPaise: 1750,
          grandTotalPaise: 73500,
        },
        items: [
          {
            id: 'oi-1',
            clientId: 'item-client-1',
            menuItemId: 'item-1',
            variantId: 'var-full',
            itemName: 'Paneer Tikka',
            variantName: 'Full',
            unitPricePaise: 30000,
            addons: [{ id: 'ad-1', name: 'Extra Cheese', pricePaise: 5000 }],
            qty: 2,
            taxRateBp: 500,
            notes: null,
            status: 'ACTIVE',
          },
        ],
        table: null,
        channel: { id: 'ch-1', code: 'DINE_IN', name: 'Dine In' },
      }),
    });
  });

  await page.goto('/');
  await page.getByLabel('Outlet Code').fill('REST01');
  await page.getByRole('button', { name: 'Save Outlet Code' }).click();
  await page.getByLabel('Username').fill('rest_cashier');
  for (const d of ['1', '2', '3', '4']) {
    await page.getByRole('button', { name: d, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Sign In' }).click();

  // Select TAKEAWAY and tap Paneer Tikka
  await page.getByRole('button', { name: 'TAKEAWAY', exact: true }).first().click();
  await page.getByRole('button', { name: /Paneer Tikka/ }).click();

  // Picker enforces min/max add-on selection
  const addBtn = page.getByRole('button', { name: 'Add to Order' });
  await expect(addBtn).toBeDisabled();

  await page.getByRole('button', { name: /Full/ }).click();
  await page.getByRole('button', { name: /Extra Cheese/ }).click();
  await expect(addBtn).toBeEnabled();
  await addBtn.click();

  await expect(page.getByTestId('cart-qty-Paneer Tikka')).toHaveText('1');
  await expect(page.getByTestId('cart-grand-total')).toHaveText('₹367.50');

  // Change quantity to 2 and verify cart total equals API total
  await page.getByRole('button', { name: 'Increase Paneer Tikka' }).click();
  await expect(page.getByTestId('cart-qty-Paneer Tikka')).toHaveText('2');
  await expect(page.getByTestId('cart-grand-total')).toHaveText('₹735.00');
});

test('opens table T1, adds items, holds order, resumes from running orders, moves to T2, and shows 409 toast', async ({
  page,
}) => {
  let tableStatusList = [
    {
      id: 'table-t1',
      areaId: 'area-1',
      areaName: 'Main Hall',
      name: 'T1',
      seats: 4,
      sortOrder: 1,
      openOrderId: null as string | null,
      orderNumber: null as number | null,
      orderStatus: null as string | null,
      guests: null as number | null,
      runningTotalPaise: null as number | null,
      minutesOpen: null as number | null,
    },
    {
      id: 'table-t2',
      areaId: 'area-1',
      areaName: 'Main Hall',
      name: 'T2',
      seats: 4,
      sortOrder: 2,
      openOrderId: null as string | null,
      orderNumber: null as number | null,
      orderStatus: null as string | null,
      guests: null as number | null,
      runningTotalPaise: null as number | null,
      minutesOpen: null as number | null,
    },
  ];

  let currentOrder: Record<string, unknown> | null = null;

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
      body: JSON.stringify(tableStatusList),
    });
  });

  await page.route('**/api/orders?*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentOrder ? [currentOrder] : []),
    });
  });

  await page.route('**/api/orders', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(currentOrder ? [currentOrder] : []),
      });
      return;
    }

    const body = route.request().postDataJSON() as {
      tableId: string;
      guests?: number;
      items: Array<{ clientId: string }>;
    };
    expect(body.tableId).toBe('table-t1');
    expect(body.guests).toBe(3);

    currentOrder = {
      id: 'order-t1',
      outletId: 'outlet-1',
      clientId: 'ord-t1-client',
      orderNumber: 1,
      businessDate: '2026-12-03',
      orderType: 'DINE_IN',
      status: 'OPEN',
      version: 1,
      guests: 3,
      totals: { grandTotalPaise: 36750, grossPaise: 35000, cgstPaise: 875, sgstPaise: 875 },
      items: [
        {
          id: 'oi-1',
          clientId: body.items[0].clientId,
          menuItemId: 'item-1',
          variantId: 'var-full',
          itemName: 'Paneer Tikka',
          variantName: 'Full',
          unitPricePaise: 30000,
          addons: [{ id: 'ad-1', name: 'Extra Cheese', pricePaise: 5000 }],
          qty: 1,
          taxRateBp: 500,
          notes: null,
          status: 'ACTIVE',
        },
      ],
      table: { id: 'table-t1', name: 'T1', areaId: 'area-1' },
      channel: { id: 'ch-1', code: 'DINE_IN', name: 'Dine In' },
    };
    tableStatusList[0] = {
      ...tableStatusList[0],
      openOrderId: 'order-t1',
      orderNumber: 1,
      orderStatus: 'OPEN',
      guests: 3,
      runningTotalPaise: 36750,
      minutesOpen: 2,
    };

    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify(currentOrder),
    });
  });

  await page.route('**/api/orders/order-t1/hold', async (route) => {
    currentOrder = { ...currentOrder, status: 'HELD', version: 2 };
    tableStatusList[0] = { ...tableStatusList[0], orderStatus: 'HELD' };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentOrder),
    });
  });

  await page.route('**/api/orders/order-t1/resume', async (route) => {
    currentOrder = { ...currentOrder, status: 'OPEN', version: 3 };
    tableStatusList[0] = { ...tableStatusList[0], orderStatus: 'OPEN' };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentOrder),
    });
  });

  let patchCount = 0;
  await page.route('**/api/orders/order-t1', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(currentOrder),
      });
      return;
    }

    patchCount += 1;
    if (patchCount === 1) {
      // Simulate concurrent edit 409 on first move attempt, bumping server version to 4
      currentOrder = { ...currentOrder, version: 4 };
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          message: 'Order has been modified concurrently',
          currentOrder,
        }),
      });
      return;
    }

    const body = route.request().postDataJSON() as { tableId: string; version: number };
    expect(body.tableId).toBe('table-t2');
    expect(body.version).toBe(4);
    currentOrder = {
      ...currentOrder,
      version: 5,
      table: { id: 'table-t2', name: 'T2', areaId: 'area-1' },
    };
    tableStatusList[0] = {
      ...tableStatusList[0],
      openOrderId: null,
      orderNumber: null,
      orderStatus: null,
      guests: null,
      runningTotalPaise: null,
      minutesOpen: null,
    };
    tableStatusList[1] = {
      ...tableStatusList[1],
      openOrderId: 'order-t1',
      orderNumber: 1,
      orderStatus: 'OPEN',
      guests: 3,
      runningTotalPaise: 36750,
      minutesOpen: 2,
    };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentOrder),
    });
  });

  await page.goto('/');
  await page.getByLabel('Outlet Code').fill('REST01');
  await page.getByRole('button', { name: 'Save Outlet Code' }).click();
  await page.getByLabel('Username').fill('rest_cashier');
  for (const d of ['1', '2', '3', '4']) {
    await page.getByRole('button', { name: d, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Sign In' }).click();

  // 1. Open Table View, tap free table T1, enter 3 guests, and start order
  await page.getByRole('button', { name: 'Tables', exact: true }).click();
  await page.getByTestId('table-tile-T1').getByRole('button').first().click();
  await page.getByRole('button', { name: '3', exact: true }).click();
  await page.getByRole('button', { name: 'Start Order' }).click();

  // 2. Add Paneer Tikka (Full + Extra Cheese)
  await page.getByRole('button', { name: /Paneer Tikka/ }).click();
  await page.getByRole('button', { name: /Full/ }).click();
  await page.getByRole('button', { name: /Extra Cheese/ }).click();
  await page.getByRole('button', { name: 'Add to Order' }).click();
  await expect(page.getByTestId('cart-grand-total')).toHaveText('₹367.50');

  // 3. Hold the order
  await page.getByRole('button', { name: 'Hold', exact: true }).click();
  await expect(page.getByText('HELD · v2')).toBeVisible();

  // 4. Resume from Running Orders
  await page.getByRole('button', { name: 'Running Orders', exact: true }).click();
  const card = page.getByTestId('running-order-1');
  await expect(card).toContainText('HELD');
  await card.getByRole('button', { name: 'Resume' }).click();
  await expect(page.getByText('OPEN · v3')).toBeVisible();

  // 5. Move to T2 (first attempt hits 409 -> toast + reload; second attempt succeeds)
  await page.getByRole('button', { name: 'Running Orders', exact: true }).click();
  await page.getByTestId('running-order-1').getByRole('button', { name: 'Move Table' }).click();
  await page.getByRole('button', { name: /T2/ }).click();
  await expect(page.getByTestId('pos-toast')).toHaveText(/This order was changed on another device\./);

  await page.getByTestId('running-order-1').getByRole('button', { name: 'Move Table' }).click();
  await page.getByRole('button', { name: /T2/ }).click();
  await expect(page.getByTestId('running-order-1')).toContainText('T2');
});

test('applies 10% discount with manager approval, settles split UPI + cash with change, shows invoice number, and creates print job', async ({
  page,
}) => {
  let orderState: Record<string, unknown> | null = null;
  let discountCalls = 0;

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

  await page.route('**/api/orders', async (route) => {
    const body = route.request().postDataJSON() as { items: Array<{ clientId: string }> };
    orderState = {
      id: 'order-pay-1',
      outletId: 'outlet-1',
      clientId: 'ord-pay-client-1',
      orderNumber: 5,
      businessDate: '2026-12-03',
      orderType: 'TAKEAWAY',
      status: 'OPEN',
      version: 1,
      guests: null,
      totals: {
        grossPaise: 35000,
        discountPaise: 0,
        taxablePaise: 35000,
        cgstPaise: 875,
        sgstPaise: 875,
        grandTotalPaise: 36750,
        taxSummary: [{ rateBp: 500, taxablePaise: 35000, cgstPaise: 875, sgstPaise: 875, taxPaise: 1750 }],
      },
      items: [
        {
          id: 'oi-1',
          clientId: body.items[0].clientId,
          menuItemId: 'item-1',
          variantId: 'var-full',
          itemName: 'Paneer Tikka',
          variantName: 'Full',
          unitPricePaise: 30000,
          addons: [{ id: 'ad-1', name: 'Extra Cheese', pricePaise: 5000 }],
          qty: 1,
          taxRateBp: 500,
          notes: null,
          status: 'ACTIVE',
        },
      ],
      table: null,
      channel: { id: 'ch-1', code: 'DINE_IN', name: 'Dine In' },
    };
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(orderState) });
  });

  await page.route('**/api/approvals', async (route) => {
    const body = route.request().postDataJSON() as { action: string; username: string; pin: string };
    expect(body.action).toBe('DISCOUNT');
    expect(body.username).toBe('rest_mgr');
    expect(body.pin).toBe('5678');
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ approvalId: 'appr-1', expiresAt: new Date(Date.now() + 120_000).toISOString() }),
    });
  });

  await page.route('**/api/orders/order-pay-1/discount', async (route) => {
    discountCalls += 1;
    const body = route.request().postDataJSON() as { approvalId?: string; orderDiscount?: { value: number } };
    if (discountCalls === 1) {
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Manager approval required' }),
      });
      return;
    }
    expect(body.approvalId).toBe('appr-1');
    expect(body.orderDiscount?.value).toBe(1000);
    orderState = {
      ...orderState,
      version: 2,
      totals: {
        grossPaise: 35000,
        discountPaise: 3500,
        taxablePaise: 31500,
        cgstPaise: 787,
        sgstPaise: 788,
        grandTotalPaise: 33075,
        taxSummary: [{ rateBp: 500, taxablePaise: 31500, cgstPaise: 787, sgstPaise: 788, taxPaise: 1575 }],
      },
    };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(orderState) });
  });

  await page.route('**/api/orders/order-pay-1/settle', async (route) => {
    const body = route.request().postDataJSON() as {
      version: number;
      payments: Array<{ method: string; amountPaise: number; tenderedPaise?: number }>;
    };
    expect(body.version).toBe(2);
    expect(body.payments).toHaveLength(2);
    expect(body.payments[0].method).toBe('UPI');
    expect(body.payments[0].amountPaise).toBe(13075);
    expect(body.payments[1].method).toBe('CASH');
    expect(body.payments[1].amountPaise).toBe(20000);
    expect(body.payments[1].tenderedPaise).toBe(50000);

    orderState = {
      ...orderState,
      status: 'PAID',
      version: 3,
      invoice: {
        id: 'inv-1',
        outletId: 'outlet-1',
        orderId: 'order-pay-1',
        documentType: 'TAX_INVOICE',
        invoiceNumber: 'REST/26-27/000001',
        status: 'ISSUED',
        issuedAt: new Date().toISOString(),
      },
      payments: [
        { id: 'p1', clientId: 'c1', method: 'UPI', amountPaise: 13075, tenderedPaise: null, changePaise: null, reference: 'UPI-777', status: 'COMPLETED' },
        { id: 'p2', clientId: 'c2', method: 'CASH', amountPaise: 20000, tenderedPaise: 50000, changePaise: 30000, reference: null, status: 'COMPLETED' },
      ],
    };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(orderState) });
  });

  await page.route('**/api/invoices/inv-1/print', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ mode: 'LAN', jobId: 'job-12345678', status: 'QUEUED' }),
    });
  });

  await page.goto('/');
  await page.getByLabel('Outlet Code').fill('REST01');
  await page.getByRole('button', { name: 'Save Outlet Code' }).click();
  await page.getByLabel('Username').fill('rest_cashier');
  for (const d of ['1', '2', '3', '4']) {
    await page.getByRole('button', { name: d, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Sign In' }).click();

  // Create TAKEAWAY order with Paneer Tikka
  await page.getByRole('button', { name: 'TAKEAWAY', exact: true }).first().click();
  await page.getByRole('button', { name: /Paneer Tikka/ }).click();
  await page.getByRole('button', { name: /Full/ }).click();
  await page.getByRole('button', { name: /Extra Cheese/ }).click();
  await page.getByRole('button', { name: 'Add to Order' }).click();

  // Go to Billing screen
  await page.getByRole('button', { name: 'Bill / Pay' }).click();
  await expect(page.getByTestId('bill-grand-total')).toHaveText('₹367.50');

  // Apply 10% discount -> triggers Manager Approval modal
  await page.getByRole('button', { name: 'Discount' }).click();
  await page.getByRole('button', { name: 'Apply Discount' }).click();

  await page.getByLabel('Manager Username').fill('rest_mgr');
  await page.getByLabel('Manager PIN').fill('5678');
  await page.getByRole('button', { name: 'Approve & Continue' }).click();
  await expect(page.getByTestId('bill-discount-amount')).toHaveText('-₹35.00');
  await expect(page.getByTestId('bill-grand-total')).toHaveText('₹330.75');

  // Split payment: UPI 130.75 + CASH 200 (tendered 500 -> change 300)
  const line0 = page.getByTestId('payment-line-0');
  await line0.getByRole('button', { name: 'UPI' }).click();
  await line0.getByLabel('Amount (₹)').fill('130.75');
  await line0.getByLabel('Reference (optional)').fill('UPI-777');

  await page.getByRole('button', { name: '+ Split Payment' }).click();
  const line1 = page.getByTestId('payment-line-1');
  await line1.getByLabel('Amount (₹)').fill('200');
  await line1.getByRole('button', { name: '₹500' }).click();
  await expect(page.getByTestId('cash-change-1')).toHaveText('₹300.00');

  // Settle -> shows invoice number and print job status
  await page.getByRole('button', { name: /Settle ₹330\.75/ }).click();
  await expect(page.getByTestId('invoice-number-badge')).toContainText('REST/26-27/000001');
  await expect(page.getByTestId('print-status-message')).toContainText('Job #job-1234');
});
