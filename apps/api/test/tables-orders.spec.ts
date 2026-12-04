import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { AuthTokensResponse } from '../src/auth/auth.service.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import { GLOBAL_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { computeBusinessDate } from '../src/orders/orders.service.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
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

describe('Tables & Orders API Integration Tests', () => {
  let app: INestApplication<App>;
  let ownerPrisma: PrismaMigrateService;
  let redis: RedisService;
  let jwtService: JwtService;
  const otpSender = new CapturingOtpSender();

  const createdTenantIds: string[] = [];
  const usedPhones: string[] = [];

  function nextPhone(): string {
    const phone = `+919${randomInt(100_000_000, 999_999_999)}`;
    usedPhones.push(phone);
    return phone;
  }

  async function signupOwner(
    businessName: string,
    ownerName: string,
  ): Promise<AuthTokensResponse> {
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

  async function createStaffToken(params: {
    tenantId: string;
    roleName: string;
    outletIds: string[];
  }): Promise<{ userId: string; accessToken: string }> {
    const role = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: params.tenantId, name: params.roleName },
    });
    const userId = randomUUID();
    await ownerPrisma.appUser.create({
      data: {
        id: userId,
        tenantId: params.tenantId,
        name: `${params.roleName} User`,
        username: `${params.roleName.toLowerCase()}_${userId.slice(0, 8)}`,
        phone: nextPhone(),
        roleId: role.id,
        status: 'ACTIVE',
      },
    });
    for (const outletId of params.outletIds) {
      await ownerPrisma.userOutlet.create({
        data: {
          tenantId: params.tenantId,
          userId,
          outletId,
        },
      });
    }

    const permissions = SYSTEM_ROLE_PERMISSIONS[params.roleName] ?? [];
    const accessToken = jwtService.sign({
      userId,
      tenantId: params.tenantId,
      role: params.roleName,
      permissions,
    });
    return { userId, accessToken };
  }

  async function seedMenuForTenant(tenantId: string, outletId: string) {
    const dineInChannel =
      (await ownerPrisma.salesChannel.findFirst({ where: { tenantId, code: 'DINE_IN' } })) ??
      (await ownerPrisma.salesChannel.create({
        data: { tenantId, code: 'DINE_IN', name: 'Dine In', sortOrder: 1 },
      }));
    const onlineChannel =
      (await ownerPrisma.salesChannel.findFirst({ where: { tenantId, code: 'ONLINE' } })) ??
      (await ownerPrisma.salesChannel.create({
        data: { tenantId, code: 'ONLINE', name: 'Online', sortOrder: 2 },
      }));
    const taxRule =
      (await ownerPrisma.taxRule.findFirst({ where: { tenantId, rateBp: 500 } })) ??
      (await ownerPrisma.taxRule.create({
        data: { tenantId, name: 'GST 5%', rateBp: 500, isDefault: true },
      }));
    const category = await ownerPrisma.menuCategory.create({
      data: { tenantId, name: 'Mains', sortOrder: 1 },
    });
    const item = await ownerPrisma.menuItem.create({
      data: {
        tenantId,
        categoryId: category.id,
        name: 'Paneer Butter Masala',
        foodType: 'VEG',
        taxRuleId: taxRule.id,
        sortOrder: 1,
      },
    });
    const variant = await ownerPrisma.variant.create({
      data: {
        tenantId,
        itemId: item.id,
        name: 'Full',
        pricePaise: 20000,
        sortOrder: 1,
      },
    });
    await ownerPrisma.channelPrice.create({
      data: {
        tenantId,
        variantId: variant.id,
        channelId: onlineChannel.id,
        pricePaise: 24000,
      },
    });
    const unavailableItem = await ownerPrisma.menuItem.create({
      data: {
        tenantId,
        categoryId: category.id,
        name: 'Sold Out Curry',
        foodType: 'VEG',
        taxRuleId: taxRule.id,
        sortOrder: 2,
      },
    });
    const unavailableVariant = await ownerPrisma.variant.create({
      data: {
        tenantId,
        itemId: unavailableItem.id,
        name: 'Regular',
        pricePaise: 15000,
        sortOrder: 1,
      },
    });
    await ownerPrisma.itemOutletAvailability.create({
      data: {
        tenantId,
        itemId: unavailableItem.id,
        outletId,
        isAvailable: false,
      },
    });

    const addonGroup = await ownerPrisma.addonGroup.create({
      data: {
        tenantId,
        name: 'Spice Level',
        minSelect: 1,
        maxSelect: 1,
      },
    });
    const addonMedium = await ownerPrisma.addon.create({
      data: {
        tenantId,
        groupId: addonGroup.id,
        name: 'Medium',
        pricePaise: 1000,
        foodType: 'VEG',
        sortOrder: 1,
      },
    });
    const addonHot = await ownerPrisma.addon.create({
      data: {
        tenantId,
        groupId: addonGroup.id,
        name: 'Extra Spicy',
        pricePaise: 1500,
        foodType: 'VEG',
        sortOrder: 2,
      },
    });
    await ownerPrisma.itemAddonGroup.create({
      data: {
        tenantId,
        itemId: item.id,
        groupId: addonGroup.id,
        sortOrder: 1,
      },
    });

    const unattachedGroup = await ownerPrisma.addonGroup.create({
      data: { tenantId, name: 'Beverage Addons', minSelect: 0, maxSelect: 1 },
    });
    const unattachedAddon = await ownerPrisma.addon.create({
      data: {
        tenantId,
        groupId: unattachedGroup.id,
        name: 'Ice',
        pricePaise: 500,
        foodType: 'VEG',
      },
    });

    return {
      dineInChannel,
      onlineChannel,
      taxRule,
      item,
      variant,
      unavailableVariant,
      addonMedium,
      addonHot,
      unattachedAddon,
    };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(OTP_SENDER)
      .useValue(otpSender)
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

    ownerPrisma = moduleRef.get(PrismaMigrateService);
    redis = moduleRef.get(RedisService);
    jwtService = moduleRef.get(JwtService);

    await ownerPrisma.plan.upsert({
      where: { code: 'trial' },
      update: { name: 'Trial', maxOutlets: 5, maxUsers: 20, priceMonthlyPaise: 0 },
      create: {
        code: 'trial',
        name: 'Trial',
        maxOutlets: 5,
        maxUsers: 20,
        modules: {},
        priceMonthlyPaise: 0,
      },
    });

    for (const perm of GLOBAL_PERMISSIONS) {
      await ownerPrisma.permission.upsert({
        where: { code: perm.code },
        update: { description: perm.description },
        create: perm,
      });
    }
  });

  beforeEach(async () => {
    const keys = await redis.keys('ratelimit:otp:*');
    if (keys.length > 0) {
      await redis.del(...keys);
    }
  });

  afterAll(async () => {
    for (const phone of usedPhones) {
      await redis.del(`auth:signup:${phone}`);
    }
    for (const tenantId of createdTenantIds) {
      await ownerPrisma.creditNote.deleteMany({ where: { tenantId } });
      await ownerPrisma.invoice.deleteMany({ where: { tenantId } });
      await ownerPrisma.invoiceSequence.deleteMany({ where: { tenantId } });
      await ownerPrisma.orderSequence.deleteMany({ where: { tenantId } });
      await ownerPrisma.payment.deleteMany({ where: { tenantId } });
      await ownerPrisma.orderItem.deleteMany({ where: { tenantId } });
      await ownerPrisma.approval.deleteMany({ where: { tenantId } });
      await ownerPrisma.posOrder.deleteMany({ where: { tenantId } });
      await ownerPrisma.diningTable.deleteMany({ where: { tenantId } });
      await ownerPrisma.diningArea.deleteMany({ where: { tenantId } });
      await ownerPrisma.itemOutletAvailability.deleteMany({ where: { tenantId } });
      await ownerPrisma.itemAddonGroup.deleteMany({ where: { tenantId } });
      await ownerPrisma.addon.deleteMany({ where: { tenantId } });
      await ownerPrisma.addonGroup.deleteMany({ where: { tenantId } });
      await ownerPrisma.channelPrice.deleteMany({ where: { tenantId } });
      await ownerPrisma.variant.deleteMany({ where: { tenantId } });
      await ownerPrisma.menuItem.deleteMany({ where: { tenantId } });
      await ownerPrisma.menuCategory.deleteMany({ where: { tenantId } });
      await ownerPrisma.taxRule.deleteMany({ where: { tenantId } });
      await ownerPrisma.salesChannel.deleteMany({ where: { tenantId } });
      await ownerPrisma.userOutlet.deleteMany({ where: { tenantId } });
      await ownerPrisma.refreshToken.deleteMany({ where: { tenantId } });
      await ownerPrisma.auditLog.deleteMany({ where: { tenantId } });
      await ownerPrisma.appUser.deleteMany({ where: { tenantId } });
      await ownerPrisma.role.deleteMany({ where: { tenantId } });
      await ownerPrisma.outlet.deleteMany({ where: { tenantId } });
      await ownerPrisma.tenant.deleteMany({ where: { id: tenantId } });
    }
    await app.close();
  });

  it('computes IST business date respecting businessDayStartHour', () => {
    // 2026-12-01T22:29:00Z == 2026-12-02 03:59 IST (< 04:00 IST -> still 2026-12-01)
    expect(computeBusinessDate(new Date('2026-12-01T22:29:00.000Z'), 4)).toBe('2026-12-01');
    // 2026-12-01T22:30:00Z == 2026-12-02 04:00 IST (>= 04:00 IST -> 2026-12-02)
    expect(computeBusinessDate(new Date('2026-12-01T22:30:00.000Z'), 4)).toBe('2026-12-02');
  });

  it('supports tables CRUD, idempotent orders, snapshotting, version 409, hold/resume, move table, cancel, and status', async () => {
    const owner = await signupOwner('Spice Garden', 'Owner A');
    const tenantId = owner.user.tenantId;

    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Main Dine-In', businessType: 'RESTAURANT' })
      .expect(201);
    const outletId = (outletRes.body as { id: string }).id;

    const waiter = await createStaffToken({ tenantId, roleName: 'Waiter', outletIds: [outletId] });
    const kitchen = await createStaffToken({ tenantId, roleName: 'Kitchen', outletIds: [outletId] });
    const menu = await seedMenuForTenant(tenantId, outletId);

    // Waiter cannot create areas (requires settings.manage)
    await request(app.getHttpServer())
      .post(`/outlets/${outletId}/areas`)
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send({ name: 'Main Hall' })
      .expect(403);

    // Owner creates area & 2 tables
    const areaRes = await request(app.getHttpServer())
      .post(`/outlets/${outletId}/areas`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Main Hall', sortOrder: 1 })
      .expect(201);
    const areaId = (areaRes.body as { id: string }).id;

    const t1Res = await request(app.getHttpServer())
      .post(`/outlets/${outletId}/tables`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ areaId, name: 'T1', seats: 4 })
      .expect(201);
    const t1Id = (t1Res.body as { id: string }).id;

    const t2Res = await request(app.getHttpServer())
      .post(`/outlets/${outletId}/tables`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ areaId, name: 'T2', seats: 2 })
      .expect(201);
    const t2Id = (t2Res.body as { id: string }).id;

    // Waiter can read areas and tables
    const areasList = await request(app.getHttpServer())
      .get(`/outlets/${outletId}/areas`)
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .expect(200);
    expect((areasList.body as Array<{ id: string }>).map((a) => a.id)).toEqual([areaId]);

    // Kitchen cannot create or list orders
    await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${kitchen.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId,
        orderType: 'DINE_IN',
        channelCode: 'DINE_IN',
        tableId: t1Id,
        items: [],
      })
      .expect(403);

    await request(app.getHttpServer())
      .get(`/orders?outletId=${outletId}`)
      .set('Authorization', `Bearer ${kitchen.accessToken}`)
      .expect(403);

    // Unavailable item rejected
    await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId,
        orderType: 'DINE_IN',
        channelCode: 'DINE_IN',
        tableId: t1Id,
        items: [{ clientId: randomUUID(), variantId: menu.unavailableVariant.id, qty: 1 }],
      })
      .expect(400);

    // Add-on outside min/max (minSelect=1, passing 0 addons) rejected
    await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId,
        orderType: 'DINE_IN',
        channelCode: 'DINE_IN',
        tableId: t1Id,
        items: [{ clientId: randomUUID(), variantId: menu.variant.id, qty: 1, addonIds: [] }],
      })
      .expect(400);

    // Add-on not attached to item rejected
    await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId,
        orderType: 'DINE_IN',
        channelCode: 'DINE_IN',
        tableId: t1Id,
        items: [
          {
            clientId: randomUUID(),
            variantId: menu.variant.id,
            qty: 1,
            addonIds: [menu.unattachedAddon.id],
          },
        ],
      })
      .expect(400);

    // Waiter creates order on T1 (idempotent with clientId)
    const orderClientId = randomUUID();
    const itemClientId = randomUUID();
    const createPayload = {
      clientId: orderClientId,
      outletId,
      orderType: 'DINE_IN',
      channelCode: 'DINE_IN',
      tableId: t1Id,
      guests: 3,
      items: [
        {
          clientId: itemClientId,
          variantId: menu.variant.id,
          qty: 2,
          addonIds: [menu.addonMedium.id],
          notes: 'Less oil',
        },
      ],
    };

    const orderRes1 = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send(createPayload)
      .expect(201);
    const order1 = orderRes1.body as {
      id: string;
      orderNumber: number;
      version: number;
      totals: { grandTotalPaise: number; taxablePaise: number };
      items: Array<{ id: string; unitPricePaise: number }>;
    };
    expect(order1.orderNumber).toBe(1);
    expect(order1.version).toBe(1);
    // (20000 + 1000) * 2 = 42000 taxable + 5% (2100) = 44100
    expect(order1.totals.taxablePaise).toBe(42000);
    expect(order1.totals.grandTotalPaise).toBe(44100);

    // Idempotent retry returns same order without incrementing orderNumber
    const orderRes2 = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send(createPayload)
      .expect(201);
    expect((orderRes2.body as { id: string; orderNumber: number }).id).toBe(order1.id);
    expect((orderRes2.body as { orderNumber: number }).orderNumber).toBe(1);

    // Table conflict: second open order on T1 returns 409
    await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId,
        orderType: 'DINE_IN',
        channelCode: 'DINE_IN',
        tableId: t1Id,
        items: [],
      })
      .expect(409);

    // Table status shows T1 open order, guests, runningTotalPaise, minutesOpen
    const statusRes = await request(app.getHttpServer())
      .get(`/outlets/${outletId}/tables/status`)
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .expect(200);
    const statuses = statusRes.body as Array<{
      id: string;
      openOrderId: string | null;
      guests: number | null;
      runningTotalPaise: number | null;
      minutesOpen: number | null;
    }>;
    const t1Status = statuses.find((s) => s.id === t1Id);
    const t2Status = statuses.find((s) => s.id === t2Id);
    expect(t1Status?.openOrderId).toBe(order1.id);
    expect(t1Status?.guests).toBe(3);
    expect(t1Status?.runningTotalPaise).toBe(44100);
    expect(typeof t1Status?.minutesOpen).toBe('number');
    expect(t2Status?.openOrderId).toBeNull();

    // Mutate menu price AFTER order creation — snapshot must survive
    await ownerPrisma.variant.update({
      where: { id: menu.variant.id },
      data: { pricePaise: 35000 },
    });
    const fetchedAfterMenuChange = await request(app.getHttpServer())
      .get(`/orders/${order1.id}`)
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .expect(200);
    expect(
      (fetchedAfterMenuChange.body as { items: Array<{ unitPricePaise: number }> }).items[0]
        .unitPricePaise,
    ).toBe(20000);
    expect(
      (fetchedAfterMenuChange.body as { totals: { grandTotalPaise: number } }).totals
        .grandTotalPaise,
    ).toBe(44100);

    // Hold order -> version bumps to 2
    const heldRes = await request(app.getHttpServer())
      .post(`/orders/${order1.id}/hold`)
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send({ version: 1 })
      .expect(200);
    expect((heldRes.body as { status: string; version: number }).status).toBe('HELD');
    expect((heldRes.body as { version: number }).version).toBe(2);

    // Stale version 1 returns 409 with currentOrder
    const staleRes = await request(app.getHttpServer())
      .post(`/orders/${order1.id}/resume`)
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send({ version: 1 })
      .expect(409);
    expect((staleRes.body as { currentOrder: { version: number; status: string } }).currentOrder.version).toBe(2);
    expect((staleRes.body as { currentOrder: { status: string } }).currentOrder.status).toBe('HELD');

    // Resume with version 2 -> version 3
    await request(app.getHttpServer())
      .post(`/orders/${order1.id}/resume`)
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send({ version: 2 })
      .expect(200);

    // Move order from T1 to T2 -> version 4
    await request(app.getHttpServer())
      .patch(`/orders/${order1.id}`)
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send({ version: 3, tableId: t2Id })
      .expect(200);

    // Add item idempotently -> version 5
    const addItemClientId = randomUUID();
    const addRes1 = await request(app.getHttpServer())
      .post(`/orders/${order1.id}/items`)
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send({
        version: 4,
        items: [
          {
            clientId: addItemClientId,
            variantId: menu.variant.id,
            qty: 1,
            addonIds: [menu.addonHot.id],
          },
        ],
      })
      .expect(201);
    expect((addRes1.body as { version: number }).version).toBe(5);

    // Retry addItems with same clientId (even with old version 4) -> idempotent!
    const addRes2 = await request(app.getHttpServer())
      .post(`/orders/${order1.id}/items`)
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send({
        version: 4,
        items: [
          {
            clientId: addItemClientId,
            variantId: menu.variant.id,
            qty: 1,
            addonIds: [menu.addonHot.id],
          },
        ],
      })
      .expect(201);
    expect((addRes2.body as { version: number; items: unknown[] }).version).toBe(5);
    expect((addRes2.body as { items: unknown[] }).items.length).toBe(2);

    // Update item qty -> version 6
    const updateItemRes = await request(app.getHttpServer())
      .patch(`/orders/${order1.id}/items/${order1.items[0].id}`)
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send({ version: 5, qty: 1 })
      .expect(200);
    expect((updateItemRes.body as { version: number }).version).toBe(6);

    // Cancel order -> audit logged, version 7
    const cancelRes = await request(app.getHttpServer())
      .post(`/orders/${order1.id}/cancel`)
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send({ version: 6, reason: 'Guest left' })
      .expect(200);
    expect((cancelRes.body as { status: string }).status).toBe('CANCELLED');

    const auditRow = await ownerPrisma.auditLog.findFirst({
      where: { tenantId, entityId: order1.id, action: 'ORDER_CANCELLED' },
    });
    expect(auditRow).not.toBeNull();

    // Now T2 can be archived cleanly
    await request(app.getHttpServer())
      .post(`/outlets/${outletId}/tables/${t2Id}/archive`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
  });

  it('rejects tables for cloud kitchens, requires reference for online orders, restarts daily order numbers, and enforces isolation', async () => {
    const ownerA = await signupOwner('Cloud Kitchen Co', 'Owner CK');
    const tenantA = ownerA.user.tenantId;

    const ckOutletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ name: 'CK Hub', businessType: 'CLOUD_KITCHEN' })
      .expect(201);
    const ckOutletId = (ckOutletRes.body as { id: string }).id;

    const menuA = await seedMenuForTenant(tenantA, ckOutletId);

    // Cloud kitchen cannot create areas
    await request(app.getHttpServer())
      .post(`/outlets/${ckOutletId}/areas`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ name: 'Hall' })
      .expect(400);

    // Cloud kitchen cannot create DINE_IN order
    await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId: ckOutletId,
        orderType: 'DINE_IN',
        channelCode: 'DINE_IN',
        items: [],
      })
      .expect(400);

    // ONLINE channel requires aggregator and aggregatorOrderRef
    await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId: ckOutletId,
        orderType: 'DELIVERY',
        channelCode: 'ONLINE',
        items: [
          {
            clientId: randomUUID(),
            variantId: menuA.variant.id,
            qty: 1,
            addonIds: [menuA.addonMedium.id],
          },
        ],
      })
      .expect(400);

    // Valid ONLINE delivery order uses ONLINE channel price (24000) + addon (1000) = 25000
    const onlineOrderRes = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId: ckOutletId,
        orderType: 'DELIVERY',
        channelCode: 'ONLINE',
        aggregator: 'ZOMATO',
        aggregatorOrderRef: 'ZOM-12345',
        items: [
          {
            clientId: randomUUID(),
            variantId: menuA.variant.id,
            qty: 1,
            addonIds: [menuA.addonMedium.id],
          },
        ],
      })
      .expect(201);
    const onlineOrder = onlineOrderRes.body as {
      id: string;
      orderNumber: number;
      businessDate: string;
      totals: { taxablePaise: number };
    };
    expect(onlineOrder.orderNumber).toBe(1);
    expect(onlineOrder.totals.taxablePaise).toBe(25000);

    // Daily order numbers restart when businessDate changes:
    // Move existing order_sequence row to yesterday so today's next order restarts at 1
    await ownerPrisma.orderSequence.updateMany({
      where: { tenantId: tenantA, outletId: ckOutletId },
      data: { businessDate: '2020-01-01' },
    });
    const nextDayOrderRes = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId: ckOutletId,
        orderType: 'TAKEAWAY',
        channelCode: 'DINE_IN',
        items: [],
      })
      .expect(201);
    expect((nextDayOrderRes.body as { orderNumber: number }).orderNumber).toBe(1);

    // Waiter assigned to a different outlet cannot access ckOutletId
    const otherOutletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ name: 'Other Branch', businessType: 'RESTAURANT' })
      .expect(201);
    const otherOutletId = (otherOutletRes.body as { id: string }).id;
    const unassignedWaiter = await createStaffToken({
      tenantId: tenantA,
      roleName: 'Waiter',
      outletIds: [otherOutletId],
    });
    await request(app.getHttpServer())
      .get(`/orders?outletId=${ckOutletId}`)
      .set('Authorization', `Bearer ${unassignedWaiter.accessToken}`)
      .expect(403);

    // Tenant B cannot see Tenant A's order
    const ownerB = await signupOwner('Other Tenant', 'Owner B');
    await request(app.getHttpServer())
      .get(`/orders/${onlineOrder.id}`)
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .expect(404);
  });
});
