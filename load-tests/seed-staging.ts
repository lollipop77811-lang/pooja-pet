/* eslint-disable no-console */
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Staging Load Test Seeder (50 outlets, 2 POS devices + 1 KDS each, 100 menu items per outlet).
 * Rule 65: Never run against production.
 */

const BASE_URL = (process.env.LOAD_TEST_API_URL ?? 'http://localhost:3001').replace(/\/$/, '');
const OUTLET_COUNT = Number(process.env.LOAD_TEST_OUTLETS ?? 50);
const ITEMS_PER_OUTLET = Number(process.env.LOAD_TEST_ITEMS_PER_OUTLET ?? 100);

function assertNotProduction() {
  if (process.env.NODE_ENV === 'production' && process.env.LOAD_TEST_ALLOW_STAGING !== 'true') {
    throw new Error('Refusing to seed when NODE_ENV=production without LOAD_TEST_ALLOW_STAGING=true.');
  }
  const lower = BASE_URL.toLowerCase();
  if (
    (lower.includes('prod') || lower.includes('api.')) &&
    !lower.includes('staging') &&
    !lower.includes('localhost') &&
    !lower.includes('127.0.0.1')
  ) {
    throw new Error(`Refusing to seed non-staging target URL: ${BASE_URL}`);
  }
}

async function api<T>(path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${BASE_URL}${path}`, { ...init, headers });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${init.method ?? 'GET'} ${path} -> ${res.status}: ${text}`);
  }
  return text ? (JSON.parse(text) as T) : ({} as T);
}

interface FixtureDevice {
  deviceId: string;
  deviceCode: string;
  deviceCredential: string;
  posToken: string;
}

interface FixtureOutlet {
  outletId: string;
  outletCode: string;
  businessType: 'CLOUD_KITCHEN' | 'RESTAURANT';
  channelId: string;
  stationId: string;
  staffUsername: string;
  staffPin: string;
  items: Array<{ itemId: string; variantId: string; name: string }>;
  devices: FixtureDevice[];
}

