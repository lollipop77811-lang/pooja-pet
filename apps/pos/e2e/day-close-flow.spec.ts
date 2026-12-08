import { expect, test } from '@playwright/test';
import { buildDayCloseDocument, toHtml } from '../../../packages/receipt/src/index.js';

const mockManagerMe = {
  user: {
    id: 'mgr-1',
    tenantId: 'tenant-1',
    name: 'Asha Manager',
    phone: null,
    email: null,
    username: 'rest_mgr',
    status: 'ACTIVE',
  },
  role: {
    id: 'role-mgr',
    name: 'Manager',
    isSystem: true,
    tenantId: 'tenant-1',
  },
  permissions: ['order.create', 'payment.collect', 'report.view', 'item.toggle', 'discount.apply'],
  outlets: [
    {
      id: 'outlet-1',
      tenantId: 'tenant-1',
      name: 'Demo Restaurant',
      code: 'REST01',
      businessType: 'RESTAURANT',
      gstin: null,
      address: 'Koramangala',
      modules: { tables: false, kds: false, aggregators: false, dineIn: true },
      settings: { requireDayOpen: true },
    },
  ],
};

const mockMenu = {
  menuVersion: 1,
  generatedAt: '2026-12-07T05:00:00.000Z',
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
      variants: [{ id: 'var-half', name: 'Half', pricePaise: 20000 }],
      addonGroupIds: [],
    },
  ],
  addonGroups: [],
  settings: { pricesIncludeGst: false },
};

