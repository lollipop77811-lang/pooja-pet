import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import * as argon2 from 'argon2';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { AuthTokensResponse } from '../src/auth/auth.service.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import { GLOBAL_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { computeFinancialYear, toShortFinancialYear } from '../src/invoices/invoices.service.js';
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

describe('Offline POS Devices & Sync Batch Integration Tests', () => {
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
        name: `${params.roleName} User`,
        username,
        phone: nextPhone(),
        pinHash,
        roleId: role.id,
        status: 'ACTIVE',
      },
    });
    await ownerPrisma.userOutlet.create({
      data: {
        tenantId: params.tenantId,
        userId,
        outletId: params.outletId,
      },
    });

    const accessToken = jwtService.sign({
      userId,
      tenantId: params.tenantId,
      role: params.roleName,
      permissions: permCodes,
    });
    return { userId, username, accessToken };
  }

  async function seedMenuVariant(tenantId: string, pricePaise = 20000) {
    const taxRule =
      (await ownerPrisma.taxRule.findFirst({ where: { tenantId, rateBp: 500 } })) ??
      (await ownerPrisma.taxRule.create({
        data: { tenantId, name: 'GST 5%', rateBp: 500, isDefault: false },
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
      data: { tenantId, itemId: item.id, name: 'Full', pricePaise, sortOrder: 1 },
    });
    return { item, variant, taxRule };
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
    const keys = await redis.keys('ratelimit:*');
    if (keys.length > 0) await redis.del(...keys);
    const pinKeys = await redis.keys('pin:lockout:*');
    if (pinKeys.length > 0) await redis.del(...pinKeys);
  });

  afterAll(async () => {
    for (const phone of usedPhones) {
      await redis.del(`auth:signup:${phone}`);
    }
    for (const tenantId of createdTenantIds) {
      await ownerPrisma.syncReview.deleteMany({ where: { tenantId } });
      await ownerPrisma.menuSnapshot.deleteMany({ where: { tenantId } });
      await ownerPrisma.creditNote.deleteMany({ where: { tenantId } });
      await ownerPrisma.invoice.deleteMany({ where: { tenantId } });
      await ownerPrisma.invoiceSequence.deleteMany({ where: { tenantId } });
      await ownerPrisma.orderSequence.deleteMany({ where: { tenantId } });
      await ownerPrisma.payment.deleteMany({ where: { tenantId } });
      await ownerPrisma.kotItem.deleteMany({ where: { tenantId } });
      await ownerPrisma.kot.deleteMany({ where: { tenantId } });
      await ownerPrisma.orderItem.deleteMany({ where: { tenantId } });
      await ownerPrisma.approval.deleteMany({ where: { tenantId } });
      await ownerPrisma.posOrder.deleteMany({ where: { tenantId } });
      await ownerPrisma.posDevice.deleteMany({ where: { tenantId } });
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

  it('registers & pairs POS devices, binds deviceId to PIN login, separates device vs dashboard invoice series, and saves menu_snapshot', async () => {
    const owner = await signupOwner('Device Kitchen', 'Owner D');
    const tenantId = owner.user.tenantId;
    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Device Outlet', businessType: 'RESTAURANT' })
      .expect(201);
    const outlet = await ownerPrisma.outlet.findUniqueOrThrow({
      where: { id: (outletRes.body as { id: string }).id },
    });
    await ownerPrisma.outlet.update({
      where: { id: outlet.id },
      data: {
        settings: {
          ...(outlet.settings as Record<string, unknown>),
          invoicePrefix: 'DK',
          requireDayOpen: false,
        },
      },
    });
    const staff = await createStaffWithPin({
      tenantId,
      roleName: 'Cashier',
      outletId: outlet.id,
      pin: '1234',
    });
    const { variant } = await seedMenuVariant(tenantId, 20000);

    // Register via settings.manage
    const regRes = await request(app.getHttpServer())
      .post('/pos-devices/register')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ outletId: outlet.id, name: 'Counter 1', deviceCode: '01' })
      .expect(201);
    expect(regRes.body.deviceCode).toBe('01');
    expect(regRes.body.invoiceSeries).toBe('DK01');
    expect(regRes.body.deviceCredential).toBeTruthy();

    // Pair via 6-digit code
    const codeRes = await request(app.getHttpServer())
      .post('/pos-devices/pair-code')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ outletId: outlet.id })
      .expect(201);
    const pairRes = await request(app.getHttpServer())
      .post('/pos-devices/pair')
      .send({ code: codeRes.body.code, name: 'Counter 2', deviceCode: '02' })
      .expect(200);
    expect(pairRes.body.deviceCode).toBe('02');
    expect(pairRes.body.invoiceSeries).toBe('DK02');

    // PIN login with device credential returns token carrying deviceId
    const pinRes = await request(app.getHttpServer())
      .post('/auth/pin-login')
      .send({
        outletCode: outlet.code,
        username: staff.username,
        pin: '1234',
        deviceId: regRes.body.id,
        deviceCredential: regRes.body.deviceCredential,
      })
      .expect(200);
    expect(pinRes.body.user.deviceId).toBe(regRes.body.id);

    // /menu/pos creates menu_snapshot
    const menuRes = await request(app.getHttpServer())
      .get(`/menu/pos?outletId=${outlet.id}&channel=DINE_IN`)
      .set('Authorization', `Bearer ${pinRes.body.accessToken}`)
      .expect(200);
    expect(menuRes.body.menuVersion).toBeGreaterThanOrEqual(1);
    const snap = await ownerPrisma.menuSnapshot.findFirst({
      where: { tenantId, outletId: outlet.id, menuVersion: menuRes.body.menuVersion },
    });
    expect(snap).toBeDefined();

    // Online order from device uses DK01/... while dashboard/no-device uses DK/...
    const fyShort = toShortFinancialYear(computeFinancialYear(new Date()));
    const deviceOrder = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${pinRes.body.accessToken}`)
      .send({
        outletId: outlet.id,
        clientId: randomUUID(),
        orderType: 'TAKEAWAY',
        channelCode: 'TAKEAWAY',
        items: [{ variantId: variant.id, qty: 1, clientId: randomUUID() }],
      })
      .expect(201);
    const deviceBill = await request(app.getHttpServer())
      .post(`/orders/${deviceOrder.body.id}/bill`)
      .set('Authorization', `Bearer ${pinRes.body.accessToken}`)
      .send({ version: deviceOrder.body.version });
    expect(deviceBill.status, JSON.stringify(deviceBill.body)).toBe(200);
    expect(deviceBill.body.invoiceNumber).toBe(`DK01/${fyShort}/00001`);
    expect(deviceBill.body.invoiceNumber.length).toBeLessThanOrEqual(16);

    const dashOrder = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        outletId: outlet.id,
        clientId: randomUUID(),
        orderType: 'TAKEAWAY',
        channelCode: 'TAKEAWAY',
        items: [{ variantId: variant.id, qty: 1, clientId: randomUUID() }],
      })
      .expect(201);
    const dashBill = await request(app.getHttpServer())
      .post(`/orders/${dashOrder.body.id}/bill`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ version: dashOrder.body.version })
      .expect(200);
    expect(dashBill.body.invoiceNumber).toBe(`DK/${fyShort}/000001`);
  });

  it('replays sync batch idempotently, rejects out-of-order & gaps, flags price mismatches & duplicate tables, rejects out-of-bounds timestamps & revoked devices, and isolates tenants', async () => {
    const owner = await signupOwner('Sync Kitchen', 'Owner S');
    const tenantId = owner.user.tenantId;
    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Sync Outlet', businessType: 'RESTAURANT' })
      .expect(201);
    const outlet = await ownerPrisma.outlet.findUniqueOrThrow({
      where: { id: (outletRes.body as { id: string }).id },
    });
    await ownerPrisma.outlet.update({
      where: { id: outlet.id },
      data: {
        settings: {
          ...(outlet.settings as Record<string, unknown>),
          invoicePrefix: 'SK',
          requireDayOpen: false,
        },
      },
    });
    const manager = await createStaffWithPin({
      tenantId,
      roleName: 'Manager',
      outletId: outlet.id,
      pin: '4321',
    });
    const { variant } = await seedMenuVariant(tenantId, 20000);

    const area = await ownerPrisma.diningArea.create({
      data: { tenantId, outletId: outlet.id, name: 'Main Hall', sortOrder: 1 },
    });
    const table = await ownerPrisma.diningTable.create({
      data: { tenantId, outletId: outlet.id, areaId: area.id, name: 'T1', seats: 4 },
    });

    const regRes = await request(app.getHttpServer())
      .post('/pos-devices/register')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ outletId: outlet.id, name: 'Tab A', deviceCode: 'A1' })
      .expect(201);
    const deviceId = regRes.body.id as string;

    const pinRes = await request(app.getHttpServer())
      .post('/auth/pin-login')
      .send({
        outletCode: outlet.code,
        username: manager.username,
        pin: '4321',
        deviceId,
        deviceCredential: regRes.body.deviceCredential,
      })
      .expect(200);
    const deviceToken = pinRes.body.accessToken as string;

    // Fetch /menu/pos at v1 so snapshot is stored for menuVersion
    const menuRes = await request(app.getHttpServer())
      .get(`/menu/pos?outletId=${outlet.id}&channel=DINE_IN`)
      .set('Authorization', `Bearer ${deviceToken}`)
      .expect(200);
    const menuVersion = menuRes.body.menuVersion as number;

    // Update live price while offline so live DB differs from snapshot
    await ownerPrisma.variant.update({
      where: { id: variant.id },
      data: { pricePaise: 25000 },
    });

    const now = new Date();
    const t1 = new Date(now.getTime() - 10 * 60_000).toISOString();
    const t2 = new Date(now.getTime() - 5 * 60_000).toISOString();
    const fyShort = toShortFinancialYear(computeFinancialYear(now));

    const orderClientId = randomUUID();
    const itemClientId = randomUUID();
    const addItemsClientId = randomUUID();
    const invoiceClientId = randomUUID();
    const paymentClientId = randomUUID();
    const closeClientId = randomUUID();

    // Create an existing open order on T1 so offline CREATE_ORDER on T1 triggers duplicate table flag
    await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        outletId: outlet.id,
        clientId: randomUUID(),
        orderType: 'DINE_IN',
        channelCode: 'DINE_IN',
        tableId: table.id,
        items: [{ variantId: variant.id, qty: 1, clientId: randomUUID() }],
      })
      .expect(201);

    const batchPayload = {
      deviceId,
      commands: [
        {
          clientId: orderClientId,
          type: 'CREATE_ORDER',
          createdAt: t1,
          menuVersion,
          payload: {
            orderType: 'DINE_IN',
            channelCode: 'DINE_IN',
            tableId: table.id,
            items: [{ clientId: itemClientId, variantId: variant.id, qty: 1 }],
          },
        },
        {
          clientId: addItemsClientId,
          type: 'ADD_ITEMS',
          createdAt: t2,
          menuVersion,
          payload: {
            orderClientId,
            items: [{ clientId: randomUUID(), variantId: variant.id, qty: 1 }],
          },
        },
        {
          clientId: invoiceClientId,
          type: 'ISSUE_INVOICE',
          createdAt: t2,
          menuVersion,
          payload: {
            orderClientId,
            invoiceNumber: `SKA1/${fyShort}/00001`,
            // Deliberately pass a mismatched grandTotalPaise to test PRICE_MISMATCH flagging
            deviceTotals: { grandTotalPaise: 40000 },
          },
        },
        {
          clientId: paymentClientId,
          type: 'ADD_PAYMENT',
          createdAt: t2,
          menuVersion,
          payload: {
            orderClientId,
            method: 'CASH',
            amountPaise: 40000,
          },
        },
        {
          clientId: closeClientId,
          type: 'CLOSE_ORDER',
          createdAt: t2,
          menuVersion,
          payload: { orderClientId },
        },
      ],
    };

    const batchRes1 = await request(app.getHttpServer())
      .post('/sync/batch')
      .set('Authorization', `Bearer ${deviceToken}`)
      .send(batchPayload)
      .expect(200);

    expect(batchRes1.body.results[0].status).toBe('FLAGGED');
    expect(batchRes1.body.results[0].reason).toBe('possible duplicate table');
    expect(batchRes1.body.results[1].status).toBe('APPLIED');
    expect(batchRes1.body.results[2].status, JSON.stringify(batchRes1.body.results[2])).toBe('FLAGGED');
    expect(batchRes1.body.results[2].reason).toBe(
      'Menu price mismatch between device and server snapshot',
    );
    expect(batchRes1.body.results[2].invoiceNumber).toBe(`SKA1/${fyShort}/00001`);
    expect(batchRes1.body.results[3].status).toBe('APPLIED');
    expect(batchRes1.body.results[4].status).toBe('APPLIED');

    // Replaying the exact same batch twice changes nothing
    const batchRes2 = await request(app.getHttpServer())
      .post('/sync/batch')
      .set('Authorization', `Bearer ${deviceToken}`)
      .send(batchPayload)
      .expect(200);
    expect(batchRes2.body.results[0].status).toBe('ALREADY_APPLIED');
    expect(batchRes2.body.results[2].status).toBe('ALREADY_APPLIED');
    expect(batchRes2.body.results[3].status).toBe('ALREADY_APPLIED');
    expect(batchRes2.body.results[4].status).toBe('ALREADY_APPLIED');

    // Out-of-order invoice (000001 again on new order) rejected; gap (000003) rejected & flagged
    const order2ClientId = randomUUID();
    const seqRes = await request(app.getHttpServer())
      .post('/sync/batch')
      .set('Authorization', `Bearer ${deviceToken}`)
      .send({
        deviceId,
        commands: [
          {
            clientId: order2ClientId,
            type: 'CREATE_ORDER',
            createdAt: t2,
            menuVersion,
            payload: {
              orderType: 'TAKEAWAY',
              channelCode: 'TAKEAWAY',
              items: [{ clientId: randomUUID(), variantId: variant.id, qty: 1 }],
            },
          },
          {
            clientId: randomUUID(),
            type: 'ISSUE_INVOICE',
            createdAt: t2,
            menuVersion,
            payload: { orderClientId: order2ClientId, invoiceNumber: `SKA1/${fyShort}/00001` },
          },
          {
            clientId: randomUUID(),
            type: 'ISSUE_INVOICE',
            createdAt: t2,
            menuVersion,
            payload: { orderClientId: order2ClientId, invoiceNumber: `SKA1/${fyShort}/00003` },
          },
        ],
      })
      .expect(200);
    expect(seqRes.body.results[1].status).toBe('REJECTED');
    expect(seqRes.body.results[1].reason).toContain('Out-of-order');
    expect(seqRes.body.results[2].status).toBe('REJECTED');
    expect(seqRes.body.results[2].reason).toContain('gap');
    expect(seqRes.body.results[2].reviewId).toBeTruthy();

    // Timestamps out of bounds (>48h old and future) rejected
    const tooOld = new Date(now.getTime() - 49 * 60 * 60_000).toISOString();
    const tooFuture = new Date(now.getTime() + 10 * 60_000).toISOString();
    const timeRes = await request(app.getHttpServer())
      .post('/sync/batch')
      .set('Authorization', `Bearer ${deviceToken}`)
      .send({
        deviceId,
        commands: [
          {
            clientId: randomUUID(),
            type: 'CREATE_ORDER',
            createdAt: tooOld,
            menuVersion,
            payload: { orderType: 'TAKEAWAY', channelCode: 'TAKEAWAY' },
          },
          {
            clientId: randomUUID(),
            type: 'CREATE_ORDER',
            createdAt: tooFuture,
            menuVersion,
            payload: { orderType: 'TAKEAWAY', channelCode: 'TAKEAWAY' },
          },
        ],
      })
      .expect(200);
    expect(timeRes.body.results[0].status).toBe('REJECTED');
    expect(timeRes.body.results[0].reason).toContain('48 hours');
    expect(timeRes.body.results[1].status).toBe('REJECTED');
    expect(timeRes.body.results[1].reason).toContain('future');

    // Review list & resolve
    const reviewList = await request(app.getHttpServer())
      .get(`/sync/review?outletId=${outlet.id}`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .expect(200);
    expect(reviewList.body.length).toBeGreaterThanOrEqual(3);
    const firstReviewId = reviewList.body[0].id as string;
    const resolveRes = await request(app.getHttpServer())
      .post(`/sync/review/${firstReviewId}/resolve`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .send({ action: 'APPROVE', note: 'Verified with cashier' })
      .expect(200);
    expect(resolveRes.body.status).toBe('APPROVED');

    // Tenant B isolation
    const tenantB = await signupOwner('Tenant B Kitchen', 'Owner B');
    await request(app.getHttpServer())
      .post('/sync/batch')
      .set('Authorization', `Bearer ${tenantB.accessToken}`)
      .send({ deviceId, commands: [] })
      .expect(404);
    await request(app.getHttpServer())
      .post(`/sync/review/${firstReviewId}/resolve`)
      .set('Authorization', `Bearer ${tenantB.accessToken}`)
      .send({ action: 'DISMISS', note: 'Cross-tenant' })
      .expect(404);

    // Revoked device rejected
    await request(app.getHttpServer())
      .post(`/pos-devices/${deviceId}/revoke`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .post('/sync/batch')
      .set('Authorization', `Bearer ${deviceToken}`)
      .send({ deviceId, commands: [] })
      .expect(403);
  });
});
