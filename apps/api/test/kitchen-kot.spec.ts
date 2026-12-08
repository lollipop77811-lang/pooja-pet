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

describe('Kitchen Stations, Routing & KOT Creation Integration Tests', () => {
  let app: INestApplication<App>;
  let appPrisma: PrismaService;
  let ownerPrisma: PrismaMigrateService;
  let redis: RedisService;
  let jwtService: JwtService;
  const otpSender = new CapturingOtpSender();

  const queueKotPrintMock = vi.fn(async () => {});
  const emitKotCreatedMock = vi.fn(async () => {});
  const printSpy: KotPrintGateway = {
    queueKotPrint: queueKotPrintMock,
  };
  const eventSpy: KotEventEmitter = {
    emitKotCreated: emitKotCreatedMock,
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
        name: `${params.roleName} KOT`,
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

  async function seedOutletWithMenu(
    ownerToken: string,
    tenantId: string,
    businessType: 'RESTAURANT' | 'CLOUD_KITCHEN',
  ) {
    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: `${businessType} Outlet`, businessType })
      .expect(201);
    const outlet = outletRes.body as { id: string; code: string };

    const taxRule = await ownerPrisma.taxRule.create({
      data: { tenantId, name: 'GST 5%', rateBp: 500, isDefault: false },
    });
    const catFood = await ownerPrisma.menuCategory.create({
      data: { tenantId, name: 'Main Course', sortOrder: 1 },
    });
    const catDrinks = await ownerPrisma.menuCategory.create({
      data: { tenantId, name: 'Beverages', sortOrder: 2 },
    });
    const dineInCh = await ownerPrisma.salesChannel.create({
      data: { tenantId, code: `DI_${randomUUID().slice(0, 8)}`, name: 'Dine-in' },
    });
    const onlineCh =
      (await ownerPrisma.salesChannel.findFirst({
        where: { tenantId, code: 'ONLINE' },
      })) ??
      (await ownerPrisma.salesChannel.create({
        data: { tenantId, code: 'ONLINE', name: 'Online' },
      }));

    const biryani = await ownerPrisma.menuItem.create({
      data: {
        tenantId,
        categoryId: catFood.id,
        taxRuleId: taxRule.id,
        name: 'Veg Biryani',
        foodType: 'VEG',
        variants: { create: [{ name: 'Regular', pricePaise: 25000 }] },
      },
      include: { variants: true },
    });
    const lassi = await ownerPrisma.menuItem.create({
      data: {
        tenantId,
        categoryId: catDrinks.id,
        taxRuleId: taxRule.id,
        name: 'Sweet Lassi',
        foodType: 'VEG',
        variants: { create: [{ name: 'Glass', pricePaise: 8000 }] },
      },
      include: { variants: true },
    });
    const paneer = await ownerPrisma.menuItem.create({
      data: {
        tenantId,
        categoryId: catFood.id,
        taxRuleId: taxRule.id,
        name: 'Paneer Tikka',
        foodType: 'VEG',
        variants: { create: [{ name: 'Full', pricePaise: 30000 }] },
      },
      include: { variants: true },
    });

    return {
      outlet,
      catFood,
      catDrinks,
      dineInCh,
      onlineCh,
      biryani,
      lassi,
      paneer,
    };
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

  it('supports station routing priority, multi-station split, incremental sends, idempotency, qty/notes/void rules, and blocks archiving active stations', async () => {
    const owner = await signupOwner('KOT Spice Kitchen', 'Owner KOT');
    const tenantId = owner.user.tenantId;
    const { outlet, catDrinks, dineInCh, biryani, lassi, paneer } =
      await seedOutletWithMenu(owner.accessToken, tenantId, 'RESTAURANT');

    const cashier = await createStaffWithPin({
      tenantId,
      roleName: 'Cashier',
      outletId: outlet.id,
      pin: '1122',
    });
    const manager = await createStaffWithPin({
      tenantId,
      roleName: 'Manager',
      outletId: outlet.id,
      pin: '9988',
    });

    // Cashier cannot manage stations
    await request(app.getHttpServer())
      .post(`/outlets/${outlet.id}/stations`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ name: 'Bar' })
      .expect(403);

    // Default station "Kitchen" exists
    const initialStationsRes = await request(app.getHttpServer())
      .get(`/outlets/${outlet.id}/stations`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const initialStations = initialStationsRes.body as Array<{
      id: string;
      name: string;
      isDefault: boolean;
    }>;
    expect(initialStations).toHaveLength(1);
    expect(initialStations[0].name).toBe('Kitchen');
    expect(initialStations[0].isDefault).toBe(true);
    const defaultKitchen = initialStations[0];

    // Create Bar and Tandoor stations
    const barRes = await request(app.getHttpServer())
      .post(`/outlets/${outlet.id}/stations`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Bar', sortOrder: 1 })
      .expect(201);
    const barStation = barRes.body as { id: string; name: string };

    const tandoorRes = await request(app.getHttpServer())
      .post(`/outlets/${outlet.id}/stations`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Tandoor', sortOrder: 2 })
      .expect(201);
    const tandoorStation = tandoorRes.body as { id: string; name: string };

    // Routing: Beverages category -> Bar; Paneer item (in Main Course) -> Tandoor; Biryani (unrouted) -> default Kitchen
    await request(app.getHttpServer())
      .put(`/outlets/${outlet.id}/station-routes`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        routes: [
          { categoryId: catDrinks.id, stationId: barStation.id },
          { itemId: paneer.id, stationId: tandoorStation.id },
        ],
      })
      .expect(200);

    const area = await ownerPrisma.diningArea.create({
      data: { tenantId, outletId: outlet.id, name: 'Hall' },
    });
    const table = await ownerPrisma.diningTable.create({
      data: { tenantId, outletId: outlet.id, areaId: area.id, name: 'T1', seats: 4 },
    });

    // Create DINE_IN order (MANUAL kotMode): 3 items across 3 stations
    const orderRes = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId: outlet.id,
        orderType: 'DINE_IN',
        channelCode: dineInCh.code,
        tableId: table.id,
        items: [
          { clientId: randomUUID(), variantId: biryani.variants[0].id, qty: 1, notes: 'Less oil' },
          { clientId: randomUUID(), variantId: lassi.variants[0].id, qty: 2 },
          { clientId: randomUUID(), variantId: paneer.variants[0].id, qty: 1 },
        ],
      })
      .expect(201);
    let order = orderRes.body as {
      id: string;
      version: number;
      items: Array<{ id: string; menuItemId: string; qty: number; sentQty: number }>;
    };
    expect(order.items.every((i) => i.sentQty === 0)).toBe(true);

    // Send KOT (splits into 3 KOTs: Kitchen, Bar, Tandoor)
    const sendClientId = randomUUID();
    const send1Res = await request(app.getHttpServer())
      .post(`/orders/${order.id}/send-kot`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ version: order.version, clientId: sendClientId })
      .expect(200);
    const send1 = send1Res.body as {
      kots: Array<{
        id: string;
        kotNumber: number;
        kind: string;
        stationId: string;
        items: Array<{ itemName: string; qty: number; notes: string | null }>;
      }>;
    };
    expect(send1.kots).toHaveLength(3);
    expect(send1.kots.map((k) => k.kotNumber)).toEqual([1, 2, 3]);
    expect(send1.kots.find((k) => k.stationId === defaultKitchen.id)?.items[0]).toMatchObject({
      itemName: 'Veg Biryani',
      qty: 1,
      notes: 'Less oil',
    });
    expect(send1.kots.find((k) => k.stationId === barStation.id)?.items[0]).toMatchObject({
      itemName: 'Sweet Lassi',
      qty: 2,
    });
    expect(send1.kots.find((k) => k.stationId === tandoorStation.id)?.items[0]).toMatchObject({
      itemName: 'Paneer Tikka',
      qty: 1,
    });
    expect(queueKotPrintMock).toHaveBeenCalledTimes(1);
    expect(emitKotCreatedMock).toHaveBeenCalledTimes(1);

    // Retry with same clientId -> returns same 3 KOTs, no duplicates
    const retryRes = await request(app.getHttpServer())
      .post(`/orders/${order.id}/send-kot`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ version: order.version, clientId: sendClientId })
      .expect(200);
    const retryBody = retryRes.body as typeof send1;
    expect(retryBody.kots.map((k) => k.id)).toEqual(send1.kots.map((k) => k.id));

    // Reload order -> version bumped to 2, sentQty updated
    const reloaded1 = (
      await request(app.getHttpServer())
        .get(`/orders/${order.id}`)
        .set('Authorization', `Bearer ${cashier.accessToken}`)
        .expect(200)
    ).body as typeof order;
    order = reloaded1;
    expect(order.items.every((i) => i.sentQty === i.qty)).toBe(true);

    // Nothing unsent -> returns 200 with empty list
    const emptySendRes = await request(app.getHttpServer())
      .post(`/orders/${order.id}/send-kot`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ version: order.version, clientId: randomUUID() })
      .expect(200);
    expect((emptySendRes.body as { kots: unknown[] }).kots).toEqual([]);

    // Cannot archive Bar while it has an active KOT
    await request(app.getHttpServer())
      .post(`/outlets/${outlet.id}/stations/${barStation.id}/archive`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(409);

    // Editing notes of a sent item is rejected
    const biryaniItem = order.items.find((i) => i.menuItemId === biryani.id)!;
    const notesErr = await request(app.getHttpServer())
      .patch(`/orders/${order.id}/items/${biryaniItem.id}`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ version: order.version, notes: 'Extra spicy' })
      .expect(400);
    expect((notesErr.body as { message: string }).message).toMatch(/void and re-add/i);

    // Increasing qty on a sent item is allowed; next send sends only the extra qty
    const incRes = await request(app.getHttpServer())
      .patch(`/orders/${order.id}/items/${biryaniItem.id}`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ version: order.version, qty: 3 })
      .expect(200);
    order = incRes.body as typeof order;

    const send2Res = await request(app.getHttpServer())
      .post(`/orders/${order.id}/send-kot`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ version: order.version, clientId: randomUUID() })
      .expect(200);
    const send2 = send2Res.body as typeof send1;
    expect(send2.kots).toHaveLength(1);
    expect(send2.kots[0].kotNumber).toBe(4);
    expect(send2.kots[0].items).toHaveLength(1);
    expect(send2.kots[0].items[0].qty).toBe(2); // 3 - 1 = 2 extra

    order = (
      await request(app.getHttpServer())
        .get(`/orders/${order.id}`)
        .set('Authorization', `Bearer ${cashier.accessToken}`)
        .expect(200)
    ).body as typeof order;

    // Decreasing qty of a sent item requires VOID_ITEM approval
    await request(app.getHttpServer())
      .patch(`/orders/${order.id}/items/${biryaniItem.id}`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ version: order.version, qty: 1 })
      .expect(403);

    const approvalRes = await request(app.getHttpServer())
      .post('/approvals')
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        outletId: outlet.id,
        action: 'VOID_ITEM',
        orderId: order.id,
        username: manager.username,
        pin: '9988',
      })
      .expect(201);
    const { approvalId } = approvalRes.body as { approvalId: string };

    const decRes = await request(app.getHttpServer())
      .patch(`/orders/${order.id}/items/${biryaniItem.id}`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        version: order.version,
        qty: 1,
        approvalId,
        reason: 'Customer changed mind',
      })
      .expect(200);
    order = decRes.body as typeof order;

    const cancelKots = await ownerPrisma.kot.findMany({
      where: { tenantId, orderId: order.id, kind: 'CANCEL' },
      include: { items: true },
    });
    expect(cancelKots).toHaveLength(1);
    expect(cancelKots[0].stationId).toBe(defaultKitchen.id);
    expect(cancelKots[0].kotNumber).toBe(5);
    expect(cancelKots[0].items[0].qty).toBe(2); // 3 - 1 = 2 cancelled
  });

  it('auto-sends KOTs for cloud kitchens, online orders, and on takeaway settle, and restarts KOT numbers each business day', async () => {
    const owner = await signupOwner('Cloud KOT Bistro', 'Cloud Owner');
    const tenantId = owner.user.tenantId;
    const growthPlan = await ownerPrisma.plan.findFirst({ where: { code: 'growth' } });
    if (growthPlan) {
      await ownerPrisma.tenant.update({
        where: { id: tenantId },
        data: { planId: growthPlan.id },
      });
    }

    // 1. Cloud Kitchen (defaults to AUTO_ON_SAVE)
    const ck = await seedOutletWithMenu(owner.accessToken, tenantId, 'CLOUD_KITCHEN');
    const ckCashier = await createStaffWithPin({
      tenantId,
      roleName: 'Cashier',
      outletId: ck.outlet.id,
      pin: '2233',
    });

    const ckOrderRes = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${ckCashier.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId: ck.outlet.id,
        orderType: 'DELIVERY',
        channelCode: ck.dineInCh.code,
        items: [{ clientId: randomUUID(), variantId: ck.biryani.variants[0].id, qty: 1 }],
      })
      .expect(201);
    const ckOrder = ckOrderRes.body as {
      id: string;
      version: number;
      items: Array<{ sentQty: number }>;
    };
    expect(ckOrder.items[0].sentQty).toBe(1);

    const ckKots = await ownerPrisma.kot.findMany({
      where: { tenantId, orderId: ckOrder.id },
    });
    expect(ckKots).toHaveLength(1);
    expect(ckKots[0].kotNumber).toBe(1);

    // Add item to cloud kitchen order -> auto-sends KOT #2
    const ckAddRes = await request(app.getHttpServer())
      .post(`/orders/${ckOrder.id}/items`)
      .set('Authorization', `Bearer ${ckCashier.accessToken}`)
      .send({
        version: ckOrder.version,
        items: [{ clientId: randomUUID(), variantId: ck.lassi.variants[0].id, qty: 1 }],
      })
      .expect(201);
    expect((ckAddRes.body as { items: Array<{ sentQty: number }> }).items[1].sentQty).toBe(1);

    const ckKotsAfter = await ownerPrisma.kot.findMany({
      where: { tenantId, orderId: ckOrder.id },
      orderBy: { kotNumber: 'asc' },
    });
    expect(ckKotsAfter.map((k) => k.kotNumber)).toEqual([1, 2]);

    // 2. Restaurant (MANUAL) with online order -> auto-sends; takeaway settle -> sends unsent
    const rest = await seedOutletWithMenu(owner.accessToken, tenantId, 'RESTAURANT');
    const restCashier = await createStaffWithPin({
      tenantId,
      roleName: 'Cashier',
      outletId: rest.outlet.id,
      pin: '3344',
    });

    const onlineOrderRes = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${restCashier.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId: rest.outlet.id,
        orderType: 'DELIVERY',
        channelCode: 'ONLINE',
        aggregator: 'ZOMATO',
        aggregatorOrderRef: 'ZOM-1001',
        items: [{ clientId: randomUUID(), variantId: rest.biryani.variants[0].id, qty: 1 }],
      })
      .expect(201);
    expect((onlineOrderRes.body as { items: Array<{ sentQty: number }> }).items[0].sentQty).toBe(1);

    // Takeaway order in MANUAL mode: not sent on create, sent on settle
    const taRes = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${restCashier.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId: rest.outlet.id,
        orderType: 'TAKEAWAY',
        channelCode: rest.dineInCh.code,
        items: [{ clientId: randomUUID(), variantId: rest.lassi.variants[0].id, qty: 1 }],
      })
      .expect(201);
    const taOrder = taRes.body as {
      id: string;
      version: number;
      totals: { grandTotalPaise: number };
      items: Array<{ sentQty: number }>;
    };
    expect(taOrder.items[0].sentQty).toBe(0);

    const settleRes = await request(app.getHttpServer())
      .post(`/orders/${taOrder.id}/settle`)
      .set('Authorization', `Bearer ${restCashier.accessToken}`)
      .send({
        version: taOrder.version,
        payments: [
          {
            clientId: randomUUID(),
            method: 'CASH',
            amountPaise: taOrder.totals.grandTotalPaise,
            tenderedPaise: taOrder.totals.grandTotalPaise,
          },
        ],
      })
      .expect(200);
    expect((settleRes.body as { items: Array<{ sentQty: number }> }).items[0].sentQty).toBe(1);

    // 3. KOT numbers restart on a new businessDate
    const tomorrowOrder = await ownerPrisma.posOrder.create({
      data: {
        tenantId,
        outletId: rest.outlet.id,
        clientId: randomUUID(),
        orderNumber: 1,
        businessDate: '2099-01-02',
        orderType: 'DINE_IN',
        channelId: rest.dineInCh.id,
        totals: {},
        createdBy: restCashier.userId,
        items: {
          create: [
            {
              clientId: randomUUID(),
              outletId: rest.outlet.id,
              businessDate: '2099-01-02',
              menuItemId: rest.biryani.id,
              variantId: rest.biryani.variants[0].id,
              itemName: 'Veg Biryani',
              variantName: 'Regular',
              unitPricePaise: 25000,
              addons: [],
              qty: 1,
              taxRateBp: 500,
            },
          ],
        },
      },
    });
    const tomorrowSend = await request(app.getHttpServer())
      .post(`/orders/${tomorrowOrder.id}/send-kot`)
      .set('Authorization', `Bearer ${restCashier.accessToken}`)
      .send({ version: 1, clientId: randomUUID() })
      .expect(200);
    expect((tomorrowSend.body as { kots: Array<{ kotNumber: number }> }).kots[0].kotNumber).toBe(1);

    // 4. Tenant isolation: another tenant cannot access this outlet's stations or send KOT
    const otherOwner = await signupOwner('Other Bistro', 'Other Owner');
    await request(app.getHttpServer())
      .get(`/outlets/${rest.outlet.id}/stations`)
      .set('Authorization', `Bearer ${otherOwner.accessToken}`)
      .expect(404);
    await request(app.getHttpServer())
      .post(`/orders/${taOrder.id}/send-kot`)
      .set('Authorization', `Bearer ${otherOwner.accessToken}`)
      .send({ version: 1, clientId: randomUUID() })
      .expect(404);
  });
});
