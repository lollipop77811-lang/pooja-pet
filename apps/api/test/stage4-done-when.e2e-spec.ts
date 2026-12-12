import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import * as argon2 from 'argon2';
import { randomInt, randomUUID } from 'crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrintAgent } from '../../../packages/print-core/src/agent.js';
import { startVirtualPrinter, type VirtualPrinterHandle } from '../../../tools/virtual-printer/src/server.js';
import { AppModule } from '../src/app.module.js';
import type { AuthTokensResponse } from '../src/auth/auth.service.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import { RateLimiterService } from '../src/auth/rate-limiter.service.js';
import { GLOBAL_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import type {
  JoinRoomsResponse,
  KotCreatedPayload,
  PrintFailedPayload,
} from '../src/realtime/realtime.types.js';
import { RedisIoAdapter } from '../src/realtime/redis-io.adapter.js';
import { RedisService } from '../src/redis/redis.service.js';

class CapturingOtpSender implements OtpSender {
  private readonly latest = new Map<string, string>();
  async sendOtp(phone: string, otp: string): Promise<void> {
    this.latest.set(phone, otp);
  }
  getOtp(phone: string): string {
    const otp = this.latest.get(phone);
    if (!otp) throw new Error(`No OTP captured for ${phone}`);
    return otp;
  }
}

function connectSocket(baseUrl: string, token: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = io(baseUrl, {
      transports: ['websocket'],
      auth: { token },
      reconnection: false,
      timeout: 5000,
    });
    const onConnect = () => {
      socket.off('connect_error', onError);
      resolve(socket);
    };
    const onError = (err: Error) => {
      socket.off('connect', onConnect);
      socket.disconnect();
      reject(err);
    };
    socket.once('connect', onConnect);
    socket.once('connect_error', onError);
  });
}

function joinOutletRoom(socket: Socket, outletId: string): Promise<JoinRoomsResponse> {
  return new Promise((resolve) => {
    socket.emit('join', { outletId }, (res: JoinRoomsResponse) => resolve(res));
  });
}

