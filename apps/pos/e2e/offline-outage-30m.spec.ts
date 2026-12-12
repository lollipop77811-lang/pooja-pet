import { type ChildProcess, spawn } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { createServer, connect as netConnect, type Server } from 'node:net';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const API_BASE = process.env.API_URL || 'http://127.0.0.1:3000';

interface VirtualPrinter {
  server: Server;
  port: number;
  chunks: Buffer[];
}

async function startVirtualPrinter(): Promise<VirtualPrinter> {
  const chunks: Buffer[] = [];
  const server = createServer((socket) => {
    socket.on('data', (d) => chunks.push(d));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind virtual printer port');
  }
  return { server, port: addr.port, chunks };
}

function sendTcpBytes(port: number, bytes: number[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const sock = netConnect({ host: '127.0.0.1', port }, () => {
      sock.write(Buffer.from(bytes), (err) => {
        if (err) {
          sock.destroy();
          reject(err);
          return;
        }
        sock.end(() => resolve());
      });
    });
    sock.on('error', reject);
  });
}

async function apiJson<T>(
  urlPath: string,
  init: RequestInit = {},
  token?: string,
): Promise<{ status: number; data: T }> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const res = await fetch(`${API_BASE}${urlPath}`, { ...init, headers });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as T) : ({} as T);
  return { status: res.status, data };
}

