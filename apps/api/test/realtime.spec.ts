import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import * as argon2 from 'argon2';
import { randomInt, randomUUID } from 'crypto';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { AuthTokensResponse } from '../src/auth/auth.service.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import { RateLimiterService } from '../src/auth/rate-limiter.service.js';
import { GLOBAL_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { KOT_PRINT_GATEWAY, type KotPrintGateway } from '../src/kitchen/kitchen-printing.interface.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import type {
  JoinRoomsResponse,
  KotCreatedPayload,
  KotRecalledPayload,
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

function connectSocket(baseUrl: string, token?: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = io(baseUrl, {
      transports: ['websocket'],
      auth: token ? { token } : undefined,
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

function joinRoom(socket: Socket, payload: Record<string, unknown>): Promise<JoinRoomsResponse> {
  return new Promise((resolve) => {
    socket.emit('join', payload, (res: JoinRoomsResponse) => resolve(res));
  });
}

function waitForEvent<T>(socket: Socket, event: string, timeoutMs = 1500): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for ${event} after ${timeoutMs}ms`));
    }, timeoutMs);
    const handler = (data: T) => {
      clearTimeout(timer);
      resolve(data);
    };
    socket.once(event, handler);
  });
}

describe('Realtime WebSocket Gateway Integration Tests', () => {
  let app: INestApplication<App>;
  let redisIoAdapter: RedisIoAdapter;
  let baseUrl: string;
  let appPrisma: PrismaService;
  let ownerPrisma: PrismaMigrateService;
  let redis: RedisService;
  let jwtService: JwtService;
  const otpSender = new CapturingOtpSender();
  const printSpy: KotPrintGateway = { queueKotPrint: vi.fn(async () => {}) };

  const createdTenantIds: string[] = [];
  const usedPhones: string[] = [];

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

  async function createStaffUser(params: {
    tenantId: string;
    outletId: string;
    roleName: string;
  }): Promise<{ userId: string; accessToken: string }> {
    const permCodes = SYSTEM_ROLE_PERMISSIONS[params.roleName] ?? ['order.create', 'kitchen.update'];
    const perms = await ownerPrisma.permission.findMany({
      where: { code: { in: permCodes } },
    });
    let role = await ownerPrisma.role.findFirst({
      where: { tenantId: params.tenantId, name: params.roleName },
    });
    if (!role) {
      role = await ownerPrisma.role.create({
        data: {
          tenantId: params.tenantId,
          name: params.roleName,
          isSystem: true,
          permissions: { create: perms.map((p) => ({ permissionId: p.id })) },
        },
      });
    }

    const userId = randomUUID();
    await ownerPrisma.appUser.create({
      data: {
        id: userId,
        tenantId: params.tenantId,
        name: `${params.roleName} User`,
        username: `${params.roleName.toLowerCase()}_${randomInt(1000, 9999)}`,
        pinHash: await argon2.hash('1234', { type: argon2.argon2id }),
        roleId: role.id,
        status: 'ACTIVE',
      },
    });
    await ownerPrisma.userOutlet.create({
      data: { tenantId: params.tenantId, userId, outletId: params.outletId },
    });

    const accessToken = jwtService.sign({
      sub: userId,
      userId,
      tenantId: params.tenantId,
      role: params.roleName,
    });
    return { userId, accessToken };
  }

  async function seedOutletAndItem(owner: AuthTokensResponse, codeSuffix: string) {
    const tenantId = owner.user.tenantId;
    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        name: `Outlet ${codeSuffix}`,
        businessType: 'HYBRID',
      })
      .expect(201);
    const outletId = (outletRes.body as { id: string }).id;

    const stationsRes = await request(app.getHttpServer())
      .get(`/outlets/${outletId}/stations`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const defaultStationId = (stationsRes.body as Array<{ id: string }>)[0].id;

    const taxRule = await ownerPrisma.taxRule.create({
      data: { tenantId, name: `GST5-${codeSuffix}`, rateBp: 500 },
    });
    const cat = await ownerPrisma.menuCategory.create({
      data: { tenantId, name: `Cat ${codeSuffix}`, sortOrder: 1 },
    });
    const channel = await ownerPrisma.salesChannel.create({
      data: { tenantId, code: `CH_${codeSuffix}`, name: `Channel ${codeSuffix}` },
    });
    const item = await ownerPrisma.menuItem.create({
      data: {
        tenantId,
        categoryId: cat.id,
        taxRuleId: taxRule.id,
        name: `Paneer Tikka ${codeSuffix}`,
        foodType: 'VEG',
        variants: { create: [{ name: 'Regular', pricePaise: 25000 }] },
      },
      include: { variants: true },
    });

    const areaRes = await request(app.getHttpServer())
      .post(`/outlets/${outletId}/areas`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: `Main-${codeSuffix}` })
      .expect(201);
    const areaId = (areaRes.body as { id: string }).id;

    const tableRes = await request(app.getHttpServer())
      .post(`/outlets/${outletId}/tables`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ areaId, name: `T-${codeSuffix}`, seats: 4 })
      .expect(201);
    const tableId = (tableRes.body as { id: string }).id;

    return {
      outletId,
      defaultStationId,
      channelCode: channel.code,
      variantId: item.variants[0].id,
      tableId,
    };
  }

  beforeAll(async () => {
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
      .overrideProvider(KOT_PRINT_GATEWAY)
      .useValue(printSpy)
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

  it('rejects missing, invalid, and expired tokens, and disconnects when token expires', async () => {
    await expect(connectSocket(baseUrl)).rejects.toThrow(/Missing access token/i);
    await expect(connectSocket(baseUrl, 'not-a-valid-jwt')).rejects.toThrow(
      /Invalid or expired/i,
    );

    const owner = await signupOwner('Expiry Kitchen', 'Owner One');
    const expiredToken = jwtService.sign(
      {
        sub: owner.user.id,
        userId: owner.user.id,
        tenantId: owner.user.tenantId,
        role: 'Owner',
      },
      { expiresIn: -10 },
    );
    await expect(connectSocket(baseUrl, expiredToken)).rejects.toThrow(/Invalid or expired/i);

    const shortLivedToken = jwtService.sign(
      {
        sub: owner.user.id,
        userId: owner.user.id,
        tenantId: owner.user.tenantId,
        role: 'Owner',
      },
      { expiresIn: 1 },
    );
    const socket = await connectSocket(baseUrl, shortLivedToken);
    try {
      const disconnectPromise = new Promise<string>((resolve) => {
        socket.once('disconnect', (reason) => resolve(reason));
      });
      const reason = await disconnectPromise;
      expect(reason).toBe('io server disconnect');
    } finally {
      socket.disconnect();
    }
  }, 10_000);

  it('delivers kot.created within 500ms to authorised client and isolates other tenants', async () => {
    const ownerA = await signupOwner('Tenant A Bistro', 'Owner A');
    const ownerB = await signupOwner('Tenant B Diner', 'Owner B');

    const setupA = await seedOutletAndItem(ownerA, 'A1');
    const setupB = await seedOutletAndItem(ownerB, 'B1');

    const kitchenA = await createStaffUser({
      tenantId: ownerA.user.tenantId,
      outletId: setupA.outletId,
      roleName: 'Kitchen',
    });

    const socketA = await connectSocket(baseUrl, kitchenA.accessToken);
    const socketB = await connectSocket(baseUrl, ownerB.accessToken);

    try {
      const joinA = await joinRoom(socketA, { outletId: setupA.outletId });
      expect(joinA.ok).toBe(true);

      // Tenant B must be refused when trying to join Tenant A's outlet or station room
      const crossOutletJoin = await joinRoom(socketB, { outletId: setupA.outletId });
      expect(crossOutletJoin.ok).toBe(false);
      const crossStationJoin = await joinRoom(socketB, {
        stationId: setupA.defaultStationId,
      });
      expect(crossStationJoin.ok).toBe(false);

      // Tenant B joins its own outlet room
      const joinB = await joinRoom(socketB, { outletId: setupB.outletId });
      expect(joinB.ok).toBe(true);

      let tenantBReceived = false;
      socketB.on('kot.created', () => {
        tenantBReceived = true;
      });

      const orderRes = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${ownerA.accessToken}`)
        .send({
          outletId: setupA.outletId,
          orderType: 'DINE_IN',
          channelCode: setupA.channelCode,
          tableId: setupA.tableId,
          clientId: randomUUID(),
          items: [
            {
              clientId: randomUUID(),
              variantId: setupA.variantId,
              qty: 1,
            },
          ],
        })
        .expect(201);
      const orderId = (orderRes.body as { id: string }).id;

      const startMs = Date.now();
      const kotPromise = waitForEvent<KotCreatedPayload>(socketA, 'kot.created', 500);

      await request(app.getHttpServer())
        .post(`/orders/${orderId}/send-kot`)
        .set('Authorization', `Bearer ${ownerA.accessToken}`)
        .send({ version: 1, clientId: randomUUID() })
        .expect(200);

      const kotEvent = await kotPromise;
      const elapsedMs = Date.now() - startMs;

      expect(elapsedMs).toBeLessThan(500);
      expect(kotEvent.outletId).toBe(setupA.outletId);
      expect(kotEvent.orderId).toBe(orderId);
      expect(kotEvent.kotIds).toHaveLength(1);
      expect(kotEvent.seq).toBeGreaterThanOrEqual(1);

      // Give Tenant B a brief window to confirm nothing leaked across tenants
      await new Promise((r) => setTimeout(r, 100));
      expect(tenantBReceived).toBe(false);
    } finally {
      socketA.disconnect();
      socketB.disconnect();
    }
  });

  it('does not emit events when the database transaction rolls back', async () => {
    const owner = await signupOwner('Rollback Cafe', 'Owner R');
    const setup = await seedOutletAndItem(owner, 'RB1');

    const socket = await connectSocket(baseUrl, owner.accessToken);
    try {
      const joinRes = await joinRoom(socket, { outletId: setup.outletId });
      expect(joinRes.ok).toBe(true);

      const received: string[] = [];
      socket.on('kot.created', () => received.push('kot.created'));
      socket.on('order.updated', () => received.push('order.updated'));

      // Trigger a failing order create (invalid/non-existent tableId rolls back the transaction)
      await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          outletId: setup.outletId,
          orderType: 'DINE_IN',
          channelCode: setup.channelCode,
          tableId: randomUUID(),
          clientId: randomUUID(),
          items: [
            {
              clientId: randomUUID(),
              variantId: setup.variantId,
              qty: 1,
            },
          ],
        })
        .expect(400);

      // Trigger a failing send-kot (version mismatch rolls back)
      const orderRes = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          outletId: setup.outletId,
          orderType: 'TAKEAWAY',
          channelCode: setup.channelCode,
          clientId: randomUUID(),
          items: [
            {
              clientId: randomUUID(),
              variantId: setup.variantId,
              qty: 1,
            },
          ],
        })
        .expect(201);
      const orderId = (orderRes.body as { id: string }).id;
      received.length = 0; // clear the successful order.updated from creation

      await request(app.getHttpServer())
        .post(`/orders/${orderId}/send-kot`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ version: 99, clientId: randomUUID() })
        .expect(409);

      await new Promise((r) => setTimeout(r, 100));
      expect(received).toEqual([]);
    } finally {
      socket.disconnect();
    }
  });

  it('tracks per-outlet sequence numbers and lets a reconnecting client resync via GET /kots?since', async () => {
    const owner = await signupOwner('Resync Kitchen', 'Owner S');
    const setup = await seedOutletAndItem(owner, 'RS1');

    const socket = await connectSocket(baseUrl, owner.accessToken);
    let reconnectedSocket: Socket | null = null;

    try {
      const joinRes = await joinRoom(socket, {
        rooms: [`outlet:${setup.outletId}`, `station:${setup.defaultStationId}`],
      });
      expect(joinRes.ok).toBe(true);

      // Create an order & send KOT #1 while connected
      const orderRes = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          outletId: setup.outletId,
          orderType: 'TAKEAWAY',
          channelCode: setup.channelCode,
          clientId: randomUUID(),
          items: [
            {
              clientId: randomUUID(),
              variantId: setup.variantId,
              qty: 1,
            },
          ],
        })
        .expect(201);
      const orderId = (orderRes.body as { id: string }).id;

      const kot1Promise = waitForEvent<KotCreatedPayload>(socket, 'kot.created');
      const send1Res = await request(app.getHttpServer())
        .post(`/orders/${orderId}/send-kot`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ version: 1, clientId: randomUUID() })
        .expect(200);
      const kot1Id = (send1Res.body as { kots: Array<{ id: string }> }).kots[0].id;
      const kot1Event = await kot1Promise;

      const lastSeenSeq = kot1Event.seq;
      const lastSeenAt = kot1Event.emittedAt;

      // Client disconnects!
      socket.disconnect();

      // While disconnected, KOT #1 moves PREPARING -> READY (triggers kot.updated + order.ready)
      await request(app.getHttpServer())
        .post(`/kots/${kot1Id}/status`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ status: 'PREPARING', version: 1 })
        .expect(200);

      await request(app.getHttpServer())
        .post(`/kots/${kot1Id}/status`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ status: 'READY', version: 2 })
        .expect(200);

      // Client reconnects and receives the next event (recall), sees a seq gap > lastSeenSeq + 1
      reconnectedSocket = await connectSocket(baseUrl, owner.accessToken);
      await joinRoom(reconnectedSocket, { outletId: setup.outletId });

      const recallPromise = waitForEvent<KotRecalledPayload>(reconnectedSocket, 'kot.recalled');
      await request(app.getHttpServer())
        .post(`/kots/${kot1Id}/recall`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ version: 3, reason: 'Check garnish' })
        .expect(200);

      const recallEvent = await recallPromise;
      expect(recallEvent.kotId).toBe(kot1Id);
      expect(recallEvent.status).toBe('PREPARING');
      expect(recallEvent.seq).toBeGreaterThan(lastSeenSeq + 1);

      // Client resyncs missed state using GET /kots?since=<lastSeenAt>
      const resyncRes = await request(app.getHttpServer())
        .get('/kots')
        .query({ outletId: setup.outletId, since: lastSeenAt })
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .expect(200);

      const resyncedKots = resyncRes.body as Array<{ id: string; status: string; version: number }>;
      expect(resyncedKots.some((k) => k.id === kot1Id && k.status === 'PREPARING')).toBe(true);
    } finally {
      socket.disconnect();
      reconnectedSocket?.disconnect();
    }
  });
});
