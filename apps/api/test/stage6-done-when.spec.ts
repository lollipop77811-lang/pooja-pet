import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { SuperAdminRole } from '@prisma/client';
import { createHmac, randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  getSuperAdminJwtSecret,
  SUPER_ADMIN_JWT_AUDIENCE,
} from '../src/admin/admin.types.js';
import { AppModule } from '../src/app.module.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import { EntitlementService } from '../src/entitlement/entitlement.service.js';
import {
  EMAIL_SENDER,
  type EmailMessage,
  type EmailSender,
} from '../src/messaging/email-sender.interface.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
import { SubscriptionsService } from '../src/subscriptions/subscriptions.service.js';

interface StepResultRow {
  step: string;
  check: string;
  status: 'PASS' | 'FAIL';
  details: string;
}

describe('Stage 6 Done-When End-to-End Verification', () => {
  let app: INestApplication<App>;
  let ownerPrisma: PrismaMigrateService;
  let jwtService: JwtService;
  let entitlementService: EntitlementService;
  let subscriptionsService: SubscriptionsService;

  const sentEmails: EmailMessage[] = [];
  const capturedOtps = new Map<string, string>();
  const createdTenantIds: string[] = [];
  let adminId = '';
  let adminToken = '';

  const webhookSecret = 'rzp_stage6_done_when_secret';
  const prevKeyId = process.env.RAZORPAY_KEY_ID;
  const prevKeySecret = process.env.RAZORPAY_KEY_SECRET;
  const prevWebhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  const prevDisableWorker = process.env.DISABLE_SUBSCRIPTION_WORKER;
  const prevDisableTrialJob = process.env.DISABLE_TRIAL_EXPIRY_JOB;

  function nextPhone(): string {
    return `+919${randomInt(100_000_000, 999_999_999)}`;
  }

  function signWebhook(body: string): string {
    return createHmac('sha256', webhookSecret).update(body, 'utf8').digest('hex');
  }

  beforeAll(async () => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_mock';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_test_mock_secret';
    process.env.RAZORPAY_WEBHOOK_SECRET = webhookSecret;
    process.env.DISABLE_SUBSCRIPTION_WORKER = 'true';
    process.env.DISABLE_TRIAL_EXPIRY_JOB = 'true';

    const fakeEmailSender: EmailSender = {
      sendEmail: async (message: EmailMessage) => {
        sentEmails.push(message);
      },
    };
    const fakeOtpSender: OtpSender = {
      sendOtp: async (phone: string, otp: string) => {
        capturedOtps.set(phone, otp);
      },
    };

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(EMAIL_SENDER)
      .useValue(fakeEmailSender)
      .overrideProvider(OTP_SENDER)
      .useValue(fakeOtpSender)
      .compile();

    app = moduleRef.createNestApplication({ rawBody: true });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();

    ownerPrisma = app.get(PrismaMigrateService);
    jwtService = app.get(JwtService);
    entitlementService = app.get(EntitlementService);
    subscriptionsService = app.get(SubscriptionsService);

    const admin = await ownerPrisma.superAdmin.create({
      data: {
        id: randomUUID(),
        email: `stage6-admin-${Date.now()}@test.local`,
        passwordHash: 'unused',
        role: SuperAdminRole.ADMIN,
      },
    });
    adminId = admin.id;
    adminToken = jwtService.sign(
      {
        adminId: admin.id,
        email: admin.email,
        role: SuperAdminRole.ADMIN,
        tokenType: 'super_admin',
      },
      {
        secret: getSuperAdminJwtSecret(),
        audience: SUPER_ADMIN_JWT_AUDIENCE,
        expiresIn: '1h',
      },
    );
  }, 30000);

  afterAll(async () => {
    process.env.RAZORPAY_KEY_ID = prevKeyId;
    process.env.RAZORPAY_KEY_SECRET = prevKeySecret;
    process.env.RAZORPAY_WEBHOOK_SECRET = prevWebhookSecret;
    process.env.DISABLE_SUBSCRIPTION_WORKER = prevDisableWorker;
    process.env.DISABLE_TRIAL_EXPIRY_JOB = prevDisableTrialJob;

    if (createdTenantIds.length > 0) {
      await ownerPrisma.tenant.deleteMany({
        where: { id: { in: createdTenantIds } },
      });
    }
    if (adminId) {
      await ownerPrisma.adminAuditLog.deleteMany({ where: { adminId } });
      await ownerPrisma.superAdmin.deleteMany({ where: { id: adminId } });
    }
    await app.close();
  });

  it('proves the complete self-serve SaaS lifecycle without manual intervention', async () => {
    const results: StepResultRow[] = [];
    const phone = nextPhone();
    const ownerEmail = `stage6-owner-${Date.now()}@example.com`;

    // STEP 1: Website -> signup -> OTP -> wizard -> first bill
    await request(app.getHttpServer()).get('/plans/public').expect(200);

    await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        businessName: 'Stage 6 Bistro',
        ownerName: 'Vikram Rao',
        phone,
        email: ownerEmail,
        utmSource: 'website_pricing',
      })
      .expect(200);

    const otp = capturedOtps.get(phone);
    expect(otp).toMatch(/^\d{6}$/);

    const verifyRes = await request(app.getHttpServer())
      .post('/auth/signup/verify')
      .send({ phone, otp })
      .expect(201);

    const accessToken = verifyRes.body.accessToken as string;
    const tenantId = verifyRes.body.user.tenantId as string;
    createdTenantIds.push(tenantId);

    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'Koramangala Outlet',
        businessType: 'RESTAURANT',
        address: '80ft Road, Bengaluru',
      })
      .expect(201);
    const outletId = outletRes.body.id as string;

    await request(app.getHttpServer())
      .patch('/onboarding')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ outletId, currentStep: 3, completedSteps: [1, 2] })
      .expect(200);

    await request(app.getHttpServer())
      .post('/onboarding/sample-menu')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        businessType: 'RESTAURANT',
        items: [{ category: 'Starters', name: 'Paneer Tikka', pricePaise: 25000 }],
      })
      .expect(201);

    await request(app.getHttpServer())
      .patch('/onboarding')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ currentStep: 6, completedSteps: [1, 2, 3, 4, 5, 6] })
      .expect(200);

    const menuRes = await request(app.getHttpServer())
      .get(`/menu/pos?outletId=${outletId}&channel=DINE_IN`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    const firstItem = menuRes.body.items[0] as {
      id: string;
      variants: Array<{ id: string }>;
    };

    const orderRes = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId,
        orderType: 'TAKEAWAY',
        channelCode: 'TAKEAWAY',
        items: [
          {
            clientId: randomUUID(),
            variantId: firstItem.variants[0]!.id,
            qty: 1,
          },
        ],
      })
      .expect(201);
    const orderId = orderRes.body.id as string;

    await request(app.getHttpServer())
      .post(`/orders/${orderId}/settle`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        version: orderRes.body.version,
        payments: [
          {
            clientId: randomUUID(),
            method: 'UPI',
            amountPaise: orderRes.body.totals.grandTotalPaise,
          },
        ],
      })
      .expect(200);

    results.push({
      step: '1',
      check: 'Website -> Signup -> OTP -> Wizard -> First Bill',
      status: 'PASS',
      details: `Tenant ${tenantId.slice(0, 8)}, Outlet ${outletId.slice(0, 8)}, Bill settled`,
    });

    // STEP 2: Move clock to <= 3 days before trial end
    const twoDaysOut = new Date(Date.now() + 2 * 86_400_000);
    await ownerPrisma.tenant.update({
      where: { id: tenantId },
      data: { trialEndsAt: twoDaysOut },
    });
    await entitlementService.clearCache(tenantId);

    const meTrialRes = await request(app.getHttpServer())
      .get('/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(meTrialRes.body.subscription.status).toBe('TRIAL');

    const jobResult = await entitlementService.processTrialAndGraceExpiries();
    expect(jobResult.trialEndingNotified).toBeGreaterThanOrEqual(1);
    expect(
      sentEmails.some(
        (m) => m.to === ownerEmail && m.subject.toLowerCase().includes('trial ends'),
      ),
    ).toBe(true);

    results.push({
      step: '2',
      check: '3 days before trial end -> banner state & trial-ending email',
      status: 'PASS',
      details: `Banner state TRIAL, email queued to ${ownerEmail}`,
    });

    // STEP 3: Subscribe to Starter with 1 outlet (checkout + charged webhook)
    const starterPlan = await ownerPrisma.plan.findUniqueOrThrow({
      where: { code: 'starter' },
    });
    const starterRzpPlanId = starterPlan.razorpayPlanId || `plan_mock_starter_${Date.now()}`;
    await ownerPrisma.plan.update({
      where: { id: starterPlan.id },
      data: {
        razorpayPlanId: starterRzpPlanId,
        maxOutlets: 5,
        pricePerOutletPaise: starterPlan.pricePerOutletPaise || 99900,
      },
    });

    const checkoutRes = await request(app.getHttpServer())
      .post('/subscription/checkout')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ planId: starterPlan.id, outlets: 1 })
      .expect(201);
    const subId = checkoutRes.body.subscriptionId as string;

    const chargedBody = JSON.stringify({
      event: 'subscription.charged',
      payload: {
        subscription: {
          entity: {
            id: subId,
            plan_id: starterRzpPlanId,
            status: 'active',
            quantity: 1,
            current_end: Math.floor(Date.now() / 1000) + 30 * 86_400,
          },
        },
        payment: {
          entity: { id: `pay_s6_1_${Date.now()}`, subscription_id: subId },
        },
      },
    });
    const chargedEventId = `evt_s6_charged_1_${Date.now()}`;
    await request(app.getHttpServer())
      .post('/webhooks/razorpay')
      .set('x-razorpay-signature', signWebhook(chargedBody))
      .set('x-razorpay-event-id', chargedEventId)
      .set('Content-Type', 'application/json')
      .send(chargedBody)
      .expect(200);
    const chargedRow = await ownerPrisma.razorpayEvent.findUniqueOrThrow({
      where: { eventId: chargedEventId },
    });
    await subscriptionsService.processWebhookEvent(chargedRow.id);
    const chargedRowAfter = await ownerPrisma.razorpayEvent.findUniqueOrThrow({
      where: { id: chargedRow.id },
    });
    expect(chargedRowAfter.error).toBeNull();

    const subStatusRes = await request(app.getHttpServer())
      .get('/subscription')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(subStatusRes.body.status).toBe('ACTIVE');
    expect(subStatusRes.body.invoices.length).toBeGreaterThanOrEqual(1);
    const firstInv = subStatusRes.body.invoices[0] as {
      number: string;
      amountPaise: number;
      cgstPaise: number;
      sgstPaise: number;
      igstPaise: number;
      totalPaise: number;
    };
    expect(firstInv.cgstPaise + firstInv.sgstPaise + firstInv.igstPaise).toBeGreaterThan(0);
    expect(firstInv.totalPaise).toBe(
      firstInv.amountPaise + firstInv.cgstPaise + firstInv.sgstPaise + firstInv.igstPaise,
    );

    results.push({
      step: '3',
      check: 'Starter 1 outlet checkout + charged webhook -> ACTIVE + GST invoice',
      status: 'PASS',
      details: `Invoice ${firstInv.number}, total ${firstInv.totalPaise}p (incl. GST)`,
    });

    // STEP 4: Try 2nd outlet -> PLAN_LIMIT; buy 1 more outlet -> allowed
    const limitRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'Indiranagar Outlet',
        businessType: 'RESTAURANT',
        address: '100ft Road',
      })
      .expect(403);
    expect(limitRes.body.code).toBe('PLAN_LIMIT');

    await request(app.getHttpServer())
      .post('/subscription/change')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ outlets: 2 })
      .expect(201);

    const secondOutletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'Indiranagar Outlet',
        businessType: 'RESTAURANT',
        address: '100ft Road',
      })
      .expect(201);

    results.push({
      step: '4',
      check: '2nd outlet PLAN_LIMIT -> buy 1 more outlet -> 2nd outlet created',
      status: 'PASS',
      details: `Blocked with PLAN_LIMIT, upgraded to 2 outlets, created ${secondOutletRes.body.code}`,
    });

    // STEP 5: Failed renewal -> PAST_DUE -> 7 days -> SUSPENDED -> pay -> ACTIVE
    const failBody = JSON.stringify({
      event: 'payment.failed',
      payload: {
        subscription: {
          entity: {
            id: subId,
            plan_id: starterRzpPlanId,
            status: 'pending',
            quantity: 2,
          },
        },
        payment: {
          entity: { id: `pay_s6_fail_${Date.now()}`, subscription_id: subId },
        },
      },
    });
    const failEventId = `evt_s6_fail_${Date.now()}`;
    await request(app.getHttpServer())
      .post('/webhooks/razorpay')
      .set('x-razorpay-signature', signWebhook(failBody))
      .set('x-razorpay-event-id', failEventId)
      .set('Content-Type', 'application/json')
      .send(failBody)
      .expect(200);
    const failRow = await ownerPrisma.razorpayEvent.findUniqueOrThrow({
      where: { eventId: failEventId },
    });
    await subscriptionsService.processWebhookEvent(failRow.id);
    const failRowAfter = await ownerPrisma.razorpayEvent.findUniqueOrThrow({
      where: { id: failRow.id },
    });
    expect(failRowAfter.error).toBeNull();

    const pastDueMe = await request(app.getHttpServer())
      .get('/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(pastDueMe.body.subscription.status).toBe('PAST_DUE');
    expect(
      sentEmails.some(
        (m) => m.to === ownerEmail && m.subject.toLowerCase().includes('payment failed'),
      ),
    ).toBe(true);

    // Move clock past 7-day grace
    await ownerPrisma.tenant.update({
      where: { id: tenantId },
      data: { graceEndsAt: new Date(Date.now() - 3_600_000) },
    });
    await entitlementService.processTrialAndGraceExpiries();

    const suspendedOrderRes = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId,
        orderType: 'TAKEAWAY',
        channelCode: 'TAKEAWAY',
        items: [
          {
            clientId: randomUUID(),
            variantId: firstItem.variants[0]!.id,
            qty: 1,
          },
        ],
      })
      .expect(403);
    expect(suspendedOrderRes.body.code).toBe('ACCOUNT_READ_ONLY');

    const todayStr = new Date().toISOString().slice(0, 10);
    await request(app.getHttpServer())
      .get(`/reports/daily-sales?outletIds=${outletId}&fromDate=${todayStr}&toDate=${todayStr}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get(
        `/reports/daily-sales/export?outletIds=${outletId}&fromDate=${todayStr}&toDate=${todayStr}&format=csv`,
      )
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    // Pay again -> ACTIVE
    const rechargeBody = JSON.stringify({
      event: 'subscription.charged',
      payload: {
        subscription: {
          entity: {
            id: subId,
            plan_id: starterRzpPlanId,
            status: 'active',
            quantity: 2,
            current_end: Math.floor(Date.now() / 1000) + 30 * 86_400,
          },
        },
        payment: {
          entity: { id: `pay_s6_recover_${Date.now()}`, subscription_id: subId },
        },
      },
    });
    const rechargeEventId = `evt_s6_recharge_${Date.now()}`;
    await request(app.getHttpServer())
      .post('/webhooks/razorpay')
      .set('x-razorpay-signature', signWebhook(rechargeBody))
      .set('x-razorpay-event-id', rechargeEventId)
      .set('Content-Type', 'application/json')
      .send(rechargeBody)
      .expect(200);
    const rechargeRow = await ownerPrisma.razorpayEvent.findUniqueOrThrow({
      where: { eventId: rechargeEventId },
    });
    await subscriptionsService.processWebhookEvent(rechargeRow.id);

    const recoveredMe = await request(app.getHttpServer())
      .get('/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(recoveredMe.body.subscription.status).toBe('ACTIVE');
    await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId,
        orderType: 'TAKEAWAY',
        channelCode: 'TAKEAWAY',
        items: [
          {
            clientId: randomUUID(),
            variantId: firstItem.variants[0]!.id,
            qty: 1,
          },
        ],
      })
      .expect(201);

    results.push({
      step: '5',
      check: 'Failed renewal -> PAST_DUE -> SUSPENDED (read-only) -> Pay -> ACTIVE',
      status: 'PASS',
      details: 'Order blocked (ACCOUNT_READ_ONLY), reports/CSV ok (200), recovered to ACTIVE',
    });

    // STEP 6: Super Admin visibility + Support login-as audit log
    const adminDetailRes = await request(app.getHttpServer())
      .get(`/admin/tenants/${tenantId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(adminDetailRes.body.platformInvoices.length).toBeGreaterThanOrEqual(2);
    const activationTypes = (
      adminDetailRes.body.activationEvents as Array<{ eventType: string }>
    ).map((e) => e.eventType);
    expect(activationTypes).toEqual(
      expect.arrayContaining(['SIGNUP', 'WIZARD_FINISHED', 'FIRST_BILL']),
    );

    const impRes = await request(app.getHttpServer())
      .post(`/admin/tenants/${tenantId}/impersonate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Stage 6 audit check', mode: 'READ_ONLY' })
      .expect(201);
    const impToken = impRes.body.accessToken as string;

    await request(app.getHttpServer())
      .get('/me')
      .set('Authorization', `Bearer ${impToken}`)
      .expect(200);

    const auditRes = await request(app.getHttpServer())
      .get('/audit-logs')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    const auditItems = auditRes.body.items as Array<{
      action: string;
      metadata: { message?: string };
    }>;
    const impAudit = auditItems.find(
      (a) => a.action === 'SUPPORT_VIEWED_ACCOUNT',
    );
    expect(impAudit).toBeDefined();
    expect(impAudit?.metadata?.message).toContain('Support viewed your account');

    results.push({
      step: '6',
      check: 'Super Admin detail + Support login-as in tenant audit log',
      status: 'PASS',
      details: `${adminDetailRes.body.platformInvoices.length} invoices, ${activationTypes.join('/')}, audit logged`,
    });

    console.table(results);
  }, 60_000);
});