async function waitForFileContaining(
  dir: string,
  needle: string,
  timeoutMs = 2000,
): Promise<{ file: string; receivedAtMs: number }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const files = readdirSync(dir).filter((f) => f.endsWith('.txt'));
      for (const file of files) {
        const content = readFileSync(join(dir, file), 'utf8');
        if (content.includes(needle)) {
          return { file, receivedAtMs: Date.now() };
        }
      }
    } catch {
      // Directory may not be flushed yet
    }
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Timed out waiting for slip "${needle}" in ${dir} within ${timeoutMs}ms`);
}

function avg(nums: number[]): number {
  if (nums.length === 0) return 0;
  return Math.round(nums.reduce((a, b) => a + b, 0) / nums.length);
}

describe('Stage 4 End-to-End Verification ("Done When")', () => {
  let app: INestApplication<App>;
  let redisIoAdapter: RedisIoAdapter;
  let baseUrl: string;
  let appPrisma: PrismaService;
  let ownerPrisma: PrismaMigrateService;
  let redis: RedisService;
  let jwtService: JwtService;
  const otpSender = new CapturingOtpSender();

  let virtualPrinter: VirtualPrinterHandle | null = null;
  let printAgent: PrintAgent | null = null;
  let printerOutDir = '';

  const createdTenantIds: string[] = [];
  const usedPhones: string[] = [];

  const PORTS = {
    kitchen: 19311,
    tandoor: 19312,
    bar: 19313,
    web: 19320,
  };

  function nextPhone(): string {
    const phone = `+919${randomInt(100_000_000, 999_999_999)}`;
    usedPhones.push(phone);
    return phone;
  }

  async function signupOwner(businessName: string, ownerName: string): Promise<AuthTokensResponse> {
    const phone = nextPhone();
    await request(app.getHttpServer())
      .post('/auth/signup')
      .send({ businessName, ownerName, phone })
      .expect(200);

    const res = await request(app.getHttpServer())
      .post('/auth/signup/verify')
      .send({ phone, otp: otpSender.getOtp(phone) })
      .expect(201);

    const body = res.body as AuthTokensResponse;
    createdTenantIds.push(body.user.tenantId);
    return body;
  }

  beforeAll(async () => {
    printerOutDir = mkdtempSync(join(tmpdir(), 'stage4-vp-'));

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(OTP_SENDER)
      .useValue(otpSender)
      .overrideProvider(RateLimiterService)
      .useValue({
        checkOtpRateLimit: async () => {},
        checkOtpLimits: async () => {},
        checkPinIpLimit: async () => {},
        checkPinLockout: async () => {},
        recordPinFailure: async () => {},
        clearPinFailures: async () => {},
        checkAdminLoginLimits: async () => {},
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );

    redisIoAdapter = new RedisIoAdapter(app);
    await redisIoAdapter.connectToRedis();
    app.useWebSocketAdapter(redisIoAdapter);

    await app.listen(0, '127.0.0.1');
    const addr = app.getHttpServer().address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind test HTTP server');
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;

    appPrisma = app.get(PrismaService);
    ownerPrisma = app.get(PrismaMigrateService);
    redis = app.get(RedisService);
    jwtService = app.get(JwtService);

    for (const perm of GLOBAL_PERMISSIONS) {
      await ownerPrisma.permission.upsert({
        where: { code: perm.code },
        update: { description: perm.description },
        create: { code: perm.code, description: perm.description },
      });
    }
  }, 60_000);

  afterAll(async () => {
    printAgent?.stop('Test teardown');
    await virtualPrinter?.close();
    if (printerOutDir) {
      rmSync(printerOutDir, { recursive: true, force: true });
    }
    for (const tenantId of createdTenantIds) {
      await ownerPrisma.tenant.deleteMany({ where: { id: tenantId } });
    }
    for (const phone of usedPhones) {
      await ownerPrisma.otpCode.deleteMany({ where: { target: phone } });
      await redis.del(`otp:cooldown:${phone}`, `otp:attempts:${phone}`);
    }
    await redisIoAdapter.close();
    await appPrisma.$disconnect();
    await ownerPrisma.$disconnect();
    await app.close();
  }, 30_000);

  it('proves 20 multi-station KOTs < 2s (WS + Print Agent + Virtual Printer), 10s resync, and --offline failure handling', async () => {
    // 1. Start Virtual Printer with 3 station ports
    virtualPrinter = await startVirtualPrinter({
      webPort: PORTS.web,
      outputDir: printerOutDir,
      printers: [
        { label: 'kitchen', tcpPort: PORTS.kitchen, paperWidth: 80 },
        { label: 'tandoor', tcpPort: PORTS.tandoor, paperWidth: 80 },
        { label: 'bar', tcpPort: PORTS.bar, paperWidth: 80 },
      ],
    });

    // 2. Seed tenant, outlet, stations, printers, routes, menu, tables, kitchen user
    const owner = await signupOwner('Stage4 E2E Kitchen', 'Stage4 Owner');
    const tenantId = owner.user.tenantId;

    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Flagship Outlet', businessType: 'HYBRID' })
      .expect(201);
    const outletId = (outletRes.body as { id: string }).id;

    // Pair PrintAgent to this outlet
    const pairCodeRes = await request(app.getHttpServer())
      .post('/print-devices/pair-code')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ outletId })
      .expect(201);
    const pairCode = (pairCodeRes.body as { code: string }).code;

    const pairRes = await request(app.getHttpServer())
      .post('/print-devices/pair')
      .send({ code: pairCode, name: 'E2E-Print-Agent' })
      .expect(200);
    const deviceToken = (pairRes.body as { token: string }).token;

    printAgent = new PrintAgent(
      {
        apiUrl: baseUrl,
        name: 'E2E-Print-Agent',
        token: deviceToken,
        reconnectMaxMs: 5_000,
        logDir: printerOutDir,
      },
      { info: () => {}, error: () => {} },
    );
    printAgent.start();

    // Wait briefly for PrintAgent WebSocket registration
    await new Promise((r) => setTimeout(r, 400));

    // Create 3 LAN KOT printers pointing to the virtual printer ports
    const createPrinter = async (name: string, port: number) => {
      const res = await request(app.getHttpServer())
        .post(`/outlets/${outletId}/printers`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          name,
          role: 'KOT',
          connection: 'LAN',
          host: '127.0.0.1',
          port,
          paperWidth: 80,
        })
        .expect(201);
      return (res.body as { id: string }).id;
    };

    const kitchenPrinterId = await createPrinter('Kitchen Printer', PORTS.kitchen);
    const tandoorPrinterId = await createPrinter('Tandoor Printer', PORTS.tandoor);
    const barPrinterId = await createPrinter('Bar Printer', PORTS.bar);

    // Get default Kitchen station & create Tandoor + Bar stations linked to their printers
    const existingStationsRes = await request(app.getHttpServer())
      .get(`/outlets/${outletId}/stations`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const kitchenStationId = (existingStationsRes.body as Array<{ id: string }>)[0].id;

    await request(app.getHttpServer())
      .patch(`/outlets/${outletId}/stations/${kitchenStationId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ printerIds: [kitchenPrinterId] })
      .expect(200);

    const tandoorStationRes = await request(app.getHttpServer())
      .post(`/outlets/${outletId}/stations`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Tandoor', printerIds: [tandoorPrinterId] })
      .expect(201);
    const tandoorStationId = (tandoorStationRes.body as { id: string }).id;

    const barStationRes = await request(app.getHttpServer())
      .post(`/outlets/${outletId}/stations`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Bar', printerIds: [barPrinterId] })
      .expect(201);
    const barStationId = (barStationRes.body as { id: string }).id;

    // Seed categories, items, sales channel, dining area & tables
    const taxRule = await ownerPrisma.taxRule.create({
      data: { tenantId, name: 'GST 5%', rateBp: 500 },
    });
    const catMains = await ownerPrisma.menuCategory.create({
      data: { tenantId, name: 'Mains', sortOrder: 1 },
    });
    const catTandoor = await ownerPrisma.menuCategory.create({
      data: { tenantId, name: 'Tandoor', sortOrder: 2 },
    });
    const catBar = await ownerPrisma.menuCategory.create({
      data: { tenantId, name: 'Beverages', sortOrder: 3 },
    });
    const channel = await ownerPrisma.salesChannel.create({
      data: { tenantId, code: 'COUNTER', name: 'Counter' },
    });

    const itemMains = await ownerPrisma.menuItem.create({
      data: {
        tenantId,
        categoryId: catMains.id,
        taxRuleId: taxRule.id,
        name: 'Dal Makhani',
        foodType: 'VEG',
        variants: { create: [{ name: 'Full', pricePaise: 24000 }] },
      },
      include: { variants: true },
    });
    const itemTandoor = await ownerPrisma.menuItem.create({
      data: {
        tenantId,
        categoryId: catTandoor.id,
        taxRuleId: taxRule.id,
        name: 'Paneer Tikka',
        foodType: 'VEG',
        variants: { create: [{ name: 'Plate', pricePaise: 28000 }] },
      },
      include: { variants: true },
    });
    const itemBar = await ownerPrisma.menuItem.create({
      data: {
        tenantId,
        categoryId: catBar.id,
        taxRuleId: taxRule.id,
        name: 'Cold Coffee',
        foodType: 'VEG',
        variants: { create: [{ name: 'Tall', pricePaise: 15000 }] },
      },
      include: { variants: true },
    });

    await request(app.getHttpServer())
      .put(`/outlets/${outletId}/station-routes`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        routes: [
          { categoryId: catTandoor.id, stationId: tandoorStationId },
          { categoryId: catBar.id, stationId: barStationId },
        ],
      })
      .expect(200);

    const areaRes = await request(app.getHttpServer())
      .post(`/outlets/${outletId}/areas`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Main Hall' })
      .expect(201);
    const areaId = (areaRes.body as { id: string }).id;

    const tableIds: string[] = [];
    for (let t = 1; t <= 8; t++) {
      const tRes = await request(app.getHttpServer())
        .post(`/outlets/${outletId}/tables`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ areaId, name: `T${t}`, seats: 4 })
        .expect(201);
      tableIds.push((tRes.body as { id: string }).id);
    }

    // Create Kitchen staff user and connect WebSocket client
    const kitchenRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId, name: 'Kitchen' },
    });
    const kitchenUserId = randomUUID();
    await ownerPrisma.appUser.create({
      data: {
        id: kitchenUserId,
        tenantId,
        name: 'Chef KDS',
        username: 'chef_kds',
        pinHash: await argon2.hash('1234', { type: argon2.argon2id }),
        roleId: kitchenRole.id,
        status: 'ACTIVE',
      },
    });
    await ownerPrisma.userOutlet.create({
      data: { tenantId, userId: kitchenUserId, outletId },
    });
    const kitchenToken = jwtService.sign({
      sub: kitchenUserId,
      userId: kitchenUserId,
      tenantId,
      role: 'Kitchen',
    });

    let kitchenSocket = await connectSocket(baseUrl, kitchenToken);
    const joinRes = await joinOutletRoom(kitchenSocket, outletId);
    expect(joinRes.ok).toBe(true);

    // Track incoming kot.created timestamps by orderId
    const wsReceivedByOrderId = new Map<string, { payload: KotCreatedPayload; atMs: number }>();
    kitchenSocket.on('kot.created', (payload: KotCreatedPayload) => {
      wsReceivedByOrderId.set(payload.orderId, { payload, atMs: Date.now() });
    });

    const waitForWsForOrder = async (orderId: string, timeoutMs = 2000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const hit = wsReceivedByOrderId.get(orderId);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`Timed out waiting for kot.created for order ${orderId}`);
    };

    const wsLatenciesMs: number[] = [];
    const printLatenciesMs: number[] = [];

    const stationTargets = [
      { key: 'kitchen' as const, variantId: itemMains.variants[0].id, itemName: 'Dal Makhani' },
      { key: 'tandoor' as const, variantId: itemTandoor.variants[0].id, itemName: 'Paneer Tikka' },
      { key: 'bar' as const, variantId: itemBar.variants[0].id, itemName: 'Cold Coffee' },
    ];

    // 3. Create & send 20 orders across DINE_IN, TAKEAWAY, and ONLINE
    for (let i = 0; i < 20; i++) {
      const target = stationTargets[i % 3];
      const orderMode = i % 3; // 0: DINE_IN, 1: TAKEAWAY, 2: ONLINE

      let orderId: string;
      let startedAtMs: number;
      let kotNumber: number;

      if (orderMode === 2) {
        // ONLINE order auto-sends on create
        startedAtMs = Date.now();
        const createRes = await request(app.getHttpServer())
          .post('/orders')
          .set('Authorization', `Bearer ${owner.accessToken}`)
          .send({
            clientId: randomUUID(),
            outletId,
            orderType: 'DELIVERY',
            channelCode: channel.code,
            aggregator: i % 2 === 0 ? 'ZOMATO' : 'SWIGGY',
            aggregatorOrderRef: `AGG-${1000 + i}`,
            items: [{ clientId: randomUUID(), variantId: target.variantId, qty: 1 }],
          })
          .expect(201);
        orderId = (createRes.body as { id: string }).id;

        const kotsRes = await request(app.getHttpServer())
          .get('/kots')
          .query({ outletId })
          .set('Authorization', `Bearer ${owner.accessToken}`)
          .expect(200);
        const createdKot = (kotsRes.body as Array<{ orderId: string; kotNumber: number }>).find(
          (k) => k.orderId === orderId,
        );
        expect(createdKot).toBeDefined();
        kotNumber = createdKot!.kotNumber;
      } else {
        const tableId = orderMode === 0 ? tableIds[i % tableIds.length] : undefined;
        const createRes = await request(app.getHttpServer())
          .post('/orders')
          .set('Authorization', `Bearer ${owner.accessToken}`)
          .send({
            clientId: randomUUID(),
            outletId,
            orderType: orderMode === 0 ? 'DINE_IN' : 'TAKEAWAY',
            channelCode: channel.code,
            ...(tableId ? { tableId, guests: 2 } : {}),
            items: [{ clientId: randomUUID(), variantId: target.variantId, qty: 1 }],
          })
          .expect(201);
        orderId = (createRes.body as { id: string }).id;

        startedAtMs = Date.now();
        const sendRes = await request(app.getHttpServer())
          .post(`/orders/${orderId}/send-kot`)
          .set('Authorization', `Bearer ${owner.accessToken}`)
          .send({ version: 1, clientId: randomUUID() })
          .expect(200);
        kotNumber = (sendRes.body as { kots: Array<{ kotNumber: number }> }).kots[0].kotNumber;
      }

      const wsHit = await waitForWsForOrder(orderId, 2000);
      const wsMs = wsHit.atMs - startedAtMs;
      expect(wsMs).toBeLessThan(2000);
      wsLatenciesMs.push(wsMs);

      const targetDir = join(printerOutDir, target.key);
      const printHit = await waitForFileContaining(targetDir, `KOT #${kotNumber}`, 2000);
      const printMs = printHit.receivedAtMs - startedAtMs;
      expect(printMs).toBeLessThan(2000);
      printLatenciesMs.push(printMs);

      // Verify slip contains the expected item and did NOT go to the wrong station printers
      const slipText = readFileSync(join(targetDir, printHit.file), 'utf8');
      expect(slipText).toContain(target.itemName);

      for (const other of stationTargets) {
        if (other.key === target.key) continue;
        const otherDir = join(printerOutDir, other.key);
        const otherFiles = readdirSync(otherDir).filter((f) => f.endsWith('.txt'));
        for (const f of otherFiles) {
          const content = readFileSync(join(otherDir, f), 'utf8');
          expect(content).not.toContain(`KOT #${kotNumber}\n`);
          expect(content).not.toContain(`KOT #${kotNumber} `);
        }
      }
    }

    // 4. Kill kitchen client's connection for 10 seconds while 5 more orders are sent, then resync
    kitchenSocket.disconnect();
    const missedOrderIds: string[] = [];
    for (let j = 0; j < 5; j++) {
      const res = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          clientId: randomUUID(),
          outletId,
          orderType: 'TAKEAWAY',
          channelCode: channel.code,
          items: [{ clientId: randomUUID(), variantId: itemMains.variants[0].id, qty: 1 }],
        })
        .expect(201);
      const orderId = (res.body as { id: string }).id;
      await request(app.getHttpServer())
        .post(`/orders/${orderId}/send-kot`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ version: 1, clientId: randomUUID() })
        .expect(200);
      missedOrderIds.push(orderId);
    }

    await new Promise((r) => setTimeout(r, 10_000));

    kitchenSocket = await connectSocket(baseUrl, kitchenToken);
    const rejoinRes = await joinOutletRoom(kitchenSocket, outletId);
    expect(rejoinRes.ok).toBe(true);

    const resyncRes = await request(app.getHttpServer())
      .get('/kots')
      .query({ outletId })
      .set('Authorization', `Bearer ${kitchenToken}`)
      .expect(200);
    const resyncedOrderIds = new Set(
      (resyncRes.body as Array<{ orderId: string }>).map((k) => k.orderId),
    );
    for (const missedId of missedOrderIds) {
      expect(resyncedOrderIds.has(missedId)).toBe(true);
    }

    // 5. Make Bar virtual printer --offline: order saves, KOT marked FAILED, print.failed emitted
    await virtualPrinter.close();
    virtualPrinter = await startVirtualPrinter({
      webPort: PORTS.web,
      outputDir: printerOutDir,
      printers: [
        { label: 'kitchen', tcpPort: PORTS.kitchen, paperWidth: 80 },
        { label: 'tandoor', tcpPort: PORTS.tandoor, paperWidth: 80 },
        { label: 'bar', tcpPort: PORTS.bar, paperWidth: 80, offline: true },
      ],
    });

    const printFailedPromise = new Promise<PrintFailedPayload>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('Timed out waiting for print.failed event')),
        5000,
      );
      kitchenSocket.once('print.failed', (payload: PrintFailedPayload) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });

    const offlineOrderRes = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId,
        orderType: 'TAKEAWAY',
        channelCode: channel.code,
        items: [{ clientId: randomUUID(), variantId: itemBar.variants[0].id, qty: 1 }],
      })
      .expect(201);
    const offlineOrderId = (offlineOrderRes.body as { id: string }).id;

    const offlineSendRes = await request(app.getHttpServer())
      .post(`/orders/${offlineOrderId}/send-kot`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ version: 1, clientId: randomUUID() })
      .expect(200);
    const offlineKotId = (offlineSendRes.body as { kots: Array<{ id: string }> }).kots[0].id;

    const failedEvent = await printFailedPromise;
    expect(failedEvent.outletId).toBe(outletId);
    expect(failedEvent.kotId).toBe(offlineKotId);

    const kotsAfterFail = await request(app.getHttpServer())
      .get('/kots')
      .query({ outletId })
      .set('Authorization', `Bearer ${kitchenToken}`)
      .expect(200);
    const failedKot = (kotsAfterFail.body as Array<{ id: string; printStatus: string }>).find(
      (k) => k.id === offlineKotId,
    );
    expect(failedKot?.printStatus).toBe('FAILED');

    kitchenSocket.disconnect();

    // 6. Print results table
    const wsAvg = avg(wsLatenciesMs);
    const wsMax = Math.max(...wsLatenciesMs);
    const printAvg = avg(printLatenciesMs);
    const printMax = Math.max(...printLatenciesMs);

    console.table([
      {
        Metric: 'KDS WebSocket (kot.created)',
        Samples: wsLatenciesMs.length,
        AvgMs: wsAvg,
        WorstMs: wsMax,
        Target: '< 2000 ms',
        Result: wsMax < 2000 ? 'PASS' : 'FAIL',
      },
      {
        Metric: 'Print Agent -> Virtual Printer',
        Samples: printLatenciesMs.length,
        AvgMs: printAvg,
        WorstMs: printMax,
        Target: '< 2000 ms',
        Result: printMax < 2000 ? 'PASS' : 'FAIL',
      },
      {
        Metric: '10s Disconnect Resync (5 orders)',
        Samples: missedOrderIds.length,
        AvgMs: '-',
        WorstMs: '-',
        Target: '5/5 recovered',
        Result: 'PASS',
      },
      {
        Metric: 'Offline Printer (--offline)',
        Samples: 1,
        AvgMs: '-',
        WorstMs: '-',
        Target: 'Order saved, KOT FAILED, print.failed emitted',
        Result: 'PASS',
      },
    ]);
  }, 90_000);
});
