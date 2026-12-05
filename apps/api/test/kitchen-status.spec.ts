import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import * as argon2 from 'argon2';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { AuthTokensResponse } from '../src/auth/auth.service.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import { GLOBAL_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import {
  KOT_EVENT_EMITTER,
  KOT_PRINT_GATEWAY,
  type KotEventEmitter,
  type KotPrintGateway,
} from '../src/kitchen/kitchen-printing.interface.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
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

describe('Kitchen Status, Recall, Per-Item & Readiness Integration Tests', () => {
  let app: INestApplication<App>;
  let appPrisma: PrismaService;
  let ownerPrisma: PrismaMigrateService;
  let redis: RedisService;
  let jwtService: JwtService;
  const otpSender = new CapturingOtpSender();

  const queueKotPrintMock = vi.fn(async () => {});
  const emitKotCreatedMock = vi.fn(async () => {});
  const emitKotUpdatedMock = vi.fn(async () => {});

  const printSpy: KotPrintGateway = { queueKotPrint: queueKotPrintMock };
  const eventSpy: KotEventEmitter = {
    emitKotCreated: emitKotCreatedMock,
    emitKotUpdated: emitKotUpdatedMock,
  };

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

  async function createStaffWithPin(params: {
    tenantId: string;
    roleName: string;
    outletId: string;
    pin: string;
  }): Promise<{ userId: string; username: string; accessToken: string }> {
    const role = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: params.tenantId, name: params.roleName },
    });
    const permCodes = SYSTEM_ROLE_PERMISSIONS[params.roleName] ?? [];
    for (const code of permCodes) {
      const perm = await ownerPrisma.permission.findUniqueOrThrow({ where: { code } });
      await ownerPrisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
        update: {},
        create: { roleId: role.id, permissionId: perm.id },
      });
    }

    const userId = randomUUID();
    const username = `${params.roleName.toLowerCase()}_${userId.slice(0, 8)}`;
    const pinHash = await argon2.hash(params.pin);

    await ownerPrisma.appUser.create({
      data: {
        id: userId,
        tenantId: params.tenantId,
        name: `${params.roleName} Status`,
        username,
        phone: nextPhone(),
        pinHash,
        roleId: role.id,
        status: 'ACTIVE',
      },
    });
    await ownerPrisma.userOutlet.create({
      data: { tenantId: params.tenantId, userId, outletId: params.outletId },
    });

    const accessToken = jwtService.sign({
      userId,
      tenantId: params.tenantId,
      role: params.roleName,
      permissions: permCodes,
    });
    return { userId, username, accessToken };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(OTP_SENDER)
      .useValue(otpSender)
      .overrideProvider(KOT_PRINT_GATEWAY)
      .useValue(printSpy)
      .overrideProvider(KOT_EVENT_EMITTER)
      .useValue(eventSpy)
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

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

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    for (const tenantId of createdTenantIds) {
      await ownerPrisma.tenant.deleteMany({ where: { id: tenantId } });
    }
    for (const phone of usedPhones) {
      await ownerPrisma.otpCode.deleteMany({ where: { target: phone } });
      await redis.del(`otp:cooldown:${phone}`, `otp:attempts:${phone}`);
    }
    await appPrisma.$disconnect();
    await ownerPrisma.$disconnect();
    await app.close();
  });

  it('supports KOT feed, forward-only status, 409 version lock, recall with audit, per-item status, order readiness, cancel ack, permissions, and isolation', async () => {
    const owner = await signupOwner('KDS Status Kitchen', 'KDS Owner');
    const tenantId = owner.user.tenantId;

    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Main KDS', businessType: 'HYBRID' })
      .expect(201);
    const outlet = outletRes.body as { id: string };

    const cashier = await createStaffWithPin({
      tenantId,
      roleName: 'Cashier',
      outletId: outlet.id,
      pin: '1122',
    });
    const kitchenUser = await createStaffWithPin({
      tenantId,
      roleName: 'Kitchen',
      outletId: outlet.id,
      pin: '5566',
    });
    const manager = await createStaffWithPin({
      tenantId,
      roleName: 'Manager',
      outletId: outlet.id,
      pin: '9988',
    });

    // Kitchen user cannot create orders (403)
    await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${kitchenUser.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId: outlet.id,
        orderType: 'TAKEAWAY',
        channelCode: 'TAKEAWAY',
        items: [],
      })
      .expect(403);

    // Setup stations + menu
    const barStation = (
      await request(app.getHttpServer())
        .post(`/outlets/${outlet.id}/stations`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ name: 'Bar' })
        .expect(201)
    ).body as { id: string };

    const taxRule = await ownerPrisma.taxRule.create({
      data: { tenantId, name: 'GST 5%', rateBp: 500 },
    });
    const catFood = await ownerPrisma.menuCategory.create({
      data: { tenantId, name: 'Food', sortOrder: 1 },
    });
    const catDrinks = await ownerPrisma.menuCategory.create({
      data: { tenantId, name: 'Drinks', sortOrder: 2 },
    });
    const ch = await ownerPrisma.salesChannel.create({
      data: { tenantId, code: 'COUNTER', name: 'Counter' },
    });

    const dosa = await ownerPrisma.menuItem.create({
      data: {
        tenantId,
        categoryId: catFood.id,
        taxRuleId: taxRule.id,
        name: 'Masala Dosa',
        foodType: 'VEG',
        variants: { create: [{ name: 'Regular', pricePaise: 12000 }] },
      },
      include: { variants: true },
    });
    const idli = await ownerPrisma.menuItem.create({
      data: {
        tenantId,
        categoryId: catFood.id,
        taxRuleId: taxRule.id,
        name: 'Idli',
        foodType: 'VEG',
        variants: { create: [{ name: 'Plate', pricePaise: 8000 }] },
      },
      include: { variants: true },
    });
    const coffee = await ownerPrisma.menuItem.create({
      data: {
        tenantId,
        categoryId: catDrinks.id,
        taxRuleId: taxRule.id,
        name: 'Filter Coffee',
        foodType: 'VEG',
        variants: { create: [{ name: 'Cup', pricePaise: 6000 }] },
      },
      include: { variants: true },
    });

    await request(app.getHttpServer())
      .put(`/outlets/${outlet.id}/station-routes`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ routes: [{ categoryId: catDrinks.id, stationId: barStation.id }] })
      .expect(200);

    // Create TAKEAWAY order with 2 food items (Kitchen) and 1 drink (Bar)
    const order = (
      await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${cashier.accessToken}`)
        .send({
          clientId: randomUUID(),
          outletId: outlet.id,
          orderType: 'TAKEAWAY',
          channelCode: ch.code,
          items: [
            { clientId: randomUUID(), variantId: dosa.variants[0].id, qty: 1 },
            { clientId: randomUUID(), variantId: idli.variants[0].id, qty: 1 },
            { clientId: randomUUID(), variantId: coffee.variants[0].id, qty: 1 },
          ],
        })
        .expect(201)
    ).body as {
      id: string;
      orderNumber: number;
      version: number;
      items: Array<{ id: string; menuItemId: string }>;
    };

    await request(app.getHttpServer())
      .post(`/orders/${order.id}/send-kot`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ version: order.version, clientId: randomUUID() })
      .expect(200);

    // Both Cashier and Kitchen can GET /kots
    await request(app.getHttpServer())
      .get(`/kots?outletId=${outlet.id}`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .expect(200);

    const feedRes = await request(app.getHttpServer())
      .get(`/kots?outletId=${outlet.id}`)
      .set('Authorization', `Bearer ${kitchenUser.accessToken}`)
      .expect(200);
    const feed = feedRes.body as Array<{
      id: string;
      kotNumber: number;
      status: string;
      version: number;
      stationId: string;
      orderNumber: number;
      orderType: string;
      tableName: string | null;
      aggregator: string | null;
      minutesSinceSent: number;
      items: Array<{ id: string; itemName: string; status: string }>;
    }>;
    expect(feed).toHaveLength(2);
    expect(feed[0].kotNumber).toBeLessThan(feed[1].kotNumber); // newest last
    expect(feed[0].orderNumber).toBe(order.orderNumber);
    expect(feed[0].orderType).toBe('TAKEAWAY');
    expect(typeof feed[0].minutesSinceSent).toBe('number');

    const foodKot = feed.find((k) => k.items.length === 2)!;
    const barKot = feed.find((k) => k.items.length === 1)!;

    // Cashier cannot bump KOT status (403)
    await request(app.getHttpServer())
      .post(`/kots/${barKot.id}/status`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ status: 'PREPARING', version: barKot.version })
      .expect(403);

    // Move Bar KOT: NEW -> PREPARING -> READY
    const barPrep = (
      await request(app.getHttpServer())
        .post(`/kots/${barKot.id}/status`)
        .set('Authorization', `Bearer ${kitchenUser.accessToken}`)
        .send({ status: 'PREPARING', version: barKot.version })
        .expect(200)
    ).body as { version: number; status: string };
    expect(barPrep.status).toBe('PREPARING');
    expect(emitKotUpdatedMock).toHaveBeenCalled();

    // Stale version returns 409
    await request(app.getHttpServer())
      .post(`/kots/${barKot.id}/status`)
      .set('Authorization', `Bearer ${kitchenUser.accessToken}`)
      .send({ status: 'READY', version: barKot.version })
      .expect(409);

    const barReady = (
      await request(app.getHttpServer())
        .post(`/kots/${barKot.id}/status`)
        .set('Authorization', `Bearer ${kitchenUser.accessToken}`)
        .send({ status: 'READY', version: barPrep.version })
        .expect(200)
    ).body as { version: number; status: string };
    expect(barReady.status).toBe('READY');

    // Backward move READY -> PREPARING via /status is rejected (400)
    await request(app.getHttpServer())
      .post(`/kots/${barKot.id}/status`)
      .set('Authorization', `Bearer ${kitchenUser.accessToken}`)
      .send({ status: 'PREPARING', version: barReady.version })
      .expect(400);

    // Order is NOT ready yet because foodKot is still NEW
    const midOrder = await ownerPrisma.posOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(midOrder.readyAt).toBeNull();

    // Per-item status on foodKot: move item 1 to READY -> KOT stays NEW
    const foodItem1 = foodKot.items[0];
    const foodItem2 = foodKot.items[1];
    const afterItem1 = (
      await request(app.getHttpServer())
        .post(`/kots/${foodKot.id}/items/${foodItem1.id}/status`)
        .set('Authorization', `Bearer ${kitchenUser.accessToken}`)
        .send({ status: 'READY', version: foodKot.version })
        .expect(200)
    ).body as { version: number; status: string };
    expect(afterItem1.status).toBe('NEW');

    // Move item 2 to READY -> whole foodKot becomes READY, and order becomes ready!
    const afterItem2 = (
      await request(app.getHttpServer())
        .post(`/kots/${foodKot.id}/items/${foodItem2.id}/status`)
        .set('Authorization', `Bearer ${kitchenUser.accessToken}`)
        .send({ status: 'READY', version: afterItem1.version })
        .expect(200)
    ).body as { version: number; status: string };
    expect(afterItem2.status).toBe('READY');

    const readyOrder = await ownerPrisma.posOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(readyOrder.readyAt).not.toBeNull();

    // Recall foodKot from READY back to PREPARING -> clears order.readyAt & writes audit log
    const recalled = (
      await request(app.getHttpServer())
        .post(`/kots/${foodKot.id}/recall`)
        .set('Authorization', `Bearer ${kitchenUser.accessToken}`)
        .send({ version: afterItem2.version, reason: 'Needs reheating' })
        .expect(200)
    ).body as { version: number; status: string };
    expect(recalled.status).toBe('PREPARING');

    const orderAfterRecall = await ownerPrisma.posOrder.findUniqueOrThrow({
      where: { id: order.id },
    });
    expect(orderAfterRecall.readyAt).toBeNull();

    const recallAudit = await ownerPrisma.auditLog.findFirst({
      where: { tenantId, action: 'KOT_RECALLED', entityId: foodKot.id },
    });
    expect(recallAudit).not.toBeNull();

    // Voiding a sent item creates a CANCEL KOT; acknowledging hides it from default active GET /kots
    const currentOrder = (
      await request(app.getHttpServer())
        .get(`/orders/${order.id}`)
        .set('Authorization', `Bearer ${cashier.accessToken}`)
        .expect(200)
    ).body as { version: number; items: Array<{ id: string; menuItemId: string }> };
    const coffeeOrderItem = currentOrder.items.find((i) => i.menuItemId === coffee.id)!;

    const approvalId = (
      await request(app.getHttpServer())
        .post('/approvals')
        .set('Authorization', `Bearer ${cashier.accessToken}`)
        .send({
          outletId: outlet.id,
          action: 'VOID_ITEM',
          orderId: order.id,
          username: manager.username,
          pin: '9988',
        })
        .expect(201)
    ).body as { approvalId: string };

    await request(app.getHttpServer())
      .post(`/orders/${order.id}/items/${coffeeOrderItem.id}/void`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        version: currentOrder.version,
        reason: 'Out of milk',
        approvalId: approvalId.approvalId,
      })
      .expect(200);

    const feedWithCancel = (
      await request(app.getHttpServer())
        .get(`/kots?outletId=${outlet.id}`)
        .set('Authorization', `Bearer ${kitchenUser.accessToken}`)
        .expect(200)
    ).body as Array<{ id: string; kind: string; version: number }>;
    const cancelKot = feedWithCancel.find((k) => k.kind === 'CANCEL');
    expect(cancelKot).toBeDefined();

    await request(app.getHttpServer())
      .post(`/kots/${cancelKot!.id}/acknowledge`)
      .set('Authorization', `Bearer ${kitchenUser.accessToken}`)
      .send({ version: cancelKot!.version })
      .expect(200);

    const feedAfterAck = (
      await request(app.getHttpServer())
        .get(`/kots?outletId=${outlet.id}`)
        .set('Authorization', `Bearer ${kitchenUser.accessToken}`)
        .expect(200)
    ).body as Array<{ id: string; kind: string }>;
    expect(feedAfterAck.some((k) => k.id === cancelKot!.id)).toBe(false);

    // Tenant isolation: another tenant cannot read or update this KOT
    const otherOwner = await signupOwner('Other KDS', 'Other Owner');
    await request(app.getHttpServer())
      .get(`/kots?outletId=${outlet.id}`)
      .set('Authorization', `Bearer ${otherOwner.accessToken}`)
      .expect(404);
    await request(app.getHttpServer())
      .post(`/kots/${barKot.id}/status`)
      .set('Authorization', `Bearer ${otherOwner.accessToken}`)
      .send({ status: 'SERVED', version: barReady.version })
      .expect(404);
  });
});
