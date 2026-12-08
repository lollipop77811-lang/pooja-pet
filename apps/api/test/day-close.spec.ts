import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import * as argon2 from 'argon2';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { GLOBAL_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import type {
  CurrentDaySessionResponse,
  DayCloseSummarySnapshot,
} from '../src/day-close/day-close.service.js';
import { computeBusinessDate } from '../src/orders/orders.service.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
import { RedisService } from '../src/redis/redis.service.js';

describe('Day Open & Close Integration Tests', () => {
  let app: INestApplication<App>;
  let ownerPrisma: PrismaMigrateService;
  let redis: RedisService;
  let jwtService: JwtService;
  let trialPlanId: string;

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
  ): Promise<{
    accessToken: string;
    user: { id: string; tenantId: string };
  }> {
    const tenant = await ownerPrisma.tenant.create({
      data: { name: businessName, planId: trialPlanId },
    });
    createdTenantIds.push(tenant.id);

    for (const roleName of ['Owner', 'Manager', 'Cashier']) {
      const role = await ownerPrisma.role.create({
        data: { tenantId: tenant.id, name: roleName, isSystem: true },
      });
      const permCodes = SYSTEM_ROLE_PERMISSIONS[roleName] ?? [];
      for (const code of permCodes) {
        const perm = await ownerPrisma.permission.findUniqueOrThrow({ where: { code } });
        await ownerPrisma.rolePermission.create({
          data: { roleId: role.id, permissionId: perm.id },
        });
      }
    }

    const ownerRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: tenant.id, name: 'Owner' },
    });
    const userId = randomUUID();
    await ownerPrisma.appUser.create({
      data: {
        id: userId,
        tenantId: tenant.id,
        name: ownerName,
        username: `owner_${userId.slice(0, 8)}`,
        phone: nextPhone(),
        roleId: ownerRole.id,
        status: 'ACTIVE',
      },
    });

    const accessToken = jwtService.sign({
      userId,
      tenantId: tenant.id,
      role: 'Owner',
      permissions: SYSTEM_ROLE_PERMISSIONS.Owner ?? [],
    });

    return { accessToken, user: { id: userId, tenantId: tenant.id } };
  }

  async function createOutlet(accessToken: string, name: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ name, businessType: 'CLOUD_KITCHEN' })
      .expect(201);
    return (res.body as { id: string }).id;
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

  async function seedMenu(tenantId: string, pricePaise = 20000) {
    const existingChannel = await ownerPrisma.salesChannel.findFirst({
      where: { tenantId, code: 'TAKEAWAY' },
    });
    const channel =
      existingChannel ??
      (await ownerPrisma.salesChannel.create({
        data: { tenantId, code: 'TAKEAWAY', name: 'Takeaway' },
      }));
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
        name: 'Paneer Tikka',
        foodType: 'VEG',
        taxRuleId: taxRule.id,
        sortOrder: 1,
      },
    });
    const variant = await ownerPrisma.variant.create({
      data: { tenantId, itemId: item.id, name: 'Full', pricePaise, sortOrder: 1 },
    });
    return { variant, channelId: channel.id };
  }

  async function createOrder(params: {
    accessToken: string;
    outletId: string;
    variantId: string;
    quantity?: number;
  }): Promise<{
    id: string;
    version: number;
    grandTotalPaise: number;
    businessDate: string;
    items: Array<{ id: string }>;
  }> {
    const res = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${params.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId: params.outletId,
        orderType: 'TAKEAWAY',
        channelCode: 'TAKEAWAY',
        items: [{ clientId: randomUUID(), variantId: params.variantId, qty: params.quantity ?? 1 }],
      })
      .expect(201);

    const body = res.body as {
      id: string;
      version: number;
      totals: { grandTotalPaise: number };
      businessDate: string;
      items: Array<{ id: string }>;
    };
    return {
      id: body.id,
      version: body.version,
      grandTotalPaise: body.totals.grandTotalPaise,
      businessDate: body.businessDate,
      items: body.items,
    };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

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

    const trialPlan = await ownerPrisma.plan.upsert({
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
    trialPlanId = trialPlan.id;

    for (const perm of GLOBAL_PERMISSIONS) {
      await ownerPrisma.permission.upsert({
        where: { code: perm.code },
        update: { description: perm.description },
        create: perm,
      });
    }
  });

  afterAll(async () => {
    for (const phone of usedPhones) {
      await redis.del(`auth:signup:${phone}`);
      await redis.del(`otp:${phone}`);
      await redis.del(`otp_rate:${phone}`);
    }
    for (const tenantId of createdTenantIds) {
      await ownerPrisma.cashMovement.deleteMany({ where: { tenantId } });
      await ownerPrisma.daySession.deleteMany({ where: { tenantId } });
      await ownerPrisma.creditNote.deleteMany({ where: { tenantId } });
      await ownerPrisma.invoice.deleteMany({ where: { tenantId } });
      await ownerPrisma.invoiceSequence.deleteMany({ where: { tenantId } });
      await ownerPrisma.orderSequence.deleteMany({ where: { tenantId } });
      await ownerPrisma.payment.deleteMany({ where: { tenantId } });
      await ownerPrisma.orderItem.deleteMany({ where: { tenantId } });
      await ownerPrisma.approval.deleteMany({ where: { tenantId } });
      await ownerPrisma.posOrder.deleteMany({ where: { tenantId } });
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

  it('enforces requireDayOpen, prevents duplicate open, and computes expected cash with sales, refunds, pay-ins, and pay-outs', async () => {
    const owner = await signupOwner('DayClose Bistro', 'Owner One');
    const outletId = await createOutlet(owner.accessToken, 'Indiranagar');
    const cashier = await createStaffWithPin({
      tenantId: owner.user.tenantId,
      roleName: 'Cashier',
      outletId,
      pin: '1122',
    });
    const manager = await createStaffWithPin({
      tenantId: owner.user.tenantId,
      roleName: 'Manager',
      outletId,
      pin: '4455',
    });

    // Enable requireDayOpen and set thresholds
    await ownerPrisma.outlet.update({
      where: { id: outletId },
      data: {
        settings: {
          requireDayOpen: true,
          payOutApprovalThresholdPaise: 50_000,
          cashDifferenceThresholdPaise: 1_000,
        },
      },
    });

    const { variant } = await seedMenu(owner.user.tenantId, 20_000); // 200 Rs + 5% = 210 Rs (21000 paise)

    // Before day open, creating an order is refused
    await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId,
        orderType: 'TAKEAWAY',
        channelCode: 'TAKEAWAY',
        items: [{ clientId: randomUUID(), variantId: variant.id, qty: 1 }],
      })
      .expect(400);

    // Current day status before opening
    const preCurrent = await request(app.getHttpServer())
      .get(`/day-sessions/current?outletId=${outletId}`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .expect(200);
    expect((preCurrent.body as CurrentDaySessionResponse).status).toBe('NOT_OPENED');

    // Open day with Rs 500.00 (50_000 paise)
    const openRes = await request(app.getHttpServer())
      .post('/day-sessions/open')
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ outletId, openingCashPaise: 50_000 })
      .expect(201);
    const sessionId = (openRes.body as { id: string }).id;
    expect(sessionId).toBeDefined();

    // Duplicate open for same business date fails with 409
    await request(app.getHttpServer())
      .post('/day-sessions/open')
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ outletId, openingCashPaise: 50_000 })
      .expect(409);

    // Order 1 (qty 2 = 42_000 paise): paid in CASH
    const order1 = await createOrder({
      accessToken: cashier.accessToken,
      outletId,
      variantId: variant.id,
      quantity: 2,
    });
    const settle1 = await request(app.getHttpServer())
      .post(`/orders/${order1.id}/settle`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        version: order1.version,
        payments: [
          {
            clientId: randomUUID(),
            method: 'CASH',
            amountPaise: order1.grandTotalPaise,
            tenderedPaise: order1.grandTotalPaise,
          },
        ],
      })
      .expect(200);
    const invoice1Id = (settle1.body as { invoice: { id: string } }).invoice.id;

    // Order 2 (qty 1 = 21_000 paise): split CASH (10_000) + UPI (11_000)
    const order2 = await createOrder({
      accessToken: cashier.accessToken,
      outletId,
      variantId: variant.id,
    });
    await request(app.getHttpServer())
      .post(`/orders/${order2.id}/settle`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        version: order2.version,
        payments: [
          {
            clientId: randomUUID(),
            method: 'CASH',
            amountPaise: 10_000,
            tenderedPaise: 10_000,
          },
          {
            clientId: randomUUID(),
            method: 'UPI',
            amountPaise: order2.grandTotalPaise - 10_000,
          },
        ],
      })
      .expect(200);

    // Issue partial CASH refund via credit note on Order 1 (1 qty = 21_000 paise)
    const refundApprovalRes = await request(app.getHttpServer())
      .post('/approvals')
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        outletId,
        orderId: order1.id,
        action: 'REFUND',
        username: manager.username,
        pin: '4455',
      })
      .expect(201);
    const refundApprovalId = (refundApprovalRes.body as { approvalId: string }).approvalId;

    await request(app.getHttpServer())
      .post(`/invoices/${invoice1Id}/credit-notes`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .send({
        lines: [{ orderItemId: order1.items[0].id, qty: 1 }],
        refundMethod: 'CASH',
        reason: 'One plate returned',
        approvalId: refundApprovalId,
      })
      .expect(201);

    // PAY_IN of 15_000 paise (idempotent by clientId)
    const payInClientId = randomUUID();
    await request(app.getHttpServer())
      .post(`/day-sessions/${sessionId}/cash-movements`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        clientId: payInClientId,
        type: 'PAY_IN',
        amountPaise: 15_000,
        reason: 'Extra change from bank',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/day-sessions/${sessionId}/cash-movements`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        clientId: payInClientId,
        type: 'PAY_IN',
        amountPaise: 15_000,
        reason: 'Extra change from bank',
      })
      .expect(201);

    // PAY_OUT above 50_000 threshold without approval fails with 403
    await request(app.getHttpServer())
      .post(`/day-sessions/${sessionId}/cash-movements`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        clientId: randomUUID(),
        type: 'PAY_OUT',
        amountPaise: 60_000,
        reason: 'Dairy supplier cash payment',
      })
      .expect(403);

    // Request Manager approval for PAY_OUT
    const approvalRes = await request(app.getHttpServer())
      .post('/approvals')
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        outletId,
        action: 'PAY_OUT',
        username: manager.username,
        pin: '4455',
      })
      .expect(201);
    const approvalId = (approvalRes.body as { approvalId: string }).approvalId;

    // PAY_OUT with approval succeeds
    await request(app.getHttpServer())
      .post(`/day-sessions/${sessionId}/cash-movements`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({
        clientId: randomUUID(),
        type: 'PAY_OUT',
        amountPaise: 60_000,
        reason: 'Dairy supplier cash payment',
        approvalId,
      })
      .expect(201);

    // Expected cash = 50_000 + (42_000 + 10_000) - 21_000 + 15_000 - 60_000 = 36_000
    const currentRes = await request(app.getHttpServer())
      .get(`/day-sessions/current?outletId=${outletId}`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .expect(200);
    const current = currentRes.body as CurrentDaySessionResponse;
    expect(current.status).toBe('OPEN');
    expect(current.openingCashPaise).toBe(50_000);
    expect(current.cashSalesPaise).toBe(52_000);
    expect(current.cashRefundsPaise).toBe(21_000);
    expect(current.payInsPaise).toBe(15_000);
    expect(current.payOutsPaise).toBe(60_000);
    expect(current.expectedCashPaise).toBe(36_000);

    // Cashier cannot close day (Manager or Owner only)
    await request(app.getHttpServer())
      .post(`/day-sessions/${sessionId}/close`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .send({ countedCashPaise: 36_000 })
      .expect(403);

    // Difference over threshold (1_000 paise) requires differenceReason
    await request(app.getHttpServer())
      .post(`/day-sessions/${sessionId}/close`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .send({ countedCashPaise: 34_000 })
      .expect(400);

    // Close with differenceReason succeeds
    const closeRes = await request(app.getHttpServer())
      .post(`/day-sessions/${sessionId}/close`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .send({
        countedCashPaise: 34_000,
        denominations: { '500': 68 },
        differenceReason: 'Short by Rs 20',
      })
      .expect(200);

    const closed = closeRes.body as {
      status: string;
      expectedCashPaise: number;
      differencePaise: number;
      summary: DayCloseSummarySnapshot;
    };
    expect(closed.status).toBe('CLOSED');
    expect(closed.expectedCashPaise).toBe(36_000);
    expect(closed.differencePaise).toBe(-2_000);
    expect(closed.summary.billsCount).toBe(2);
    expect(closed.summary.paymentMethodTotals.CASH).toBe(52_000);
    expect(closed.summary.paymentMethodTotals.UPI).toBe(order2.grandTotalPaise - 10_000);
    expect(closed.summary.creditNotesCount).toBe(1);
    expect(closed.summary.creditNotesPaise).toBe(21_000);
    expect(closed.summary.firstInvoiceNumber).toBeTruthy();
    expect(closed.summary.lastInvoiceNumber).toBeTruthy();

    // History lists the closed session
    const businessDate = computeBusinessDate(new Date(), 4);
    const historyRes = await request(app.getHttpServer())
      .get(`/day-sessions?outletId=${outletId}&from=${businessDate}&to=${businessDate}`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .expect(200);
    const history = historyRes.body as Array<{ id: string; status: string }>;
    expect(history).toHaveLength(1);
    expect(history[0].id).toBe(sessionId);
    expect(history[0].status).toBe('CLOSED');
  });

  it('blocks close when unpaid orders exist, supports carryForward, enforces Rule 46 after close, and restricts reopen to Owner', async () => {
    const owner = await signupOwner('CarryForward Cafe', 'Owner Two');
    const outletId = await createOutlet(owner.accessToken, 'Koramangala');
    const manager = await createStaffWithPin({
      tenantId: owner.user.tenantId,
      roleName: 'Manager',
      outletId,
      pin: '2233',
    });
    const { variant, channelId } = await seedMenu(owner.user.tenantId, 10_000);

    const openRes = await request(app.getHttpServer())
      .post('/day-sessions/open')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ outletId, openingCashPaise: 10_000 })
      .expect(201);
    const sessionId = (openRes.body as { id: string }).id;

    // Order A: settled completely (we will try to cancel its invoice after close)
    const settledOrder = await createOrder({
      accessToken: owner.accessToken,
      outletId,
      variantId: variant.id,
    });
    const settleRes = await request(app.getHttpServer())
      .post(`/orders/${settledOrder.id}/settle`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        version: settledOrder.version,
        payments: [
          {
            clientId: randomUUID(),
            method: 'CASH',
            amountPaise: settledOrder.grandTotalPaise,
            tenderedPaise: settledOrder.grandTotalPaise,
          },
        ],
      })
      .expect(200);
    const settledInvoiceId = (settleRes.body as { invoice: { id: string } }).invoice.id;

    // Order B: BILLED but unpaid
    const unpaidOrder = await createOrder({
      accessToken: owner.accessToken,
      outletId,
      variantId: variant.id,
    });
    await request(app.getHttpServer())
      .post(`/orders/${unpaidOrder.id}/bill`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ version: unpaidOrder.version })
      .expect(200);

    // Close without carryForward is blocked with 409
    await request(app.getHttpServer())
      .post(`/day-sessions/${sessionId}/close`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .send({ countedCashPaise: 10_000 + settledOrder.grandTotalPaise })
      .expect(409);

    // Close with carryForward: true succeeds and moves unpaidOrder to next business date
    await request(app.getHttpServer())
      .post(`/day-sessions/${sessionId}/close`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .send({
        countedCashPaise: 10_000 + settledOrder.grandTotalPaise,
        carryForward: true,
      })
      .expect(200);

    const updatedUnpaid = await ownerPrisma.posOrder.findUniqueOrThrow({
      where: { id: unpaidOrder.id },
    });
    expect(updatedUnpaid.businessDate > unpaidOrder.businessDate).toBe(true);

    const carryAudit = await ownerPrisma.auditLog.findFirst({
      where: {
        tenantId: owner.user.tenantId,
        action: 'DAY_CLOSE_CARRY_FORWARD',
        entityId: sessionId,
      },
    });
    expect(carryAudit).not.toBeNull();

    // Rule 46: cash movement rejected on closed day
    await request(app.getHttpServer())
      .post(`/day-sessions/${sessionId}/cash-movements`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        clientId: randomUUID(),
        type: 'PAY_IN',
        amountPaise: 1_000,
        reason: 'Late entry',
      })
      .expect(409);

    // Rule 46: refund / invoice cancellation rejected for closed business date
    const cancelApprovalRes = await request(app.getHttpServer())
      .post('/approvals')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        outletId,
        orderId: settledOrder.id,
        action: 'CANCEL_BILL',
        username: manager.username,
        pin: '2233',
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/invoices/${settledInvoiceId}/cancel`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        reason: 'Late cancel attempt',
        approvalId: (cancelApprovalRes.body as { approvalId: string }).approvalId,
      })
      .expect(409);

    // Rule 46: payment on an order belonging to the closed business date is rejected
    const closedDateOrder = await ownerPrisma.posOrder.create({
      data: {
        tenantId: owner.user.tenantId,
        outletId,
        orderNumber: 9999,
        orderType: 'TAKEAWAY',
        channelId,
        status: 'BILLED',
        businessDate: settledOrder.businessDate,
        totals: {
          subtotalPaise: 10_000,
          taxPaise: 500,
          grandTotalPaise: 10_500,
        },
        createdBy: owner.user.id,
        clientId: randomUUID(),
      },
    });
    await request(app.getHttpServer())
      .post(`/orders/${closedDateOrder.id}/payments`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        clientId: randomUUID(),
        method: 'CASH',
        amountPaise: 10_500,
        tenderedPaise: 10_500,
      })
      .expect(409);

    // Reopen: Manager gets 403
    await request(app.getHttpServer())
      .post(`/day-sessions/${sessionId}/reopen`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .send({ reason: 'Forgot cash drop' })
      .expect(403);

    // Reopen: Owner succeeds and audit-logs DAY_SESSION_REOPENED
    const reopenRes = await request(app.getHttpServer())
      .post(`/day-sessions/${sessionId}/reopen`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ reason: 'Recounted safe cash' })
      .expect(200);
    expect((reopenRes.body as { status: string }).status).toBe('OPEN');

    const reopenAudit = await ownerPrisma.auditLog.findFirst({
      where: {
        tenantId: owner.user.tenantId,
        action: 'DAY_SESSION_REOPENED',
        entityId: sessionId,
      },
    });
    expect(reopenAudit).not.toBeNull();
  });

  it('enforces cross-tenant isolation on day-sessions endpoints', async () => {
    const tenantA = await signupOwner('Tenant A Place', 'Owner A');
    const tenantB = await signupOwner('Tenant B Place', 'Owner B');
    const outletA = await createOutlet(tenantA.accessToken, 'Outlet A');

    const openA = await request(app.getHttpServer())
      .post('/day-sessions/open')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({ outletId: outletA, openingCashPaise: 20_000 })
      .expect(201);
    const sessionAId = (openA.body as { id: string }).id;

    // Tenant B cannot view, add cash movement, close, or reopen Tenant A's session
    await request(app.getHttpServer())
      .get(`/day-sessions/current?outletId=${outletA}`)
      .set('Authorization', `Bearer ${tenantB.accessToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .post(`/day-sessions/${sessionAId}/cash-movements`)
      .set('Authorization', `Bearer ${tenantB.accessToken}`)
      .send({
        clientId: randomUUID(),
        type: 'PAY_IN',
        amountPaise: 1_000,
        reason: 'Cross tenant',
      })
      .expect(404);

    await request(app.getHttpServer())
      .post(`/day-sessions/${sessionAId}/close`)
      .set('Authorization', `Bearer ${tenantB.accessToken}`)
      .send({ countedCashPaise: 20_000 })
      .expect(404);

    await request(app.getHttpServer())
      .post(`/day-sessions/${sessionAId}/reopen`)
      .set('Authorization', `Bearer ${tenantB.accessToken}`)
      .send({ reason: 'Cross tenant' })
      .expect(404);
  });
});
