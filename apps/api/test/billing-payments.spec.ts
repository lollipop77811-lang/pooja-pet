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
import { computeFinancialYear, InvoicesService } from '../src/invoices/invoices.service.js';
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

describe('Payments, Invoices & Credit Notes Integration Tests', () => {
  let app: INestApplication<App>;
  let appPrisma: PrismaService;
  let ownerPrisma: PrismaMigrateService;
  let redis: RedisService;
  let jwtService: JwtService;
  let invoicesService: InvoicesService;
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

  async function seedSingleVariant(tenantId: string, pricePaise = 20000) {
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
        name: 'Dal Makhani',
        foodType: 'VEG',
        taxRuleId: taxRule.id,
        sortOrder: 1,
      },
    });
    const variant = await ownerPrisma.variant.create({
      data: { tenantId, itemId: item.id, name: 'Full', pricePaise, sortOrder: 1 },
    });
    return variant;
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

    appPrisma = moduleRef.get(PrismaService);
    ownerPrisma = moduleRef.get(PrismaMigrateService);
    redis = moduleRef.get(RedisService);
    jwtService = moduleRef.get(JwtService);
    invoicesService = moduleRef.get(InvoicesService);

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

  it('computes Indian financial year (April-March IST) and restarts sequences per financial year', () => {
    // 2026-03-31 23:59 IST -> 2025-26
    expect(computeFinancialYear(new Date('2026-03-31T18:29:00.000Z'))).toBe('2025-26');
    // 2026-04-01 00:00 IST -> 2026-27
    expect(computeFinancialYear(new Date('2026-03-31T18:30:00.000Z'))).toBe('2026-27');
  });

  it('allocates gapless consecutive invoice numbers 1..50 under 50 parallel bill requests and rolls back cleanly', async () => {
    const owner = await signupOwner('Parallel Kitchen', 'Owner P');
    const tenantId = owner.user.tenantId;

    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Koramangala', businessType: 'CLOUD_KITCHEN' })
      .expect(201);
    const outletId = (outletRes.body as { id: string }).id;

    await request(app.getHttpServer())
      .patch(`/outlets/${outletId}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ settings: { invoicePrefix: 'KOR' } })
      .expect(200);

    // Seed an older financial year sequence (2024-25 at next_no=99) to prove current FY starts at 1
    await ownerPrisma.invoiceSequence.create({
      data: {
        tenantId,
        outletId,
        series: 'KOR',
        financialYear: '2024-25',
        nextNo: 99,
      },
    });

    const variant = await seedSingleVariant(tenantId, 10000);

    // Rolled-back transaction must NOT consume an invoice number
    const currentFy = computeFinancialYear(new Date());
    await expect(
      appPrisma.withTenant(tenantId, async (tx) => {
        await invoicesService.allocateSequenceNumber(tx, {
          tenantId,
          outletId,
          series: 'KOR',
          financialYear: currentFy,
        });
        throw new Error('Simulated failure');
      }),
    ).rejects.toThrow('Simulated failure');

    // Create 50 orders sequentially (fast), then bill all 50 in parallel
    const orders: Array<{ id: string; version: number }> = [];
    for (let i = 0; i < 50; i++) {
      const res = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          clientId: randomUUID(),
          outletId,
          orderType: 'TAKEAWAY',
          channelCode: 'DINE_IN',
          items: [{ clientId: randomUUID(), variantId: variant.id, qty: 1 }],
        })
        .expect(201);
      orders.push(res.body as { id: string; version: number });
    }

    const billResponses = await Promise.all(
      orders.map((o) =>
        request(app.getHttpServer())
          .post(`/orders/${o.id}/bill`)
          .set('Authorization', `Bearer ${owner.accessToken}`)
          .send({ version: o.version })
          .expect(200),
      ),
    );

    const sequenceNumbers = billResponses
      .map((r) => (r.body as { sequenceNo: number }).sequenceNo)
      .sort((a, b) => a - b);

    expect(sequenceNumbers).toEqual(Array.from({ length: 50 }, (_, idx) => idx + 1));

    const invoiceNumbers = billResponses.map(
      (r) => (r.body as { invoiceNumber: string }).invoiceNumber,
    );
    expect(new Set(invoiceNumbers).size).toBe(50);
    for (const num of invoiceNumbers) {
      expect(num.length).toBeLessThanOrEqual(16);
      expect(num.startsWith('KOR/')).toBe(true);
    }
  }, 40000);

  it('supports split payments, change, overpayment rejection, idempotency, settle, partial credit notes, invoice cancel, permissions, and isolation', async () => {
    const ownerA = await signupOwner('Bombay Brasserie', 'Owner A');
    const tenantA = ownerA.user.tenantId;

    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ name: 'Indiranagar', businessType: 'RESTAURANT', gstin: '29ABCDE1234F1Z5' })
      .expect(201);
    const outletId = (outletRes.body as { id: string }).id;

    await request(app.getHttpServer())
      .patch(`/outlets/${outletId}`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({
        settings: {
          invoicePrefix: 'IND',
          legalName: 'Bombay Brasserie Pvt Ltd',
          pricesIncludeGst: false,
        },
      })
      .expect(200);

    const waiter = await createStaffWithPin({
      tenantId: tenantA,
      roleName: 'Waiter',
      outletId,
      pin: '1111',
    });
    const cashier = await createStaffWithPin({
      tenantId: tenantA,
      roleName: 'Cashier',
      outletId,
      pin: '2222',
    });
    const manager = await createStaffWithPin({
      tenantId: tenantA,
      roleName: 'Manager',
      outletId,
      pin: '3333',
    });

    const variant = await seedSingleVariant(tenantA, 20000);

    // Create order with qty 2 -> 40000 + 5% (2000) = 42000 grandTotalPaise
    const orderRes = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId,
        orderType: 'TAKEAWAY',
        channelCode: 'DINE_IN',
        items: [{ clientId: randomUUID(), variantId: variant.id, qty: 2 }],
      })
      .expect(201);
    const order = orderRes.body as {
      id: string;
      version: number;
      totals: { grandTotalPaise: number };
      items: Array<{ id: string }>;
    };
    expect(order.totals.grandTotalPaise).toBe(42000);

    // Empty order cannot be billed
    const emptyOrderRes = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId,
        orderType: 'TAKEAWAY',
        channelCode: 'DINE_IN',
        items: [],
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/orders/${(emptyOrderRes.body as { id: string }).id}/bill`)
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send({ version: 1 })
      .expect(400);

    // Bill order -> creates invoice
    const billRes1 = await request(app.getHttpServer())
      .post(`/orders/${order.id}/bill`)
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send({ version: 1 })
      .expect(200);
    const invoice = billRes1.body as {
      id: string;
      invoiceNumber: string;
      documentType: string;
      sellerSnapshot: { legalName: string };
    };
    expect(invoice.documentType).toBe('TAX_INVOICE');
    expect(invoice.sellerSnapshot.legalName).toBe('Bombay Brasserie Pvt Ltd');

    // Issuing again returns the existing invoice
    const billRes2 = await request(app.getHttpServer())
      .post(`/orders/${order.id}/bill`)
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send({ version: 1 })
      .expect(200);
    expect((billRes2.body as { id: string }).id).toBe(invoice.id);

    // Waiter cannot collect payment (403)
    const upiClientId = randomUUID();
    await request(app.getHttpServer())
      .post(`/orders/${order.id}/payments`)
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send({ clientId: upiClientId, method: 'UPI', amountPaise: 20000 })
      .expect(403);

    // Cashier pays 20000 via UPI
    await request(app.getHttpServer())
      .post(`/orders/${order.id}/payments`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ clientId: upiClientId, method: 'UPI', amountPaise: 20000, reference: 'UPI-999' })
      .expect(201);

    // Idempotent retry with same clientId returns order without duplicating payment
    const retryUpi = await request(app.getHttpServer())
      .post(`/orders/${order.id}/payments`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ clientId: upiClientId, method: 'UPI', amountPaise: 20000, reference: 'UPI-999' })
      .expect(201);
    expect((retryUpi.body as { payments: unknown[] }).payments.length).toBe(1);

    // Overpayment rejected (remaining is 22000, trying 25000)
    await request(app.getHttpServer())
      .post(`/orders/${order.id}/payments`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ clientId: randomUUID(), method: 'CASH', amountPaise: 25000, tenderedPaise: 25000 })
      .expect(400);

    // Remaining 22000 via CASH with tenderedPaise 25000 -> changePaise 3000, order becomes PAID
    const cashPayRes = await request(app.getHttpServer())
      .post(`/orders/${order.id}/payments`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ clientId: randomUUID(), method: 'CASH', amountPaise: 22000, tenderedPaise: 25000 })
      .expect(201);
    const paidOrder = cashPayRes.body as {
      status: string;
      closedAt: string | null;
      payments: Array<{ method: string; changePaise: number | null }>;
    };
    expect(paidOrder.status).toBe('PAID');
    expect(paidOrder.closedAt).not.toBeNull();
    expect(paidOrder.payments.find((p) => p.method === 'CASH')?.changePaise).toBe(3000);

    // Partial credit note (1 qty) requires REFUND approval
    const refundApprovalRes = await request(app.getHttpServer())
      .post('/approvals')
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        outletId,
        action: 'REFUND',
        orderId: order.id,
        username: manager.username,
        pin: '3333',
      })
      .expect(201);
    const refundApprovalId = (refundApprovalRes.body as { approvalId: string }).approvalId;

    const partialCnRes = await request(app.getHttpServer())
      .post(`/invoices/${invoice.id}/credit-notes`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .send({
        lines: [{ orderItemId: order.items[0].id, qty: 1 }],
        reason: 'One plate spilled',
        refundMethod: 'CASH',
        approvalId: refundApprovalId,
      })
      .expect(201);
    expect((partialCnRes.body as { number: string; totals: { grandTotalPaise: number } }).number).toContain('IND-CN/');
    expect((partialCnRes.body as { totals: { grandTotalPaise: number } }).totals.grandTotalPaise).toBe(21000);

    // Cancel invoice requires CANCEL_BILL approval -> creates full credit note & marks payments REFUNDED
    const cancelApprovalRes = await request(app.getHttpServer())
      .post('/approvals')
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        outletId,
        action: 'CANCEL_BILL',
        orderId: order.id,
        username: manager.username,
        pin: '3333',
      })
      .expect(201);
    const cancelApprovalId = (cancelApprovalRes.body as { approvalId: string }).approvalId;

    const cancelInvRes = await request(app.getHttpServer())
      .post(`/invoices/${invoice.id}/cancel`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .send({ reason: 'Full bill reversal', approvalId: cancelApprovalId })
      .expect(200);
    expect((cancelInvRes.body as { invoice: { status: string } }).invoice.status).toBe('CANCELLED');
    expect((cancelInvRes.body as { creditNote: { number: string } }).creditNote.number).toContain('IND-CN/');

    // List & detail invoices
    const listRes = await request(app.getHttpServer())
      .get(`/invoices?outletId=${outletId}&status=CANCELLED`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .expect(200);
    expect((listRes.body as { total: number }).total).toBe(1);

    const detailRes = await request(app.getHttpServer())
      .get(`/invoices/${invoice.id}`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .expect(200);
    expect((detailRes.body as { creditNotes: unknown[] }).creditNotes.length).toBe(2);
    expect(
      (detailRes.body as { order: { payments: Array<{ status: string }> } }).order.payments.every(
        (p) => p.status === 'REFUNDED',
      ),
    ).toBe(true);

    // One-step settle on a new order
    const order2Res = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${waiter.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId,
        orderType: 'TAKEAWAY',
        channelCode: 'DINE_IN',
        items: [{ clientId: randomUUID(), variantId: variant.id, qty: 1 }],
      })
      .expect(201);
    const order2Id = (order2Res.body as { id: string }).id;

    const settleRes = await request(app.getHttpServer())
      .post(`/orders/${order2Id}/settle`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        version: 1,
        payments: [{ clientId: randomUUID(), method: 'UPI', amountPaise: 21000 }],
      })
      .expect(200);
    expect((settleRes.body as { status: string; invoice: { id: string } | null }).status).toBe('PAID');
    expect((settleRes.body as { invoice: { id: string } | null }).invoice).not.toBeNull();

    // Tenant B isolation
    const ownerB = await signupOwner('Other Bistro', 'Owner B');
    await request(app.getHttpServer())
      .get(`/invoices/${invoice.id}`)
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .expect(404);
  });
});
