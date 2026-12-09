import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { TenantStatus } from '@prisma/client';
import { createHmac, randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SUPER_ADMIN_JWT_AUDIENCE, getSuperAdminJwtSecret } from '../src/admin/admin.types.js';
import { AppModule } from '../src/app.module.js';
import { SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
import {
  RazorpayClientService,
  type RazorpaySubscriptionEntity,
} from '../src/subscriptions/razorpay-client.service.js';
import { SubscriptionsService } from '../src/subscriptions/subscriptions.service.js';

const WEBHOOK_SECRET = 'rzp_test_webhook_secret_12345';

function signRazorpayWebhook(rawBody: string, secret = WEBHOOK_SECRET): string {
  return createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

describe('Razorpay Subscriptions Integration Tests', () => {
  let app: INestApplication<App>;
  let ownerPrisma: PrismaMigrateService;
  let jwtService: JwtService;
  let subscriptionsService: SubscriptionsService;

  let trialPlanId: string;
  let starterPlanId: string;
  let growthPlanId: string;
  let superAdminToken: string;

  const createdTenantIds: string[] = [];
  const createdAdminIds: string[] = [];
  const createdEventIds: string[] = [];

  // Recorded Razorpay subscription state keyed by subscription ID
  const mockRzpSubscriptions = new Map<string, RazorpaySubscriptionEntity>();
  let planCounter = 1;
  let custCounter = 1;
  let subCounter = 1;

  function nextPhone(): string {
    return `+919${randomInt(100_000_000, 999_999_999)}`;
  }

  async function createTenantWithOwner(name: string, planId: string) {
    const tenant = await ownerPrisma.tenant.create({
      data: {
        name,
        planId,
        status: TenantStatus.TRIALING,
        trialEndsAt: new Date(Date.now() + 14 * 24 * 60 * 60_000),
      },
    });
    createdTenantIds.push(tenant.id);

    const ownerRole = await ownerPrisma.role.create({
      data: { tenantId: tenant.id, name: 'Owner', isSystem: true },
    });
    for (const code of SYSTEM_ROLE_PERMISSIONS.Owner ?? []) {
      const perm = await ownerPrisma.permission.findUniqueOrThrow({ where: { code } });
      await ownerPrisma.rolePermission.create({
        data: { roleId: ownerRole.id, permissionId: perm.id },
      });
    }

    const ownerId = randomUUID();
    await ownerPrisma.appUser.create({
      data: {
        id: ownerId,
        tenantId: tenant.id,
        name: `${name} Owner`,
        username: `owner_${ownerId.slice(0, 8)}`,
        phone: nextPhone(),
        email: `owner_${ownerId.slice(0, 8)}@example.com`,
        roleId: ownerRole.id,
        status: 'ACTIVE',
      },
    });
    const ownerToken = jwtService.sign({
      userId: ownerId,
      tenantId: tenant.id,
      role: 'Owner',
      permissions: SYSTEM_ROLE_PERMISSIONS.Owner ?? [],
    });

    return { tenantId: tenant.id, ownerId, ownerToken };
  }

  beforeAll(async () => {
    process.env.DISABLE_SUBSCRIPTION_WORKER = 'true';
    process.env.DISABLE_TRIAL_EXPIRY_JOB = 'true';
    process.env.RAZORPAY_KEY_ID = 'rzp_test_key_123';
    process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;

    const realRzpUtils = new RazorpayClientService();
    const mockRazorpayClient: Partial<RazorpayClientService> = {
      getKeyId: () => 'rzp_test_key_123',
      getWebhookSecret: () => WEBHOOK_SECRET,
      verifyWebhookSignature: (raw, sig, sec) =>
        realRzpUtils.verifyWebhookSignature(raw, sig, sec),
      createPlan: async () => ({ id: `plan_test_${planCounter++}` }),
      createCustomer: async () => ({ id: `cust_test_${custCounter++}` }),
      createSubscription: async (params) => {
        const sub: RazorpaySubscriptionEntity = {
          id: `sub_test_${subCounter++}`,
          plan_id: params.planId,
          status: 'created',
          quantity: params.quantity,
          notes: params.notes,
        };
        mockRzpSubscriptions.set(sub.id, sub);
        return sub;
      },
      fetchSubscription: async (subId) => {
        const sub = mockRzpSubscriptions.get(subId);
        if (!sub) throw new Error(`Mock subscription ${subId} not found`);
        return sub;
      },
      updateSubscription: async (subId, params) => {
        const sub = mockRzpSubscriptions.get(subId);
        if (!sub) throw new Error(`Mock subscription ${subId} not found`);
        if (params.schedule_change_at === 'now') {
          if (params.plan_id) sub.plan_id = params.plan_id;
          if (params.quantity) sub.quantity = params.quantity;
        }
        return sub;
      },
      cancelSubscription: async (subId) => {
        const sub = mockRzpSubscriptions.get(subId);
        if (!sub) throw new Error(`Mock subscription ${subId} not found`);
        sub.status = 'cancelled';
        return sub;
      },
    };

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(RazorpayClientService)
      .useValue(mockRazorpayClient)
      .compile();

    app = moduleRef.createNestApplication({ rawBody: true });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    ownerPrisma = moduleRef.get(PrismaMigrateService);
    jwtService = moduleRef.get(JwtService);
    subscriptionsService = moduleRef.get(SubscriptionsService);

    const admin = await ownerPrisma.superAdmin.create({
      data: {
        email: `subadmin_${randomUUID().slice(0, 8)}@example.com`,
        passwordHash: 'not-used-in-jwt',
      },
    });
    createdAdminIds.push(admin.id);
    superAdminToken = await jwtService.signAsync(
      {
        sub: admin.id,
        adminId: admin.id,
        email: admin.email,
        tokenType: 'super_admin',
      },
      { secret: getSuperAdminJwtSecret(), audience: SUPER_ADMIN_JWT_AUDIENCE },
    );

    const trial = await ownerPrisma.plan.upsert({
      where: { code: 'sub_test_trial' },
      create: {
        code: 'sub_test_trial',
        name: 'Sub Trial',
        maxOutlets: 1,
        maxUsersPerOutlet: 10,
        maxUsers: 10,
        pricePerOutletPaise: 0,
        priceMonthlyPaise: 0,
      },
      update: {},
    });
    trialPlanId = trial.id;

    const starter = await ownerPrisma.plan.upsert({
      where: { code: 'sub_test_starter' },
      create: {
        code: 'sub_test_starter',
        name: 'Sub Starter',
        maxOutlets: 2,
        maxUsersPerOutlet: 10,
        maxUsers: 20,
        pricePerOutletPaise: 99_900,
        priceMonthlyPaise: 99_900,
      },
      update: { razorpayPlanId: null },
    });
    starterPlanId = starter.id;

    const growth = await ownerPrisma.plan.upsert({
      where: { code: 'sub_test_growth' },
      create: {
        code: 'sub_test_growth',
        name: 'Sub Growth',
        maxOutlets: 10,
        maxUsersPerOutlet: 25,
        maxUsers: 250,
        pricePerOutletPaise: 199_900,
        priceMonthlyPaise: 199_900,
      },
      update: { razorpayPlanId: null },
    });
    growthPlanId = growth.id;
  });

  beforeEach(() => {
    mockRzpSubscriptions.clear();
  });

  afterAll(async () => {
    if (createdEventIds.length > 0) {
      await ownerPrisma.razorpayEvent.deleteMany({
        where: { eventId: { in: createdEventIds } },
      });
    }
    for (const id of createdTenantIds) {
      await ownerPrisma.tenant.delete({ where: { id } }).catch(() => undefined);
    }
    for (const id of createdAdminIds) {
      await ownerPrisma.superAdmin.delete({ where: { id } }).catch(() => undefined);
    }
    await app.close();
  });

  it('syncs plans, creates checkout without activating on client success, and processes verified webhooks idempotently', async () => {
    // 1. Super Admin syncs Starter & Growth plans to Razorpay
    const syncStarter = await request(app.getHttpServer())
      .post(`/admin/plans/${starterPlanId}/sync-razorpay`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(201);
    const starterRzpPlanId = (syncStarter.body as { razorpayPlanId: string }).razorpayPlanId;
    expect(starterRzpPlanId).toMatch(/^plan_test_/);

    const syncGrowth = await request(app.getHttpServer())
      .post(`/admin/plans/${growthPlanId}/sync-razorpay`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .expect(201);
    const growthRzpPlanId = (syncGrowth.body as { razorpayPlanId: string }).razorpayPlanId;

    // 2. Owner initiates checkout for Growth x 2 outlets
    const tA = await createTenantWithOwner('Sub Tenant A', trialPlanId);
    const tB = await createTenantWithOwner('Sub Tenant B', trialPlanId);

    const checkoutRes = await request(app.getHttpServer())
      .post('/subscription/checkout')
      .set('Authorization', `Bearer ${tA.ownerToken}`)
      .send({ planId: growthPlanId, outlets: 2 })
      .expect(201);

    const subIdA = (checkoutRes.body as { subscriptionId: string }).subscriptionId;
    expect(subIdA).toMatch(/^sub_test_/);
    expect((checkoutRes.body as { keyId: string }).keyId).toBe('rzp_test_key_123');
    expect((checkoutRes.body as { supportsUpiAutoPay: boolean }).supportsUpiAutoPay).toBe(true);

    // Client-side checkout alone MUST NOT change subscription status or plan (Rule 53)
    const beforeWebhook = await ownerPrisma.tenant.findUniqueOrThrow({
      where: { id: tA.tenantId },
    });
    expect(beforeWebhook.status).toBe(TenantStatus.TRIALING);
    expect(beforeWebhook.planId).toBe(trialPlanId);
    expect(beforeWebhook.outletsPurchased).toBeNull();

    // 3. Invalid webhook signature is rejected (400)
    const badBody = JSON.stringify({ event: 'subscription.activated' });
    await request(app.getHttpServer())
      .post('/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', 'bad_signature')
      .send(badBody)
      .expect(400);

    // 4. Valid subscription.charged webhook activates Tenant A (and leaves Tenant B untouched)
    const periodEndSec = Math.floor(Date.now() / 1000) + 30 * 86_400;
    mockRzpSubscriptions.set(subIdA, {
      id: subIdA,
      plan_id: growthRzpPlanId,
      status: 'active',
      quantity: 2,
      current_end: periodEndSec,
    });

    const evt1Id = `evt_${randomUUID()}`;
    createdEventIds.push(evt1Id);
    const chargedPayload = JSON.stringify({
      event: 'subscription.charged',
      payload: {
        subscription: {
          entity: {
            id: subIdA,
            plan_id: growthRzpPlanId,
            status: 'active',
            quantity: 2,
            current_end: periodEndSec,
          },
        },
        payment: { entity: { id: 'pay_test_1', subscription_id: subIdA } },
      },
    });

    await request(app.getHttpServer())
      .post('/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', signRazorpayWebhook(chargedPayload))
      .set('x-razorpay-event-id', evt1Id)
      .send(chargedPayload)
      .expect(200);

    // Duplicate delivery of the same event id is ignored
    const dupRes = await request(app.getHttpServer())
      .post('/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', signRazorpayWebhook(chargedPayload))
      .set('x-razorpay-event-id', evt1Id)
      .send(chargedPayload)
      .expect(200);
    expect((dupRes.body as { duplicate?: boolean }).duplicate).toBe(true);

    const afterChargedA = await ownerPrisma.tenant.findUniqueOrThrow({
      where: { id: tA.tenantId },
    });
    expect(afterChargedA.status).toBe(TenantStatus.ACTIVE);
    expect(afterChargedA.planId).toBe(growthPlanId);
    expect(afterChargedA.outletsPurchased).toBe(2);
    expect(afterChargedA.currentPeriodEnd?.getTime()).toBe(periodEndSec * 1000);

    // Tenant B isolation: completely unaffected
    const afterChargedB = await ownerPrisma.tenant.findUniqueOrThrow({
      where: { id: tB.tenantId },
    });
    expect(afterChargedB.status).toBe(TenantStatus.TRIALING);
    expect(afterChargedB.planId).toBe(trialPlanId);

    // 5. Downgrade scheduled at period end & Upgrade immediate
    const downgradeRes = await request(app.getHttpServer())
      .post('/subscription/change')
      .set('Authorization', `Bearer ${tA.ownerToken}`)
      .send({ planId: starterPlanId, outlets: 1 })
      .expect(201);
    expect((downgradeRes.body as { mode: string }).mode).toBe('SCHEDULED_AT_PERIOD_END');

    const afterDowngradeReq = await ownerPrisma.tenant.findUniqueOrThrow({
      where: { id: tA.tenantId },
    });
    expect(afterDowngradeReq.planId).toBe(growthPlanId); // still on Growth until period end
    expect(afterDowngradeReq.pendingPlanId).toBe(starterPlanId);

    // 6. Payment failed -> PAST_DUE with 7-day grace
    mockRzpSubscriptions.set(subIdA, {
      id: subIdA,
      plan_id: growthRzpPlanId,
      status: 'pending',
      quantity: 2,
      current_end: periodEndSec,
    });
    const evtFailId = `evt_${randomUUID()}`;
    createdEventIds.push(evtFailId);
    const failPayload = JSON.stringify({
      event: 'payment.failed',
      payload: {
        payment: { entity: { id: 'pay_fail_1', subscription_id: subIdA } },
      },
    });
    await request(app.getHttpServer())
      .post('/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', signRazorpayWebhook(failPayload))
      .set('x-razorpay-event-id', evtFailId)
      .send(failPayload)
      .expect(200);

    const afterFail = await ownerPrisma.tenant.findUniqueOrThrow({
      where: { id: tA.tenantId },
    });
    expect(afterFail.status).toBe(TenantStatus.PAST_DUE);
    expect(afterFail.graceEndsAt).toBeTruthy();

    // 7. Halted after grace expired -> SUSPENDED
    await ownerPrisma.tenant.update({
      where: { id: tA.tenantId },
      data: { graceEndsAt: new Date(Date.now() - 60_000) },
    });
    mockRzpSubscriptions.set(subIdA, {
      id: subIdA,
      plan_id: growthRzpPlanId,
      status: 'halted',
      quantity: 2,
      current_end: periodEndSec,
    });
    const evtHaltId = `evt_${randomUUID()}`;
    createdEventIds.push(evtHaltId);
    const haltPayload = JSON.stringify({
      event: 'subscription.halted',
      payload: {
        subscription: { entity: { id: subIdA, status: 'halted' } },
      },
    });
    await request(app.getHttpServer())
      .post('/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', signRazorpayWebhook(haltPayload))
      .set('x-razorpay-event-id', evtHaltId)
      .send(haltPayload)
      .expect(200);

    const afterHalt = await ownerPrisma.tenant.findUniqueOrThrow({
      where: { id: tA.tenantId },
    });
    expect(afterHalt.status).toBe(TenantStatus.SUSPENDED);

    // 8. Out-of-order stale subscription.activated when live Razorpay status is cancelled -> does NOT reactivate
    mockRzpSubscriptions.set(subIdA, {
      id: subIdA,
      plan_id: growthRzpPlanId,
      status: 'cancelled',
      quantity: 2,
      current_end: periodEndSec,
    });
    const evtStaleId = `evt_${randomUUID()}`;
    createdEventIds.push(evtStaleId);
    const staleActivated = JSON.stringify({
      event: 'subscription.activated',
      payload: {
        subscription: { entity: { id: subIdA, status: 'active' } },
      },
    });
    await request(app.getHttpServer())
      .post('/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', signRazorpayWebhook(staleActivated))
      .set('x-razorpay-event-id', evtStaleId)
      .send(staleActivated)
      .expect(200);

    const afterStale = await ownerPrisma.tenant.findUniqueOrThrow({
      where: { id: tA.tenantId },
    });
    expect(afterStale.status).toBe(TenantStatus.SUSPENDED);

    // 9. subscription.cancelled with past period_end -> CANCELLED
    const pastSec = Math.floor(Date.now() / 1000) - 60;
    mockRzpSubscriptions.set(subIdA, {
      id: subIdA,
      plan_id: growthRzpPlanId,
      status: 'cancelled',
      quantity: 2,
      current_end: pastSec,
    });
    const evtCancelId = `evt_${randomUUID()}`;
    createdEventIds.push(evtCancelId);
    const cancelPayload = JSON.stringify({
      event: 'subscription.cancelled',
      payload: {
        subscription: { entity: { id: subIdA, status: 'cancelled', current_end: pastSec } },
      },
    });
    await request(app.getHttpServer())
      .post('/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', signRazorpayWebhook(cancelPayload))
      .set('x-razorpay-event-id', evtCancelId)
      .send(cancelPayload)
      .expect(200);

    const afterCancel = await ownerPrisma.tenant.findUniqueOrThrow({
      where: { id: tA.tenantId },
    });
    expect(afterCancel.status).toBe(TenantStatus.CANCELLED);

    // 10. Nightly reconciliation detects mismatch when local ACTIVE != Razorpay halted
    await ownerPrisma.tenant.update({
      where: { id: tA.tenantId },
      data: { status: TenantStatus.ACTIVE },
    });
    mockRzpSubscriptions.set(subIdA, {
      id: subIdA,
      plan_id: growthRzpPlanId,
      status: 'halted',
    });
    const mismatches = await subscriptionsService.reconcileActiveSubscriptions();
    expect(mismatches.some((m) => m.tenantId === tA.tenantId && m.razorpayStatus === 'halted')).toBe(
      true,
    );

    // Silence unused starterRzpPlanId warning
    expect(starterRzpPlanId).toBeTruthy();
  });
});