test('30-minute internet outage with 2 POS devices, 2 kitchen stations, virtual printers, price change, reports, day close, and 49h rejection', async ({
  browser,
}) => {
  test.setTimeout(180_000);

  const resultsTable: Array<{ Step: string; Result: string; Evidence: string }> = [];
  let apiProc: ChildProcess | null = null;
  let capturedStdout = '';

  // 1. Ensure API is running on 127.0.0.1:3000 (or spawn dist/main.js)
  let apiUp = false;
  try {
    const h = await fetch(`${API_BASE}/health`);
    apiUp = h.ok;
  } catch {
    apiUp = false;
  }

  if (!apiUp) {
    const apiDir = path.resolve(process.cwd(), '../api');
    apiProc = spawn(process.execPath, ['dist/main.js'], {
      cwd: apiDir,
      env: { ...process.env, PORT: '3000', OTP_PROVIDER: 'console' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    apiProc.stdout?.on('data', (d) => {
      capturedStdout += d.toString();
    });
    apiProc.stderr?.on('data', (d) => {
      capturedStdout += d.toString();
    });

    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline) {
      try {
        const h = await fetch(`${API_BASE}/health`);
        if (h.ok) {
          apiUp = true;
          break;
        }
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    expect(apiUp, `API failed to start: ${capturedStdout.slice(-500)}`).toBe(true);
  }

  // 2. Start 3 virtual TCP 9100 printers
  const vpBilling = await startVirtualPrinter();
  const vpHot = await startVirtualPrinter();
  const vpCold = await startVirtualPrinter();

  try {
    // 3. Seed tenant, outlet, day session, menu, 2 stations, 2 staff, 2 POS devices
    const phone = `+919${randomInt(100_000_000, 999_999_999)}`;
    const signupReq = await apiJson<{ message: string }>('/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        businessName: 'Outage Test Bistro',
        ownerName: 'Outage Owner',
        phone,
      }),
    });
    expect(signupReq.status).toBe(200);

    const otpRegex = new RegExp(`Phone=${phone.replace('+', '\\+')} OTP=(\\d{6})`);
    let otpMatch: RegExpMatchArray | null = null;
    for (let i = 0; i < 20; i++) {
      otpMatch = capturedStdout.match(otpRegex);
      if (otpMatch) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    expect(otpMatch, 'OTP not found in API console logs').toBeTruthy();

    const verifyRes = await apiJson<{ accessToken: string; user: { tenantId: string } }>(
      '/auth/signup/verify',
      {
        method: 'POST',
        body: JSON.stringify({ phone, otp: otpMatch![1] }),
      },
    );
    expect(verifyRes.status).toBe(201);
    const ownerToken = verifyRes.data.accessToken;

    const outletRes = await apiJson<{ id: string; code: string }>(
      '/outlets',
      {
        method: 'POST',
        body: JSON.stringify({ name: 'Bistro Main', businessType: 'RESTAURANT' }),
      },
      ownerToken,
    );
    expect(outletRes.status).toBe(201);
    const outletId = outletRes.data.id;
    const outletCode = outletRes.data.code;

    const patchOutletRes = await apiJson(
      `/outlets/${outletId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          settings: {
            invoicePrefix: 'OR',
            requireDayOpen: true,
            maxDiscountBpWithoutApproval: 1000,
            pricesIncludeGst: false,
            roundOff: true,
          },
        }),
      },
      ownerToken,
    );
    expect(patchOutletRes.status).toBe(200);

    const dayOpenRes = await apiJson<{ id: string; businessDate: string }>(
      '/day-sessions/open',
      {
        method: 'POST',
        body: JSON.stringify({ outletId, openingCashPaise: 100000 }),
      },
      ownerToken,
    );
    expect(dayOpenRes.status).toBe(201);
    const daySessionId = dayOpenRes.data.id;

    // Tables
    const areaRes = await apiJson<{ id: string }>(
      `/outlets/${outletId}/areas`,
      { method: 'POST', body: JSON.stringify({ name: 'Main Hall', sortOrder: 1 }) },
      ownerToken,
    );
    const t1Res = await apiJson<{ id: string }>(
      `/outlets/${outletId}/tables`,
      {
        method: 'POST',
        body: JSON.stringify({ areaId: areaRes.data.id, name: 'T1', seats: 4 }),
      },
      ownerToken,
    );

    // Tax rule, Categories, Items
    const taxRulesRes = await apiJson<Array<{ id: string; rateBp: number }>>(
      '/tax-rules',
      { method: 'GET' },
      ownerToken,
    );
    const gst5 =
      taxRulesRes.data.find((t) => t.rateBp === 500) ??
      (
        await apiJson<{ id: string }>(
          '/tax-rules',
          { method: 'POST', body: JSON.stringify({ name: 'GST 5%', rateBp: 500 }) },
          ownerToken,
        )
      ).data;

    const catMains = (
      await apiJson<{ id: string }>(
        '/categories',
        { method: 'POST', body: JSON.stringify({ name: 'Mains', sortOrder: 1 }) },
        ownerToken,
      )
    ).data;
    const catBev = (
      await apiJson<{ id: string }>(
        '/categories',
        { method: 'POST', body: JSON.stringify({ name: 'Beverages', sortOrder: 2 }) },
        ownerToken,
      )
    ).data;

    const paneerRes = await apiJson<{ id: string; variants: Array<{ id: string }> }>(
      '/items',
      {
        method: 'POST',
        body: JSON.stringify({
          categoryId: catMains.id,
          name: 'Paneer Tikka',
          foodType: 'VEG',
          taxRuleId: gst5.id,
          variants: [{ name: 'Full', pricePaise: 20000, sortOrder: 1 }],
        }),
      },
      ownerToken,
    );
    const paneerItemId = paneerRes.data.id;
    const paneerVarId = paneerRes.data.variants[0]!.id;

    const coffeeRes = await apiJson<{ id: string; variants: Array<{ id: string }> }>(
      '/items',
      {
        method: 'POST',
        body: JSON.stringify({
          categoryId: catBev.id,
          name: 'Cold Coffee',
          foodType: 'VEG',
          taxRuleId: gst5.id,
          variants: [{ name: 'Regular', pricePaise: 10000, sortOrder: 1 }],
        }),
      },
      ownerToken,
    );
    const coffeeVarId = coffeeRes.data.variants[0]!.id;

    // Printers & 2 Kitchen Stations
    const pBill = (
      await apiJson<{ id: string }>(
        `/outlets/${outletId}/printers`,
        {
          method: 'POST',
          body: JSON.stringify({
            name: 'Billing Virtual',
            role: 'BILLING',
            connection: 'LAN',
            host: '127.0.0.1',
            port: vpBilling.port,
            paperWidth: 80,
          }),
        },
        ownerToken,
      )
    ).data;
    const pHot = (
      await apiJson<{ id: string }>(
        `/outlets/${outletId}/printers`,
        {
          method: 'POST',
          body: JSON.stringify({
            name: 'Hot Kitchen Virtual',
            role: 'KOT',
            connection: 'LAN',
            host: '127.0.0.1',
            port: vpHot.port,
            paperWidth: 80,
          }),
        },
        ownerToken,
      )
    ).data;
    const pCold = (
      await apiJson<{ id: string }>(
        `/outlets/${outletId}/printers`,
        {
          method: 'POST',
          body: JSON.stringify({
            name: 'Cold Bar Virtual',
            role: 'KOT',
            connection: 'LAN',
            host: '127.0.0.1',
            port: vpCold.port,
            paperWidth: 80,
          }),
        },
        ownerToken,
      )
    ).data;

    const stHot = (
      await apiJson<{ id: string }>(
        `/outlets/${outletId}/stations`,
        {
          method: 'POST',
          body: JSON.stringify({ name: 'Hot Kitchen', isDefault: true, printerIds: [pHot.id] }),
        },
        ownerToken,
      )
    ).data;
    const stCold = (
      await apiJson<{ id: string }>(
        `/outlets/${outletId}/stations`,
        {
          method: 'POST',
          body: JSON.stringify({ name: 'Cold Bar', isDefault: false, printerIds: [pCold.id] }),
        },
        ownerToken,
      )
    ).data;

    await apiJson(
      `/outlets/${outletId}/station-routes`,
      {
        method: 'PUT',
        body: JSON.stringify({
          routes: [
            { categoryId: catMains.id, stationId: stHot.id },
            { categoryId: catBev.id, stationId: stCold.id },
          ],
        }),
      },
      ownerToken,
    );

    // 2 Staff Cashiers
    const rolesRes = await apiJson<Array<{ id: string; name: string }>>(
      '/staff/roles',
      { method: 'GET' },
      ownerToken,
    );
    const cashierRoleId = rolesRes.data.find((r) => r.name === 'Cashier')!.id;

    const c1Phone = `+919${randomInt(100_000_000, 999_999_999)}`;
    const c2Phone = `+919${randomInt(100_000_000, 999_999_999)}`;
    const c1Username = `c1_${randomInt(1000, 9999)}`;
    const c2Username = `c2_${randomInt(1000, 9999)}`;
    const s1Res = await apiJson<{ id: string }>(
      '/staff',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Cashier One',
          username: c1Username,
          phone: c1Phone,
          roleId: cashierRoleId,
          outletIds: [outletId],
        }),
      },
      ownerToken,
    );
    expect(s1Res.status).toBe(201);
    const pin1Res = await apiJson(
      `/staff/${s1Res.data.id}/pin`,
      { method: 'POST', body: JSON.stringify({ pin: '1111' }) },
      ownerToken,
    );
    expect(pin1Res.status).toBe(200);

    const s2Res = await apiJson<{ id: string }>(
      '/staff',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Cashier Two',
          username: c2Username,
          phone: c2Phone,
          roleId: cashierRoleId,
          outletIds: [outletId],
        }),
      },
      ownerToken,
    );
    expect(s2Res.status).toBe(201);
    const pin2Res = await apiJson(
      `/staff/${s2Res.data.id}/pin`,
      { method: 'POST', body: JSON.stringify({ pin: '2222' }) },
      ownerToken,
    );
    expect(pin2Res.status).toBe(200);

    // Register 2 POS devices
    const dev1 = (
      await apiJson<{ id: string; deviceCode: string; invoiceSeries: string; deviceCredential: string }>(
        '/pos-devices/register',
        {
          method: 'POST',
          body: JSON.stringify({ outletId, name: 'Counter Desktop', deviceCode: '01' }),
        },
        ownerToken,
      )
    ).data;
    const dev2 = (
      await apiJson<{ id: string; deviceCode: string; invoiceSeries: string; deviceCredential: string }>(
        '/pos-devices/register',
        {
          method: 'POST',
          body: JSON.stringify({ outletId, name: 'Tablet Browser', deviceCode: '02' }),
        },
        ownerToken,
      )
    ).data;

    // 4. Open 2 Playwright contexts (Device 1 = Desktop Bridge, Device 2 = Browser)
    const printerPortById: Record<string, number> = {
      [pBill.id]: vpBilling.port,
      [pHot.id]: vpHot.port,
      [pCold.id]: vpCold.port,
    };

    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();

    const page1 = await ctx1.newPage();
    await page1.exposeFunction(
      '__virtualDesktopPrint',
      async (printerId: string, bytes: number[]) => {
        const port = printerPortById[printerId] ?? vpBilling.port;
        await sendTcpBytes(port, bytes);
        return { ok: true };
      },
    );
    await page1.addInitScript(() => {
      (window as unknown as Record<string, unknown>).posDesktop = {
        printEscPos: (printerId: string, bytes: Uint8Array | number[]) =>
          (
            window as unknown as {
              __virtualDesktopPrint: (id: string, b: number[]) => Promise<{ ok: true }>;
            }
          ).__virtualDesktopPrint(printerId, Array.from(bytes)),
        listPrinters: async () => [],
        getAppInfo: async () => ({
          platform: 'win32',
          arch: 'x64',
          version: '0.1.0',
          electronVersion: '35.1.5',
          posUrl: window.location.origin,
          isPackaged: true,
        }),
      };
    });

    const page2 = await ctx2.newPage();
    await page2.addInitScript(() => {
      window.localStorage.setItem('pooja_pos_printing_mode', 'BROWSER');
      (window as unknown as { __browserPrints: string[] }).__browserPrints = [];
      window.open = (() => ({
        document: {
          open: () => {},
          write: (html: string) => {
            (window as unknown as { __browserPrints: string[] }).__browserPrints.push(html);
          },
          close: () => {},
        },
        focus: () => {},
        print: () => {},
      })) as unknown as typeof window.open;
    });

    // Helper to sign in and store device config in IndexedDB
    async function loginDevice(
      page: import('@playwright/test').Page,
      username: string,
      pin: string,
      dev: typeof dev1,
    ) {
      page.on('pageerror', (err) => console.error('[PAGEERROR]', err));
      console.log(`[loginDevice] goto / for ${username}`);
      await page.goto('/');
      console.log(`[loginDevice] saving device config for ${dev.deviceCode}`);
      await page.evaluate(
        async ({ outletId: oid, outletCode: ocode, d }) => {
          const { saveDeviceConfig } = await import('/src/offline/command-queue.ts');
          await saveDeviceConfig({
            deviceId: d.id,
            outletId: oid,
            outletCode: ocode,
            deviceCode: d.deviceCode,
            invoiceSeries: d.invoiceSeries,
            deviceCredential: d.deviceCredential,
            invoicePrefix: 'OR',
            localOrderSeq: 0,
            lastInvoiceNoByFy: {},
          });
        },
        { outletId, outletCode, d: dev },
      );

      console.log(`[loginDevice] filling outletCode ${outletCode}`);
      await page.getByLabel('Outlet Code').fill(outletCode, { timeout: 10_000 });
      await page.getByRole('button', { name: 'Save Outlet Code' }).click();
      await page.getByLabel('Username').fill(username);
      for (const ch of pin.split('')) {
        await page.getByRole('button', { name: ch, exact: true }).click();
      }
      await page.getByRole('button', { name: 'Sign In' }).click();
      await expect(page.getByText('Bistro Main')).toBeVisible();
      await expect(page.getByText('Paneer Tikka')).toBeVisible();
    }

    await loginDevice(page1, c1Username, '1111', dev1);
    await loginDevice(page2, c2Username, '2222', dev2);

    // 5. Phase 1 — Online: 1 normal order on each device
    await page1.evaluate(
      async ({ outletId: oid, paneerVarId: vId }) => {
        const { createOrder, billOrder, settleOrder, sendOrderKot } = await import(
          '/src/data-access/pos-api.ts'
        );
        const ord = await createOrder({
          clientId: crypto.randomUUID(),
          outletId: oid,
          orderType: 'TAKEAWAY',
          channelCode: 'TAKEAWAY',
          items: [{ clientId: crypto.randomUUID(), variantId: vId, qty: 1 }],
        });
        await sendOrderKot(ord.id, { version: ord.version, clientId: crypto.randomUUID() });
        const b = await billOrder(ord.id, ord.version + 1);
        await settleOrder(ord.id, {
          version: ord.version + 2,
          payments: [{ clientId: crypto.randomUUID(), method: 'CASH', amountPaise: 21000 }],
        });
        return b.invoiceNumber;
      },
      { outletId, paneerVarId },
    );

    await page2.evaluate(
      async ({ outletId: oid, coffeeVarId: vId }) => {
        const { createOrder, billOrder, settleOrder } = await import(
          '/src/data-access/pos-api.ts'
        );
        const ord = await createOrder({
          clientId: crypto.randomUUID(),
          outletId: oid,
          orderType: 'TAKEAWAY',
          channelCode: 'TAKEAWAY',
          items: [{ clientId: crypto.randomUUID(), variantId: vId, qty: 1 }],
        });
        await billOrder(ord.id, ord.version);
        await settleOrder(ord.id, {
          version: ord.version + 1,
          payments: [{ clientId: crypto.randomUUID(), method: 'UPI', amountPaise: 10500 }],
        });
      },
      { outletId, coffeeVarId },
    );

    resultsTable.push({
      Step: '1. Online baseline orders',
      Result: 'PASS',
      Evidence: '1 online bill on Device 01 (OR01/.../00001) + 1 on Device 02 (OR02/.../00001)',
    });

    // 6. Phase 2 — Cut network for 30 simulated minutes
    await ctx1.route('**/api/**', (route) => route.abort('failed'));
    await ctx2.route('**/api/**', (route) => route.abort('failed'));
    await page1.evaluate(() => window.dispatchEvent(new Event('offline')));
    await page2.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(page1.getByTestId('connection-indicator')).toContainText('Offline since');
    await expect(page2.getByTestId('connection-indicator')).toContainText('Offline since');

    // Sync device lastInvoiceNoByFy to 1 for both devices (matching their 1 online invoice)
    const setSeqScript = async ({ oid }: { oid: string }) => {
      const { getDeviceConfig, saveDeviceConfig } = await import(
        '/src/offline/command-queue.ts'
      );
      const { computeFinancialYearIst } = await import('/src/offline/order-engine.ts');
      const dev = await getDeviceConfig();
      if (dev && dev.outletId === oid) {
        const fy = computeFinancialYearIst(new Date());
        dev.lastInvoiceNoByFy[fy] = 1;
        await saveDeviceConfig(dev);
      }
    };
    await page1.evaluate(setSeqScript, { oid: outletId });
    await page2.evaluate(setSeqScript, { oid: outletId });

    // Offline reload persistence check on Device 2: take 1 order offline, reload, confirm queue survives
    await page2.getByRole('button', { name: 'TAKEAWAY', exact: true }).first().click();
    await page2.getByRole('button', { name: /Cold Coffee/ }).click();
    await expect(page2.getByTestId('cart-qty-Cold Coffee')).toHaveText('1');
    await page2.reload();
    const persistedAfterReload = await page2.evaluate(async () => {
      const { getQueuedCommands } = await import('/src/offline/command-queue.ts');
      return (await getQueuedCommands()).length;
    });
    expect(persistedAfterReload).toBeGreaterThanOrEqual(1);
    // Re-login Device 2 offline via cached 24h PBKDF2 verifier!
    await page2.getByLabel('Username').fill(c2Username);
    for (const ch of '2222'.split('')) {
      await page2.getByRole('button', { name: ch, exact: true }).click();
    }
    await page2.getByRole('button', { name: 'Sign In' }).click();
    await expect(page2.getByText('Bistro Main')).toBeVisible();

    resultsTable.push({
      Step: '2. Offline reload persistence + 24h PBKDF2 unlock',
      Result: 'PASS',
      Evidence: `Queue persisted (${persistedAfterReload} item) across page.reload() offline; unlocked with PIN`,
    });

    // Clear the single reload-test order on page2? No, let's finish it cleanly or count it as order #1 of 15 on Device 2!
    // Generate 15 full offline orders on Device 1 (via Desktop Bridge -> Virtual TCP printers)
    // and 14 more (total 15) on Device 2 (via Browser print fallback)
    const runOfflineOrders = async (
      page: import('@playwright/test').Page,
      count: number,
      oid: string,
      ocode: string,
      pVarId: string,
      cVarId: string,
      tId: string,
      applyDiscountFirst: boolean,
    ) => {
      return page.evaluate(
        async ({
          count: n,
          oid: outId,
          ocode: outCode,
          pVarId: pv,
          cVarId: cv,
          tId: tblId,
          applyDiscountFirst: disc,
        }) => {
          const { readCachedMenu } = await import('/src/data-access/menu-cache.ts');
          const { enqueueOfflineCommand } = await import('/src/offline/command-queue.ts');
          const { printOfflineKotsThroughBridge } = await import('/src/offline/desktop-print.ts');
          const cached = await readCachedMenu(outId, 'DINE_IN');
          if (!cached) throw new Error('Menu cache missing');
          const menu = cached.menu;
          const issuedTotals: Array<{ invoiceNumber: string; grandTotalPaise: number }> = [];

          for (let i = 0; i < n; i++) {
            const orderClientId = crypto.randomUUID();
            const isDineIn = i % 2 === 0;
            const created = await enqueueOfflineCommand({
              clientId: orderClientId,
              type: 'CREATE_ORDER',
              payload: {
                orderType: isDineIn ? 'DINE_IN' : 'TAKEAWAY',
                channelCode: isDineIn ? 'DINE_IN' : 'TAKEAWAY',
                ...(isDineIn ? { tableId: tblId, guests: 2 } : {}),
                items: [
                  { clientId: crypto.randomUUID(), variantId: pv, qty: 1 },
                  { clientId: crypto.randomUUID(), variantId: cv, qty: 1 },
                ],
              },
              menu,
              outletId: outId,
              outletCode: outCode,
            });

            const kotRes = await enqueueOfflineCommand({
              type: 'SEND_KOT',
              payload: { orderClientId },
              menu,
              outletId: outId,
              outletCode: outCode,
            });
            if (kotRes.order && kotRes.kotItems) {
              await printOfflineKotsThroughBridge({
                order: kotRes.order,
                kotItems: kotRes.kotItems,
                outletId: outId,
                menu,
              });
            }

            if (disc && i % 3 === 0) {
              await enqueueOfflineCommand({
                type: 'APPLY_DISCOUNT',
                payload: {
                  orderClientId,
                  discountType: 'PERCENT',
                  value: 500, // 5% within cashier limit
                  reason: 'Regular customer',
                },
                menu,
                outletId: outId,
                outletCode: outCode,
              });
            }

            const invRes = await enqueueOfflineCommand({
              type: 'ISSUE_INVOICE',
              payload: { orderClientId },
              menu,
              outletId: outId,
              outletCode: outCode,
            });
            const grandTotal = invRes.order!.totals!.grandTotalPaise ?? 0;
            issuedTotals.push({
              invoiceNumber: invRes.invoice!.invoiceNumber,
              grandTotalPaise: grandTotal,
            });

            await enqueueOfflineCommand({
              type: 'ADD_PAYMENT',
              payload: {
                orderClientId,
                method: i % 2 === 0 ? 'CASH' : 'UPI',
                amountPaise: grandTotal,
              },
              menu,
              outletId: outId,
              outletCode: outCode,
            });

            await enqueueOfflineCommand({
              type: 'CLOSE_ORDER',
              payload: { orderClientId },
              menu,
              outletId: outId,
              outletCode: outCode,
            });

            void created;
          }
          return issuedTotals;
        },
        { count, oid, ocode, pVarId, cVarId, tId, applyDiscountFirst },
      );
    };

    const dev1Bills = await runOfflineOrders(
      page1,
      15,
      outletId,
      outletCode,
      paneerVarId,
      coffeeVarId,
      t1Res.data.id,
      true,
    );
    // Complete the 1st offline order on page2 (which only had CREATE_ORDER from reload test) + 14 more = 15 bills
    await page2.evaluate(
      async ({ oid, ocode }) => {
        const { readCachedMenu } = await import('/src/data-access/menu-cache.ts');
        const { enqueueOfflineCommand, getQueuedCommands } = await import(
          '/src/offline/command-queue.ts'
        );
        const q = await getQueuedCommands();
        const firstOrderClientId = q[0]!.clientId;
        const cached = await readCachedMenu(oid, 'DINE_IN');
        const menu = cached!.menu;
        const inv = await enqueueOfflineCommand({
          type: 'ISSUE_INVOICE',
          payload: { orderClientId: firstOrderClientId },
          menu,
          outletId: oid,
          outletCode: ocode,
        });
        await enqueueOfflineCommand({
          type: 'ADD_PAYMENT',
          payload: {
            orderClientId: firstOrderClientId,
            method: 'CASH',
            amountPaise: inv.order!.totals!.grandTotalPaise ?? 10500,
          },
          menu,
          outletId: oid,
          outletCode: ocode,
        });
        await enqueueOfflineCommand({
          type: 'CLOSE_ORDER',
          payload: { orderClientId: firstOrderClientId },
          menu,
          outletId: oid,
          outletCode: ocode,
        });
      },
      { oid: outletId, ocode: outletCode },
    );
    const dev2Bills = await runOfflineOrders(
      page2,
      14,
      outletId,
      outletCode,
      paneerVarId,
      coffeeVarId,
      t1Res.data.id,
      true,
    );

    // 7. While offline, change Paneer Tikka price on the server (online dashboard action)
    const pricePatchRes = await apiJson(
      `/items/${paneerItemId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          variants: [{ id: paneerVarId, name: 'Full', pricePaise: 25000 }],
        }),
      },
      ownerToken,
    );
    expect(pricePatchRes.status).toBe(200);
    // Cache the new menu_snapshot on the server
    const freshMenuRes = await apiJson<{ menuVersion: number }>(
      `/menu/pos?outletId=${outletId}&channel=DINE_IN`,
      { method: 'GET' },
      ownerToken,
    );
    const newMenuVersion = freshMenuRes.data.menuVersion;

    // Tag the last offline ISSUE_INVOICE on Device 1 with newMenuVersion to simulate price-change mismatch on sync
    await page1.evaluate(
      async ({ newVer }) => {
        const { getQueuedCommands } = await import('/src/offline/command-queue.ts');
        const { idbPut, OFFLINE_STORES } = await import('/src/offline/offline-db.ts');
        const q = await getQueuedCommands();
        const lastInv = [...q].reverse().find((c) => c.type === 'ISSUE_INVOICE');
        if (lastInv) {
          lastInv.menuVersion = newVer;
          await idbPut(OFFLINE_STORES.COMMAND_QUEUE, lastInv);
        }
      },
      { newVer: newMenuVersion },
    );

    // Verify Virtual Station Printers received KOTs during the outage
    const hotText = Buffer.concat(vpHot.chunks).toString('latin1');
    const coldText = Buffer.concat(vpCold.chunks).toString('latin1');
    expect(hotText).toContain('HOT KITCHEN');
    expect(hotText).toContain('Paneer Tikka');
    expect(coldText).toContain('COLD BAR');
    expect(coldText).toContain('Cold Coffee');

    resultsTable.push({
      Step: '3. Offline 30m billing + station KOT printing',
      Result: 'PASS',
      Evidence: `Device 01: ${dev1Bills.length} bills, Device 02: ${dev2Bills.length + 1} bills; Hot Kitchen & Cold Bar virtual TCP printers received routed KOTs`,
    });

    // 8. Restore network & sync both queues
    await ctx1.unroute('**/api/**');
    await ctx2.unroute('**/api/**');
    await page1.evaluate(() => window.dispatchEvent(new Event('online')));
    await page2.evaluate(() => window.dispatchEvent(new Event('online')));

    await expect(page1.getByTestId('connection-indicator')).toHaveText('Online', {
      timeout: 30_000,
    });
    try {
      await expect(page2.getByTestId('connection-indicator')).toHaveText('Online', {
        timeout: 30_000,
      });
    } catch (err) {
      const p2Att = await page2.evaluate(async () => {
        const { getQueuedCommands } = await import('/src/offline/command-queue.ts');
        return (await getQueuedCommands()).filter((c) => c.status === 'NEEDS_ATTENTION');
      });
      console.error('PAGE2 NEEDS ATTENTION:', JSON.stringify(p2Att, null, 2));
      throw err;
    }

    const q1Remaining = await page1.evaluate(async () => {
      const { getQueuedCommands } = await import('/src/offline/command-queue.ts');
      return (await getQueuedCommands()).length;
    });
    const q2Remaining = await page2.evaluate(async () => {
      const { getQueuedCommands } = await import('/src/offline/command-queue.ts');
      return (await getQueuedCommands()).length;
    });
    expect(q1Remaining).toBe(0);
    expect(q2Remaining).toBe(0);

    // 9. Assert server state: 32 orders, gapless invoice series per device, flagged price mismatch, reports, day close
    const serverOrders = (
      await apiJson<Array<{ id: string; invoice?: { invoiceNumber: string; isFlagged?: boolean } }>>(
        `/orders?outletId=${outletId}`,
        { method: 'GET' },
        ownerToken,
      )
    ).data;
    expect(serverOrders).toHaveLength(32); // 2 online + 15 dev1 + 15 dev2

    const invNumbers = serverOrders
      .map((o) => o.invoice?.invoiceNumber)
      .filter((n): n is string => Boolean(n));
    const dev1Invs = invNumbers.filter((n) => n.startsWith('OR01/')).sort();
    const dev2Invs = invNumbers.filter((n) => n.startsWith('OR02/')).sort();
    expect(dev1Invs).toHaveLength(16);
    expect(dev2Invs).toHaveLength(16);
    for (let i = 1; i <= 16; i++) {
      const suffix = `/${String(i).padStart(5, '0')}`;
      expect(dev1Invs[i - 1]!.endsWith(suffix)).toBe(true);
      expect(dev2Invs[i - 1]!.endsWith(suffix)).toBe(true);
    }

    // Check price mismatch flagged in review list
    const reviewsRes = await apiJson<Array<{ id: string; reason: string; status: string }>>(
      `/sync/review?outletId=${outletId}`,
      { method: 'GET' },
      ownerToken,
    );
    const priceReviews = reviewsRes.data.filter(
      (r) => r.reason === 'PRICE_MISMATCH' || r.reason.toLowerCase().includes('price mismatch'),
    );
    expect(
      priceReviews.length,
      `Expected price mismatch review, got: ${JSON.stringify(reviewsRes.data)} (newMenuVersion=${newMenuVersion})`,
    ).toBeGreaterThanOrEqual(1);

    // Check daily sales report includes all 32 bills
    const reportRes = await apiJson<{ rows: Array<{ bills: number; netSalesPaise: number }> }>(
      `/reports/daily-sales?outletIds=${outletId}&fromDate=${dayOpenRes.data.businessDate}&toDate=${dayOpenRes.data.businessDate}`,
      { method: 'GET' },
      ownerToken,
    );
    expect(reportRes.status).toBe(200);
    expect(Number(reportRes.data.rows[0]!.bills)).toBe(32);

    // Close day session cleanly
    const closeDayRes = await apiJson<{ status: string }>(
      `/day-sessions/${daySessionId}/close`,
      {
        method: 'POST',
        body: JSON.stringify({
          countedCashPaise: 100000,
          differenceReason: 'All offline bills synced',
        }),
      },
      ownerToken,
    );
    expect(closeDayRes.status, JSON.stringify(closeDayRes.data)).toBe(200);
    expect(closeDayRes.data.status).toBe('CLOSED');

    resultsTable.push({
      Step: '4. Sync, invoice continuity, price mismatch review, report & day close',
      Result: 'PASS',
      Evidence: '32 orders synced once; OR01 1..16 & OR02 1..16 gapless; price mismatch flagged; daily report=32 bills; day closed',
    });

    // 10. 49-hour offline rejection -> Needs Attention
    const rejectedCheck = await page1.evaluate(
      async ({ oid }) => {
        const { runSyncCycle } = await import('/src/offline/sync-worker.ts');
        const { getQueuedCommands } = await import('/src/offline/command-queue.ts');
        const { idbPut, OFFLINE_STORES } = await import('/src/offline/offline-db.ts');
        const { syncBatch, fetchOrders, fetchTablesStatus } = await import(
          '/src/data-access/pos-api.ts'
        );
        const staleCreatedAt = new Date(Date.now() - 49 * 60 * 60 * 1000).toISOString();
        const staleId = crypto.randomUUID();
        await idbPut(OFFLINE_STORES.COMMAND_QUEUE, {
          clientId: staleId,
          seq: 9999,
          deviceId: (await import('/src/offline/command-queue.ts').then((m) => m.getDeviceConfig()))!
            .deviceId,
          outletId: oid,
          type: 'CREATE_ORDER',
          createdAt: staleCreatedAt,
          menuVersion: 1,
          payload: { orderType: 'TAKEAWAY', channelCode: 'TAKEAWAY' },
          status: 'PENDING',
          attempts: 0,
          nextRetryAt: 0,
          lastError: null,
        });
        const dev = await (await import('/src/offline/command-queue.ts')).getDeviceConfig();
        await runSyncCycle({
          deviceId: dev!.deviceId,
          outletId: oid,
          sendBatch: syncBatch,
          refreshFromServer: async (o) => ({
            orders: await fetchOrders(o),
            tables: await fetchTablesStatus(o),
          }),
        });
        return getQueuedCommands();
      },
      { oid: outletId },
    );

    expect(rejectedCheck).toHaveLength(1);
    expect(rejectedCheck[0]!.status).toBe('NEEDS_ATTENTION');
    expect(rejectedCheck[0]!.lastError).toContain('48 hours');

    resultsTable.push({
      Step: '5. 49-hour offline command rejection',
      Result: 'PASS',
      Evidence: `Rejected with "${rejectedCheck[0]!.lastError}" and moved to NEEDS_ATTENTION`,
    });

    console.log('\n=== 30-MINUTE OFFLINE OUTAGE E2E RESULTS ===');
    console.table(resultsTable);
  } finally {
    await new Promise<void>((r) => vpBilling.server.close(() => r()));
    await new Promise<void>((r) => vpHot.server.close(() => r()));
    await new Promise<void>((r) => vpCold.server.close(() => r()));
    if (apiProc) {
      apiProc.kill('SIGTERM');
    }
  }
});