async function main() {
  assertNotProduction();
  console.log(`Seeding ${OUTLET_COUNT} outlets at ${BASE_URL}...`);

  const runSuffix = Date.now().toString().slice(-6);
  const phone = `+9198${runSuffix}01`;

  // 1. Signup & verify owner (assumes OTP_PROVIDER=console or LOAD_TEST_OWNER_TOKEN provided)
  let ownerToken = process.env.LOAD_TEST_OWNER_TOKEN ?? '';
  let tenantId = process.env.LOAD_TEST_TENANT_ID ?? '';

  if (!ownerToken) {
    await api('/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        businessName: `LoadTest Group ${runSuffix}`,
        ownerName: 'Load Test Owner',
        phone,
      }),
    });

    const otp = process.env.LOAD_TEST_STATIC_OTP ?? '123456';
    const verify = await api<{ accessToken: string; user: { tenantId: string } }>(
      '/auth/signup/verify',
      {
        method: 'POST',
        body: JSON.stringify({ phone, otp }),
      },
    );
    ownerToken = verify.accessToken;
    tenantId = verify.user.tenantId;
  }

  const taxRule = await api<{ id: string }>(
    '/tax-rules',
    {
      method: 'POST',
      body: JSON.stringify({ name: 'GST 5%', rateBp: 500 }),
    },
    ownerToken,
  );

  const outlets: FixtureOutlet[] = [];

  for (let i = 1; i <= OUTLET_COUNT; i++) {
    const businessType = i % 2 === 0 ? 'RESTAURANT' : 'CLOUD_KITCHEN';
    const code = `LT${String(i).padStart(3, '0')}`;
    const outlet = await api<{ id: string; code: string }>(
      '/outlets',
      {
        method: 'POST',
        body: JSON.stringify({
          name: `Load Outlet ${i}`,
          code,
          businessType,
          timezone: 'Asia/Kolkata',
        }),
      },
      ownerToken,
    );

    await api(
      `/outlets/${outlet.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          settings: {
            invoicePrefix: `L${String(i).padStart(2, '0')}`,
            requireDayOpen: true,
          },
        }),
      },
      ownerToken,
    );

    const channels = await api<Array<{ id: string; type: string }>>(
      `/sales-channels?outletId=${outlet.id}`,
      {},
      ownerToken,
    );
    const defaultChannel = channels[0];
    if (!defaultChannel) {
      throw new Error(`No default sales channel found for outlet ${outlet.id}`);
    }

    const station = await api<{ id: string }>(
      `/outlets/${outlet.id}/stations`,
      {
        method: 'POST',
        body: JSON.stringify({ name: 'Main Kitchen', code: 'MAIN' }),
      },
      ownerToken,
    );

    await api(
      `/day-sessions/open`,
      {
        method: 'POST',
        body: JSON.stringify({ outletId: outlet.id, openingCashPaise: 500000 }),
      },
      ownerToken,
    );

    const staffUsername = `cashier_${i}`;
    const staffPin = '1234';
    const staff = await api<{ id: string }>(
      '/staff',
      {
        method: 'POST',
        body: JSON.stringify({
          name: `Cashier ${i}`,
          username: staffUsername,
          role: 'CASHIER',
          outletIds: [outlet.id],
        }),
      },
      ownerToken,
    );
    await api(
      `/staff/${staff.id}/pin`,
      {
        method: 'POST',
        body: JSON.stringify({ pin: staffPin }),
      },
      ownerToken,
    );

    // Seed 5 categories x 20 items = 100 items
    const items: FixtureOutlet['items'] = [];
    const categoryCount = 5;
    const perCat = Math.ceil(ITEMS_PER_OUTLET / categoryCount);
    for (let c = 1; c <= categoryCount; c++) {
      const cat = await api<{ id: string }>(
        '/categories',
        {
          method: 'POST',
          body: JSON.stringify({
            outletId: outlet.id,
            name: `Category ${c}`,
            sortOrder: c,
          }),
        },
        ownerToken,
      );

      for (let m = 1; m <= perCat && items.length < ITEMS_PER_OUTLET; m++) {
        const idx = items.length + 1;
        const created = await api<{ id: string; variants: Array<{ id: string }> }>(
          '/items',
          {
            method: 'POST',
            body: JSON.stringify({
              outletId: outlet.id,
              categoryId: cat.id,
              name: `Dish ${idx}`,
              foodType: idx % 3 === 0 ? 'NON_VEG' : 'VEG',
              taxRuleId: taxRule.id,
              variants: [{ name: 'Regular', pricePaise: 15000 + (idx % 10) * 1000 }],
            }),
          },
          ownerToken,
        );
        items.push({
          itemId: created.id,
          variantId: created.variants[0].id,
          name: `Dish ${idx}`,
        });
      }
    }

    // Register 2 POS devices
    const devices: FixtureDevice[] = [];
    for (const deviceCode of ['D1', 'D2']) {
      const reg = await api<{ id: string; deviceCode: string; deviceCredential: string }>(
        '/pos-devices/register',
        {
          method: 'POST',
          body: JSON.stringify({
            outletId: outlet.id,
            name: `Counter ${deviceCode}`,
            deviceCode,
          }),
        },
        ownerToken,
      );

      const pinRes = await api<{ accessToken: string }>('/auth/pin-login', {
        method: 'POST',
        body: JSON.stringify({
          outletCode: outlet.code,
          username: staffUsername,
          pin: staffPin,
          deviceId: reg.id,
          deviceCredential: reg.deviceCredential,
        }),
      });

      devices.push({
        deviceId: reg.id,
        deviceCode: reg.deviceCode,
        deviceCredential: reg.deviceCredential,
        posToken: pinRes.accessToken,
      });
    }

    outlets.push({
      outletId: outlet.id,
      outletCode: outlet.code,
      businessType,
      channelId: defaultChannel.id,
      stationId: station.id,
      staffUsername,
      staffPin,
      items,
      devices,
    });

    if (i % 10 === 0) {
      console.log(`Seeded ${i}/${OUTLET_COUNT} outlets...`);
    }
  }

  const outDir = resolve(__dirname);
  mkdirSync(outDir, { recursive: true });
  const outPath = resolve(outDir, 'staging-fixtures.json');
  writeFileSync(
    outPath,
    JSON.stringify({ baseUrl: BASE_URL, tenantId, ownerToken, outlets }, null, 2),
    'utf-8',
  );
  console.log(`Wrote staging fixtures to ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