test('open day, take a cash sale, record a pay-out, close with ₹50 shortage and reason, and verify Z-report HTML', async ({
  page,
}) => {
  const businessDate = '2026-12-07';
  let dayStatus: 'NOT_OPENED' | 'OPEN' | 'CLOSED' = 'NOT_OPENED';
  let openingCashPaise = 0;
  let cashSalesPaise = 0;
  let payOutsPaise = 0;
  let countedCashPaise: number | null = null;
  let expectedCashPaise: number | null = null;
  let differencePaise: number | null = null;
  let differenceReason: string | null = null;
  let billsCount = 0;
  let grossPaise = 0;
  let taxPaise = 0;
  let grandTotalPaise = 0;
  const cashMovements: Array<{
    id: string;
    tenantId: string;
    outletId: string;
    daySessionId: string;
    type: 'PAY_IN' | 'PAY_OUT';
    amountPaise: number;
    reason: string;
    createdBy: string;
    clientId: string;
    createdAt: string;
  }> = [];

  const createdOrder = {
    id: 'order-dc-1',
    tenantId: 'tenant-1',
    outletId: 'outlet-1',
    clientId: 'client-order-1',
    orderNumber: 1,
    businessDate,
    orderType: 'TAKEAWAY',
    channelId: 'ch-takeaway',
    tableId: null,
    aggregator: null,
    aggregatorOrderRef: null,
    customerName: null,
    customerPhone: null,
    guests: null,
    status: 'OPEN',
    pricesIncludeGst: false,
    gstScheme: 'REGULAR',
    orderDiscount: null,
    serviceCharge: null,
    totals: {
      subtotalPaise: 20000,
      discountPaise: 0,
      taxablePaise: 20000,
      cgstPaise: 500,
      sgstPaise: 500,
      taxPaise: 1000,
      serviceChargePaise: 0,
      serviceChargeTaxPaise: 0,
      roundOffPaise: 0,
      grandTotalPaise: 21000,
    },
    notes: null,
    version: 1,
    createdBy: 'mgr-1',
    readyAt: null,
    closedAt: null,
    createdAt: '2026-12-07T06:00:00.000Z',
    updatedAt: '2026-12-07T06:00:00.000Z',
    items: [
      {
        id: 'oi-1',
        itemId: 'item-1',
        variantId: 'var-half',
        itemName: 'Paneer Tikka',
        variantName: 'Half',
        unitPricePaise: 20000,
        qty: 1,
        taxRateBp: 500,
        addons: [],
        lineDiscount: null,
        lineTotalPaise: 20000,
        taxPaise: 1000,
        status: 'ACTIVE',
      },
    ],
    payments: [],
    invoice: null,
  };

  let currentOrder = { ...createdOrder };

  await page.route('**/api/health', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":"ok"}' });
  });

  await page.route('**/api/auth/pin-login', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        accessToken: 'mgr-token',
        user: {
          id: 'mgr-1',
          name: 'Asha Manager',
          username: 'rest_mgr',
          tenantId: 'tenant-1',
          outletId: 'outlet-1',
          role: 'Manager',
        },
      }),
    });
  });

  await page.route('**/api/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(mockManagerMe),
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

  await page.route('**/api/day-sessions/current*', async (route) => {
    const exp = openingCashPaise + cashSalesPaise - payOutsPaise;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        businessDate,
        outletId: 'outlet-1',
        status: dayStatus,
        session:
          dayStatus === 'NOT_OPENED'
            ? null
            : {
                id: 'ds-1',
                tenantId: 'tenant-1',
                outletId: 'outlet-1',
                businessDate,
                status: dayStatus,
                openedBy: 'mgr-1',
                openedAt: '2026-12-07T04:30:00.000Z',
                openingCashPaise,
                closedBy: dayStatus === 'CLOSED' ? 'mgr-1' : null,
                closedAt: dayStatus === 'CLOSED' ? '2026-12-07T17:30:00.000Z' : null,
                countedCashPaise,
                denominations: null,
                expectedCashPaise: dayStatus === 'CLOSED' ? expectedCashPaise : null,
                differencePaise: dayStatus === 'CLOSED' ? differencePaise : null,
                differenceReason,
                summary: null,
                cashMovements,
              },
        openingCashPaise,
        cashSalesPaise,
        cashRefundsPaise: 0,
        payInsPaise: 0,
        payOutsPaise,
        expectedCashPaise: exp,
        requireDayOpen: true,
        payOutApprovalThresholdPaise: 100000,
        cashDifferenceThresholdPaise: 1000,
      }),
    });
  });

  await page.route('**/api/day-sessions/open', async (route) => {
    const body = route.request().postDataJSON() as { openingCashPaise: number };
    openingCashPaise = body.openingCashPaise;
    dayStatus = 'OPEN';
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'ds-1',
        tenantId: 'tenant-1',
        outletId: 'outlet-1',
        businessDate,
        status: 'OPEN',
        openedBy: 'mgr-1',
        openedAt: '2026-12-07T04:30:00.000Z',
        openingCashPaise,
      }),
    });
  });

  await page.route('**/api/orders', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(currentOrder.status === 'OPEN' && billsCount === 0 ? [] : [currentOrder]),
      });
      return;
    }
    currentOrder = { ...createdOrder };
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify(currentOrder),
    });
  });

  await page.route('**/api/orders/order-dc-1/settle', async (route) => {
    cashSalesPaise += 21000;
    billsCount += 1;
    grossPaise += 20000;
    taxPaise += 1000;
    grandTotalPaise += 21000;
    currentOrder = {
      ...currentOrder,
      status: 'PAID',
      version: 2,
      payments: [
        {
          id: 'pay-1',
          method: 'CASH',
          amountPaise: 21000,
          tenderedPaise: 21000,
          changePaise: 0,
          status: 'COMPLETED',
        },
      ] as never[],
      invoice: {
        id: 'inv-1',
        invoiceNumber: 'REST/26-27/000001',
        status: 'ISSUED',
      } as never,
    };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentOrder),
    });
  });

  await page.route('**/api/day-sessions/ds-1/cash-movements', async (route) => {
    const body = route.request().postDataJSON() as {
      clientId: string;
      type: 'PAY_IN' | 'PAY_OUT';
      amountPaise: number;
      reason: string;
    };
    if (body.type === 'PAY_OUT') {
      payOutsPaise += body.amountPaise;
    }
    const mov = {
      id: 'mov-1',
      tenantId: 'tenant-1',
      outletId: 'outlet-1',
      daySessionId: 'ds-1',
      type: body.type,
      amountPaise: body.amountPaise,
      reason: body.reason,
      createdBy: 'mgr-1',
      clientId: body.clientId,
      createdAt: '2026-12-07T08:00:00.000Z',
    };
    cashMovements.push(mov);
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify(mov),
    });
  });

  await page.route('**/api/day-sessions/ds-1/close', async (route) => {
    const body = route.request().postDataJSON() as {
      countedCashPaise: number;
      differenceReason?: string;
    };
    expectedCashPaise = openingCashPaise + cashSalesPaise - payOutsPaise;
    countedCashPaise = body.countedCashPaise;
    differencePaise = countedCashPaise - expectedCashPaise;
    differenceReason = body.differenceReason ?? null;
    dayStatus = 'CLOSED';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'ds-1',
        status: 'CLOSED',
        expectedCashPaise,
        countedCashPaise,
        differencePaise,
        differenceReason,
      }),
    });
  });

  await page.route('**/api/day-sessions/ds-1/print', async (route) => {
    const exp = expectedCashPaise ?? openingCashPaise + cashSalesPaise - payOutsPaise;
    const cnt = countedCashPaise ?? exp;
    const diff = differencePaise ?? 0;
    const doc = buildDayCloseDocument({
      outletName: 'Demo Restaurant',
      outletCode: 'REST01',
      businessDate,
      openedByName: 'Asha Manager',
      openedAt: '2026-12-07T04:30:00.000Z',
      closedByName: 'Asha Manager',
      closedAt: '2026-12-07T17:30:00.000Z',
      billsCount,
      grossPaise,
      discountsPaise: 0,
      netPaise: grossPaise,
      taxPaise,
      serviceChargePaise: 0,
      roundOffPaise: 0,
      grandTotalPaise,
      paymentMethodTotals: { CASH: cashSalesPaise },
      cancellationsCount: 0,
      creditNotesCount: 0,
      creditNotesPaise: 0,
      voidsCount: 0,
      voidsPaise: 0,
      firstInvoiceNumber: 'REST/26-27/000001',
      lastInvoiceNumber: 'REST/26-27/000001',
      openingCashPaise,
      cashSalesPaise,
      cashRefundsPaise: 0,
      payInsPaise: 0,
      payOutsPaise,
      expectedCashPaise: exp,
      countedCashPaise: cnt,
      differencePaise: diff,
      differenceReason,
    });
    const html = toHtml(doc, { paperWidth: 80 });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ mode: 'BROWSER', html, jobId: null }),
    });
  });

  // 1. Setup outlet & login as Manager
  await page.goto('/');
  await page.getByLabel('Outlet Code').fill('REST01');
  await page.getByRole('button', { name: 'Save Outlet Code' }).click();
  await page.getByLabel('Username').fill('rest_mgr');
  for (const d of ['1', '2', '3', '4']) {
    await page.getByRole('button', { name: d, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Sign In' }).click();

  // 2. Blocking Day Open dialog appears (requireDayOpen is true) -> enter Rs 500
  const openDialog = page.getByRole('dialog', { name: 'Open Business Day' });
  await expect(openDialog).toBeVisible();
  await openDialog.getByLabel('Opening Cash (₹)').fill('500');
  await openDialog.getByRole('button', { name: 'Open Day' }).click();
  await expect(openDialog).toBeHidden();

  // 3. Take a cash sale (Paneer Tikka Half = ₹210.00)
  await page.getByRole('button', { name: 'TAKEAWAY', exact: true }).first().click();
  await page.getByRole('button', { name: /Paneer Tikka/ }).click();
  await page.getByRole('button', { name: 'Bill / Pay' }).click();
  await expect(page.getByTestId('bill-grand-total')).toHaveText('₹210.00');
  await page.getByRole('button', { name: /Settle ₹210\.00/ }).click();
  await expect(page.getByTestId('invoice-number-badge')).toContainText('REST/26-27/000001');

  // 4. Open Day / Cash tab and record Pay-Out of ₹100
  await page.getByRole('button', { name: 'Day / Cash', exact: true }).click();
  await page.getByRole('button', { name: 'Pay-Out', exact: true }).click();
  await page.getByLabel('Amount (₹)').fill('100');
  await page.getByLabel('Reason', { exact: true }).fill('Ice cubes');
  await page.getByRole('button', { name: 'Record Pay-Out' }).click();
  await expect(page.getByText('Ice cubes')).toBeVisible();
  await expect(page.getByTestId('day-close-expected')).toHaveText('₹610.00');

  // 5. Count ₹560 (1 x ₹500, 1 x ₹50, 1 x ₹10) -> ₹50 shortage
  await page.getByLabel('₹500', { exact: true }).fill('1');
  await page.getByLabel('₹50', { exact: true }).fill('1');
  await page.getByLabel('₹10', { exact: true }).fill('1');
  await expect(page.getByTestId('day-close-counted')).toHaveText('₹560.00');
  await expect(page.getByTestId('day-close-difference')).toHaveText('-₹50.00');

  await page.getByLabel(/Difference Reason/).fill('Shortage during rush');
  await page.getByRole('button', { name: 'Close Day & Print Z-Report' }).click();

  // 6. Verify Z-report HTML contains the exact numbers and no customer details
  const zReportHtml = page.getByTestId('z-report-html');
  await expect(zReportHtml).toBeVisible();
  await expect(zReportHtml).toContainText('DAY CLOSE REPORT (Z-REPORT)');
  await expect(zReportHtml).toContainText('Demo Restaurant');
  await expect(zReportHtml).toContainText('₹500.00');
  await expect(zReportHtml).toContainText('₹210.00');
  await expect(zReportHtml).toContainText('₹100.00');
  await expect(zReportHtml).toContainText('₹610.00');
  await expect(zReportHtml).toContainText('₹560.00');
  await expect(zReportHtml).toContainText('-₹50.00');
  await expect(zReportHtml).toContainText('Shortage during rush');
});
