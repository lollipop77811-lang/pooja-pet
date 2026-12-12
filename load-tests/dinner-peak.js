import http from 'k6/http';
import ws from 'k6/ws';
import { check, sleep } from 'k6';
import { Trend, Rate } from 'k6/metrics';
import { fixtures, uuidv4, authHeaders } from './lib/fixtures.js';

export const addItemDuration = new Trend('add_item_duration', true);
export const settleDuration = new Trend('settle_duration', true);
export const reportDuration = new Trend('report_duration', true);
export const wsKotDeliveryMs = new Trend('ws_kot_delivery_ms', true);
export const syncBurstSuccess = new Rate('sync_burst_success');

export const options = {
  scenarios: {
    // 50 outlets x 60 orders/hour = 3,000 orders/hour (~50 orders/min = 0.833 req/s)
    pos_orders: {
      executor: 'constant-arrival-rate',
      rate: 50,
      timeUnit: '1m',
      duration: '60m',
      preAllocatedVUs: 30,
      maxVUs: 120,
      exec: 'posOrderFlow',
    },
    // 50 kitchen screens connected via WebSocket bumping KOTs
    kds_websocket: {
      executor: 'per-vu-iterations',
      vus: 50,
      iterations: 1,
      maxDuration: '62m',
      exec: 'kdsWebSocketFlow',
    },
    // Every device (100 devices) polling /menu/version every 60s
    menu_version_poll: {
      executor: 'constant-arrival-rate',
      rate: 100,
      timeUnit: '1m',
      duration: '60m',
      preAllocatedVUs: 10,
      maxVUs: 40,
      exec: 'menuVersionPoll',
    },
    // Owners opening /me and /reports/daily-sales every few minutes
    owner_reports: {
      executor: 'constant-arrival-rate',
      rate: 2,
      timeUnit: '1m',
      duration: '60m',
      preAllocatedVUs: 2,
      maxVUs: 10,
      exec: 'ownerReportFlow',
    },
    // Periodic menu edits during service
    menu_edits: {
      executor: 'constant-arrival-rate',
      rate: 1,
      timeUnit: '5m',
      duration: '60m',
      preAllocatedVUs: 1,
      maxVUs: 3,
      exec: 'menuEditFlow',
    },
    // Sync burst of 200 offline commands from one outlet at 15m
    offline_sync_burst: {
      executor: 'per-vu-iterations',
      vus: 1,
      iterations: 1,
      startTime: '15m',
      maxDuration: '5m',
      exec: 'offlineSyncBurst',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.001'],
    add_item_duration: ['p(95)<300'],
    settle_duration: ['p(95)<300'],
    report_duration: ['p(95)<1000'],
    ws_kot_delivery_ms: ['p(95)<2000'],
    sync_burst_success: ['rate==1'],
  },
};

const BASE_URL = fixtures.baseUrl;

export function posOrderFlow() {
  const outlet = fixtures.outlets[Math.floor(Math.random() * fixtures.outlets.length)];
  const device = outlet.devices[Math.floor(Math.random() * outlet.devices.length)];
  const item = outlet.items[Math.floor(Math.random() * outlet.items.length)];
  const params = authHeaders(device.posToken);

  const createRes = http.post(
    `${BASE_URL}/orders`,
    JSON.stringify({
      outletId: outlet.outletId,
      channelId: outlet.channelId,
      orderType: outlet.businessType === 'RESTAURANT' ? 'DINE_IN' : 'TAKEAWAY',
      clientId: uuidv4(),
      deviceId: device.deviceId,
    }),
    params,
  );
  if (!check(createRes, { 'createOrder 201': (r) => r.status === 201 || r.status === 200 })) {
    return;
  }
  const order = createRes.json();

  const addRes = http.post(
    `${BASE_URL}/orders/${order.id}/items`,
    JSON.stringify({
      items: [
        {
          clientId: uuidv4(),
          menuItemId: item.itemId,
          variantId: item.variantId,
          qty: 2,
        },
      ],
    }),
    params,
  );
  addItemDuration.add(addRes.timings.duration);
  check(addRes, { 'addItems 200/201': (r) => r.status === 200 || r.status === 201 });

  const kotRes = http.post(`${BASE_URL}/orders/${order.id}/send-kot`, '{}', params);
  check(kotRes, { 'sendKot 200/201': (r) => r.status === 200 || r.status === 201 });

  const billRes = http.post(`${BASE_URL}/orders/${order.id}/bill`, '{}', params);
  if (!check(billRes, { 'bill 200/201': (r) => r.status === 200 || r.status === 201 })) {
    return;
  }
  const billed = billRes.json();
  const totalPaise = billed?.totals?.totalPaise ?? billed?.invoice?.totalPaise ?? 30000;

  const settleRes = http.post(
    `${BASE_URL}/orders/${order.id}/settle`,
    JSON.stringify({
      payments: [{ method: 'CASH', amountPaise: totalPaise, clientId: uuidv4() }],
    }),
    params,
  );
  settleDuration.add(settleRes.timings.duration);
  check(settleRes, { 'settle 200/201': (r) => r.status === 200 || r.status === 201 });

  if (billed?.invoice?.id) {
    const printRes = http.post(`${BASE_URL}/invoices/${billed.invoice.id}/print`, '{}', params);
    check(printRes, { 'print 200/201': (r) => r.status === 200 || r.status === 201 });
  }
}

export function kdsWebSocketFlow() {
  const outlet = fixtures.outlets[(__VU - 1) % fixtures.outlets.length];
  const device = outlet.devices[0];
  const wsUrl = BASE_URL.replace(/^http/, 'ws') + `/socket.io/?EIO=4&transport=websocket&outletId=${outlet.outletId}`;

  ws.connect(wsUrl, { headers: { Authorization: `Bearer ${device.posToken}` } }, function (socket) {
    let lastPingAt = Date.now();
    socket.on('message', function (msg) {
      if (msg.includes('kot')) {
        wsKotDeliveryMs.add(Date.now() - lastPingAt);
        lastPingAt = Date.now();
      }
    });

    // Bump pending KOTs every 45s across the 60m test
    for (let tick = 0; tick < 80; tick++) {
      sleep(45);
      const kotsRes = http.get(`${BASE_URL}/kots?outletId=${outlet.outletId}`, authHeaders(device.posToken));
      if (kotsRes.status === 200) {
        const kots = kotsRes.json();
        if (Array.isArray(kots) && kots.length > 0) {
          const target = kots[0];
          http.post(
            `${BASE_URL}/kots/${target.id}/status`,
            JSON.stringify({ status: 'READY' }),
            authHeaders(device.posToken),
          );
        }
      }
    }
    socket.close();
  });
}

export function menuVersionPoll() {
  const outlet = fixtures.outlets[Math.floor(Math.random() * fixtures.outlets.length)];
  const device = outlet.devices[Math.floor(Math.random() * outlet.devices.length)];
  const res = http.get(`${BASE_URL}/menu/version?outletId=${outlet.outletId}`, authHeaders(device.posToken));
  check(res, { 'menu/version 200': (r) => r.status === 200 });
}

export function ownerReportFlow() {
  const outlet = fixtures.outlets[Math.floor(Math.random() * fixtures.outlets.length)];
  const params = authHeaders(fixtures.ownerToken);
  const meRes = http.get(`${BASE_URL}/me`, params);
  check(meRes, { 'me 200': (r) => r.status === 200 });

  const today = new Date().toISOString().slice(0, 10);
  const repRes = http.get(
    `${BASE_URL}/reports/daily-sales?outletIds=${outlet.outletId}&fromDate=${today}&toDate=${today}`,
    params,
  );
  reportDuration.add(repRes.timings.duration);
  check(repRes, { 'daily-sales 200': (r) => r.status === 200 });
}

export function menuEditFlow() {
  const outlet = fixtures.outlets[Math.floor(Math.random() * fixtures.outlets.length)];
  const item = outlet.items[Math.floor(Math.random() * outlet.items.length)];
  const res = http.patch(
    `${BASE_URL}/items/${item.itemId}`,
    JSON.stringify({ isAvailable: true }),
    authHeaders(fixtures.ownerToken),
  );
  check(res, { 'menu edit 200': (r) => r.status === 200 });
}

export function offlineSyncBurst() {
  const outlet = fixtures.outlets[0];
  const device = outlet.devices[0];
  const item = outlet.items[0];
  const commands = [];

  for (let i = 0; i < 200; i++) {
    commands.push({
      clientId: uuidv4(),
      type: 'CREATE_ORDER',
      createdAt: new Date(Date.now() - (200 - i) * 1000).toISOString(),
      menuVersion: 1,
      payload: {
        outletId: outlet.outletId,
        channelId: outlet.channelId,
        orderType: 'TAKEAWAY',
        items: [{ menuItemId: item.itemId, variantId: item.variantId, qty: 1 }],
      },
    });
  }

  const res = http.post(
    `${BASE_URL}/sync/batch`,
    JSON.stringify({ deviceId: device.deviceId, commands }),
    authHeaders(device.posToken),
  );
  const ok = check(res, { 'sync/batch 200/201': (r) => r.status === 200 || r.status === 201 });
  syncBurstSuccess.add(ok);
}
