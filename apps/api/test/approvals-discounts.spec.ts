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

describe('Discounts, Voids & Manager Approvals Integration Tests', () => {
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
    if (keys.length > 0) {
      await redis.del(...keys);
    }
    const pinKeys = await redis.keys('pin:lockout:*');
    if (pinKeys.length > 0) {
      await redis.del(...pinKeys);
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

  it('enforces discount limits, single-use/expiry/order-bound approvals, non-self-approval, void rules, service-charge toggle, and audit logs', async () => {
    const owner = await signupOwner('Royal Rasoi', 'Owner R');
    const tenantId = owner.user.tenantId;

    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Bistro', businessType: 'RESTAURANT' })
      .expect(201);
    const outletId = (outletRes.body as { id: string }).id;

    // Enable 10% service charge (with 5% tax) and maxDiscountBpWithoutApproval = 1000 (10%)
    await request(app.getHttpServer())
      .patch(`/outlets/${outletId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        settings: {
          maxDiscountBpWithoutApproval: 1000,
          serviceCharge: { enabled: true, rateBp: 1000, taxRateBp: 500 },
        },
      })
      .expect(200);

    const cashier = await createStaffWithPin({
      tenantId,
      roleName: 'Cashier',
      outletId,
      pin: '1234',
    });
    const manager = await createStaffWithPin({
      tenantId,
      roleName: 'Manager',
      outletId,
      pin: '5678',
    });

    const taxRule = await ownerPrisma.taxRule.findFirstOrThrow({ where: { tenantId } });
    const category = await ownerPrisma.menuCategory.create({
      data: { tenantId, name: 'Starters', sortOrder: 1 },
    });
    const item = await ownerPrisma.menuItem.create({
      data: {
        tenantId,
        categoryId: category.id,
        name: 'Tikka Platter',
        foodType: 'VEG',
        taxRuleId: taxRule.id,
        sortOrder: 1,
      },
    });
    const variant = await ownerPrisma.variant.create({
      data: { tenantId, itemId: item.id, name: 'Regular', pricePaise: 20000, sortOrder: 1 },
    });

    // Create two takeaway orders: order1 (2 items: 1 + 1) and order2 (1 item)
    const order1Res = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId,
        orderType: 'TAKEAWAY',
        channelCode: 'DINE_IN',
        items: [
          { clientId: randomUUID(), variantId: variant.id, qty: 1 },
          { clientId: randomUUID(), variantId: variant.id, qty: 1 },
        ],
      })
      .expect(201);
    const order1 = order1Res.body as {
      id: string;
      version: number;
      totals: { grossPaise: number; serviceChargePaise: number; discountPaise: number };
      items: Array<{ id: string }>;
    };
    expect(order1.totals.grossPaise).toBe(40000);
    expect(order1.totals.serviceChargePaise).toBe(4000);

    const order2Res = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId,
        orderType: 'TAKEAWAY',
        channelCode: 'DINE_IN',
        items: [{ clientId: randomUUID(), variantId: variant.id, qty: 1 }],
      })
      .expect(201);
    const order2Id = (order2Res.body as { id: string }).id;

    // 1. Cashier applies 10% discount (<= maxDiscountBpWithoutApproval=1000) WITHOUT approval -> succeeds
    const underLimitRes = await request(app.getHttpServer())
      .put(`/orders/${order1.id}/discount`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        version: 1,
        orderDiscount: { type: 'PERCENT', value: 1000 },
        reason: 'Regular customer 10%',
      })
      .expect(200);
    expect((underLimitRes.body as { version: number; totals: { discountPaise: number } }).totals.discountPaise).toBe(4000);

    // 2. Cashier applies 20% discount (> 10%) WITHOUT approval -> 403
    await request(app.getHttpServer())
      .put(`/orders/${order1.id}/discount`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        version: 2,
        orderDiscount: { type: 'PERCENT', value: 2000 },
        reason: 'VIP 20%',
      })
      .expect(403);

    // 3. Cashier cannot self-approve DISCOUNT (403)
    await request(app.getHttpServer())
      .post('/approvals')
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        outletId,
        action: 'DISCOUNT',
        orderId: order1.id,
        username: cashier.username,
        pin: '1234',
      })
      .expect(403);

    // 4. Manager approves DISCOUNT for order2 -> cannot be used on order1 (403)
    const wrongOrderApprovalRes = await request(app.getHttpServer())
      .post('/approvals')
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        outletId,
        action: 'DISCOUNT',
        orderId: order2Id,
        username: manager.username,
        pin: '5678',
      })
      .expect(201);
    const wrongOrderApprovalId = (wrongOrderApprovalRes.body as { approvalId: string }).approvalId;

    await request(app.getHttpServer())
      .put(`/orders/${order1.id}/discount`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        version: 2,
        orderDiscount: { type: 'PERCENT', value: 2000 },
        reason: 'Wrong order approval',
        approvalId: wrongOrderApprovalId,
      })
      .expect(403);

    // 5. Expired approval -> 403
    const expiredApprovalRes = await request(app.getHttpServer())
      .post('/approvals')
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        outletId,
        action: 'DISCOUNT',
        orderId: order1.id,
        username: manager.username,
        pin: '5678',
      })
      .expect(201);
    const expiredApprovalId = (expiredApprovalRes.body as { approvalId: string }).approvalId;
    await ownerPrisma.approval.update({
      where: { id: expiredApprovalId },
      data: { expiresAt: new Date(Date.now() - 10_000) },
    });
    await request(app.getHttpServer())
      .put(`/orders/${order1.id}/discount`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        version: 2,
        orderDiscount: { type: 'PERCENT', value: 2000 },
        reason: 'Expired approval',
        approvalId: expiredApprovalId,
      })
      .expect(403);

    // 6. Valid Manager approval for order1 -> 20% discount succeeds (version -> 3)
    const validDiscountApprovalRes = await request(app.getHttpServer())
      .post('/approvals')
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        outletId,
        action: 'DISCOUNT',
        orderId: order1.id,
        username: manager.username,
        pin: '5678',
      })
      .expect(201);
    const validDiscountApprovalId = (validDiscountApprovalRes.body as { approvalId: string }).approvalId;

    const overLimitRes = await request(app.getHttpServer())
      .put(`/orders/${order1.id}/discount`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        version: 2,
        orderDiscount: { type: 'PERCENT', value: 2000 },
        reason: 'Manager approved 20%',
        approvalId: validDiscountApprovalId,
      })
      .expect(200);
    expect((overLimitRes.body as { version: number; totals: { discountPaise: number } }).totals.discountPaise).toBe(8000);

    // 7. Reusing the same approvalId -> 403
    await request(app.getHttpServer())
      .put(`/orders/${order1.id}/discount`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        version: 3,
        orderDiscount: { type: 'PERCENT', value: 2500 },
        reason: 'Reuse attempt',
        approvalId: validDiscountApprovalId,
      })
      .expect(403);

    // 8. Cashier removes service charge (PUT /orders/:id/service-charge) -> version -> 4
    const noScRes = await request(app.getHttpServer())
      .put(`/orders/${order1.id}/service-charge`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ version: 3, enabled: false })
      .expect(200);
    expect((noScRes.body as { totals: { serviceChargePaise: number } }).totals.serviceChargePaise).toBe(0);

    // 9. Void item while OPEN -> free without approval; stays in DB as VOIDED, excluded from totals (version -> 5)
    const voidOpenRes = await request(app.getHttpServer())
      .post(`/orders/${order1.id}/items/${order1.items[0].id}/void`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ version: 4, reason: 'Wrong entry' })
      .expect(200);
    const voidOpenOrder = voidOpenRes.body as {
      version: number;
      totals: { grossPaise: number };
      items: Array<{ id: string; status: string }>;
    };
    expect(voidOpenOrder.totals.grossPaise).toBe(20000);
    expect(voidOpenOrder.items.find((i) => i.id === order1.items[0].id)?.status).toBe('VOIDED');

    // 10. Mark order BILLED, then voiding remaining item without approval fails (403)
    await ownerPrisma.posOrder.update({
      where: { id: order1.id },
      data: { status: 'BILLED' },
    });
    await request(app.getHttpServer())
      .post(`/orders/${order1.id}/items/${order1.items[1].id}/void`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ version: 5, reason: 'Guest cancelled after bill' })
      .expect(403);

    // Manager approves VOID_ITEM -> succeeds (version -> 6)
    const voidApprovalRes = await request(app.getHttpServer())
      .post('/approvals')
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        outletId,
        action: 'VOID_ITEM',
        orderId: order1.id,
        username: manager.username,
        pin: '5678',
      })
      .expect(201);
    const voidApprovalId = (voidApprovalRes.body as { approvalId: string }).approvalId;

    const voidBilledRes = await request(app.getHttpServer())
      .post(`/orders/${order1.id}/items/${order1.items[1].id}/void`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ version: 5, reason: 'Guest cancelled after bill', approvalId: voidApprovalId })
      .expect(200);
    expect((voidBilledRes.body as { totals: { grossPaise: number } }).totals.grossPaise).toBe(0);

    // 11. Verify audit logs record BOTH requestedBy (cashier) and approvedBy (manager)
    const discountAudit = await ownerPrisma.auditLog.findFirst({
      where: {
        tenantId,
        entityId: order1.id,
        action: 'ORDER_DISCOUNT_APPLIED',
      },
      orderBy: { createdAt: 'desc' },
    });
    expect(discountAudit).not.toBeNull();
    expect(discountAudit?.metadata).toMatchObject({
      requestedBy: cashier.userId,
      approvedBy: manager.userId,
      approvalId: validDiscountApprovalId,
    });

    const approvalGrantedAudit = await ownerPrisma.auditLog.findFirst({
      where: {
        tenantId,
        entityId: validDiscountApprovalId,
        action: 'APPROVAL_GRANTED',
      },
    });
    expect(approvalGrantedAudit).not.toBeNull();
    expect(approvalGrantedAudit?.metadata).toMatchObject({
      requestedBy: cashier.userId,
      approvedBy: manager.userId,
      orderId: order1.id,
      approvalAction: 'DISCOUNT',
    });
  });
});
