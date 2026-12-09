import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { TenantStatus } from '@prisma/client';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { EntitlementService } from '../src/entitlement/entitlement.service.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
import { RedisService } from '../src/redis/redis.service.js';

describe('Entitlement & Subscription Integration Tests', () => {
  let app: INestApplication<App>;
  let ownerPrisma: PrismaMigrateService;
  let jwtService: JwtService;
  let entitlementService: EntitlementService;
  let redis: RedisService;

  let starterPlanId: string;
  let growthPlanId: string;
  const createdTenantIds: string[] = [];

  function nextPhone(): string {
    return `+919${randomInt(100_000_000, 999_999_999)}`;
  }

  async function createTenantWithOwner(
    name: string,
    planId: string,
    status: TenantStatus = TenantStatus.ACTIVE,
    trialEndsAt?: Date,
  ) {
    const tenant = await ownerPrisma.tenant.create({
      data: { name, planId, status, trialEndsAt: trialEndsAt ?? null },
    });
    createdTenantIds.push(tenant.id);

    for (const roleName of ['Owner', 'Manager', 'Cashier']) {
      const role = await ownerPrisma.role.create({
        data: { tenantId: tenant.id, name: roleName, isSystem: true },
      });
      for (const code of SYSTEM_ROLE_PERMISSIONS[roleName] ?? []) {
        const perm = await ownerPrisma.permission.findUniqueOrThrow({
          where: { code },
        });
        await ownerPrisma.rolePermission.create({
          data: { roleId: role.id, permissionId: perm.id },
        });
      }
    }

    const ownerRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: tenant.id, name: 'Owner' },
    });
    const cashierRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: tenant.id, name: 'Cashier' },
    });

    const ownerId = randomUUID();
    await ownerPrisma.appUser.create({
      data: {
        id: ownerId,
        tenantId: tenant.id,
        name: `${name} Owner`,
        username: `owner_${ownerId.slice(0, 8)}`,
        phone: nextPhone(),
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

    return {
      tenantId: tenant.id,
      ownerId,
      ownerToken,
      cashierRoleId: cashierRole.id,
    };
  }

  beforeAll(async () => {
    process.env.DISABLE_TRIAL_EXPIRY_JOB = 'true';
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
    jwtService = moduleRef.get(JwtService);
    entitlementService = moduleRef.get(EntitlementService);
    redis = moduleRef.get(RedisService);

    const starter = await ownerPrisma.plan.upsert({
      where: { code: 'ent_test_starter' },
      create: {
        code: 'ent_test_starter',
        name: 'Test Starter',
        maxOutlets: 1,
        maxUsersPerOutlet: 2,
        maxUsers: 2,
        modules: ['orders', 'reports'],
        pricePerOutletPaise: 99_900,
        priceMonthlyPaise: 99_900,
      },
      update: {
        maxOutlets: 1,
        maxUsersPerOutlet: 2,
        maxUsers: 2,
        modules: ['orders', 'reports'],
      },
    });
    starterPlanId = starter.id;

    const growth = await ownerPrisma.plan.upsert({
      where: { code: 'ent_test_growth' },
      create: {
        code: 'ent_test_growth',
        name: 'Test Growth',
        maxOutlets: 5,
        maxUsersPerOutlet: 10,
        maxUsers: 50,
        modules: ['orders', 'kds', 'inventory', 'payroll', 'multiOutlet', 'reports'],
        pricePerOutletPaise: 199_900,
        priceMonthlyPaise: 199_900,
      },
      update: {
        maxOutlets: 5,
        maxUsersPerOutlet: 10,
        maxUsers: 50,
        modules: ['orders', 'kds', 'inventory', 'payroll', 'multiOutlet', 'reports'],
      },
    });
    growthPlanId = growth.id;
  });

  afterAll(async () => {
    for (const tenantId of createdTenantIds) {
      await entitlementService.clearCache(tenantId);
      await ownerPrisma.tenant.delete({ where: { id: tenantId } }).catch(() => undefined);
    }
    await app.close();
  });

  it('enforces outlet and user limits with PLAN_LIMIT and upgradeUrl', async () => {
    const t = await createTenantWithOwner('Limit Cafe', starterPlanId);

    // 1st outlet succeeds
    const outlet1 = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({ name: 'Outlet 1', businessType: 'RESTAURANT' })
      .expect(201);
    const outlet1Id = (outlet1.body as { id: string }).id;

    // 2nd outlet hits maxOutlets=1 -> 403 PLAN_LIMIT
    const outlet2 = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({ name: 'Outlet 2', businessType: 'RESTAURANT' })
      .expect(403);
    expect((outlet2.body as { code: string; upgradeUrl: string }).code).toBe('PLAN_LIMIT');
    expect((outlet2.body as { upgradeUrl: string }).upgradeUrl).toBe('/app/settings/billing');

    // User limit: maxUsersPerOutlet=2 (Owner is 1st user; 2nd user allowed; 3rd user blocked)
    await request(app.getHttpServer())
      .post('/staff')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({
        name: 'Staff One',
        username: `s1_${t.tenantId.slice(0, 6)}`,
        roleId: t.cashierRoleId,
        outletIds: [outlet1Id],
      })
      .expect(201);

    const user3 = await request(app.getHttpServer())
      .post('/staff')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({
        name: 'Staff Two',
        username: `s2_${t.tenantId.slice(0, 6)}`,
        roleId: t.cashierRoleId,
        outletIds: [outlet1Id],
      })
      .expect(403);
    expect((user3.body as { code: string; upgradeUrl: string }).code).toBe('PLAN_LIMIT');
    expect((user3.body as { upgradeUrl: string }).upgradeUrl).toBe('/app/settings/billing');
  });

  it('gates inventory, KDS, and payroll modules with MODULE_NOT_IN_PLAN and enforces tenant isolation', async () => {
    const starterTenant = await createTenantWithOwner('Starter Bistro', starterPlanId);
    const growthTenant = await createTenantWithOwner('Growth Bistro', growthPlanId);

    const gOutlet = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${growthTenant.ownerToken}`)
      .send({ name: 'Growth Outlet', businessType: 'RESTAURANT' })
      .expect(201);
    const gOutletId = (gOutlet.body as { id: string }).id;

    // Starter tenant blocked from inventory, kds, payroll
    const invBlocked = await request(app.getHttpServer())
      .get('/ingredients')
      .set('Authorization', `Bearer ${starterTenant.ownerToken}`)
      .expect(403);
    expect((invBlocked.body as { code: string }).code).toBe('MODULE_NOT_IN_PLAN');

    const kdsBlocked = await request(app.getHttpServer())
      .get(`/kots?outletId=${gOutletId}`)
      .set('Authorization', `Bearer ${starterTenant.ownerToken}`)
      .expect(403);
    expect((kdsBlocked.body as { code: string }).code).toBe('MODULE_NOT_IN_PLAN');

    const payBlocked = await request(app.getHttpServer())
      .get('/salary-sheets')
      .set('Authorization', `Bearer ${starterTenant.ownerToken}`)
      .expect(403);
    expect((payBlocked.body as { code: string }).code).toBe('MODULE_NOT_IN_PLAN');

    // Growth tenant (isolated) has access to all three
    await request(app.getHttpServer())
      .get('/ingredients')
      .set('Authorization', `Bearer ${growthTenant.ownerToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get(`/kots?outletId=${gOutletId}`)
      .set('Authorization', `Bearer ${growthTenant.ownerToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/salary-sheets')
      .set('Authorization', `Bearer ${growthTenant.ownerToken}`)
      .expect(200);
  });

  it('blocks writes in read-only mode (SUSPENDED/CANCELLED) while allowing views and exports', async () => {
    const t = await createTenantWithOwner('Suspended Diner', growthPlanId, TenantStatus.ACTIVE);
    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({ name: 'Main Outlet', businessType: 'RESTAURANT' })
      .expect(201);
    const outletId = (outletRes.body as { id: string }).id;

    // Suspend tenant and clear cache
    await ownerPrisma.tenant.update({
      where: { id: t.tenantId },
      data: { status: TenantStatus.SUSPENDED },
    });
    await entitlementService.clearCache(t.tenantId);

    // Creating order (or outlet) is blocked with ACCOUNT_READ_ONLY
    const blockedOrder = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({
        clientId: randomUUID(),
        outletId,
        orderType: 'TAKEAWAY',
      })
      .expect(403);
    expect((blockedOrder.body as { code: string }).code).toBe('ACCOUNT_READ_ONLY');

    // Viewing and exporting are still allowed
    await request(app.getHttpServer())
      .get('/me')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .expect(200);

    const todayIst = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    await request(app.getHttpServer())
      .get(`/reports/daily-sales/export?outletIds=${outletId}&fromDate=${todayIst}&toDate=${todayIst}&format=csv`)
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .expect(200);

    // Cancelled tenant is also read-only
    await ownerPrisma.tenant.update({
      where: { id: t.tenantId },
      data: { status: TenantStatus.CANCELLED },
    });
    await entitlementService.clearCache(t.tenantId);

    const blockedCancelled = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({ clientId: randomUUID(), outletId, orderType: 'TAKEAWAY' })
      .expect(403);
    expect((blockedCancelled.body as { code: string }).code).toBe('ACCOUNT_READ_ONLY');
  });

  it('suspends expired trials and past-due tenants after 7-day grace period', async () => {
    const expiredTrial = await createTenantWithOwner(
      'Expired Trial',
      growthPlanId,
      TenantStatus.TRIALING,
      new Date(Date.now() - 60_000),
    );
    const activeSub = await createTenantWithOwner(
      'Grace Tenant',
      growthPlanId,
      TenantStatus.ACTIVE,
    );

    const res1 = await entitlementService.processTrialAndGraceExpiries();
    expect(res1.suspendedTrials).toBeGreaterThanOrEqual(1);

    const trialSnap = await entitlementService.getEntitlements(expiredTrial.tenantId);
    expect(trialSnap.status).toBe(TenantStatus.SUSPENDED);
    expect(await entitlementService.isReadOnly(expiredTrial.tenantId)).toBe(true);

    // Mark payment failed -> PAST_DUE with 7-day grace (still NOT read-only)
    const now = new Date();
    await entitlementService.markPaymentFailed(activeSub.tenantId, now);
    const pastDueSnap = await entitlementService.getEntitlements(activeSub.tenantId);
    expect(pastDueSnap.status).toBe(TenantStatus.PAST_DUE);
    expect(await entitlementService.isReadOnly(activeSub.tenantId)).toBe(false);

    // Advance time past 7 days -> SUSPENDED
    const after8Days = new Date(now.getTime() + 8 * 24 * 60 * 60_000);
    const res2 = await entitlementService.processTrialAndGraceExpiries(after8Days);
    expect(res2.suspendedGrace).toBeGreaterThanOrEqual(1);
    expect(await entitlementService.isReadOnly(activeSub.tenantId)).toBe(true);
  });

  it('refuses downgrades when usage exceeds new plan limits and clears Redis cache on plan change', async () => {
    const t = await createTenantWithOwner('Downgrade Test', growthPlanId);

    // Create 2 outlets and 3 users (Owner + 2 staff)
    const o1 = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({ name: 'Out 1', businessType: 'RESTAURANT' })
      .expect(201);
    const o2 = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({ name: 'Out 2', businessType: 'RESTAURANT' })
      .expect(201);
    const o1Id = (o1.body as { id: string }).id;
    const o2Id = (o2.body as { id: string }).id;

    const s1 = await request(app.getHttpServer())
      .post('/staff')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({
        name: 'Staff A',
        username: `sa_${t.tenantId.slice(0, 6)}`,
        roleId: t.cashierRoleId,
        outletIds: [o1Id],
      })
      .expect(201);
    const s1Id = (s1.body as { id: string }).id;

    await request(app.getHttpServer())
      .post('/staff')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({
        name: 'Staff B',
        username: `sb_${t.tenantId.slice(0, 6)}`,
        roleId: t.cashierRoleId,
        outletIds: [o2Id],
      })
      .expect(201);

    // Populate Redis cache
    const cachedBefore = await entitlementService.getEntitlements(t.tenantId);
    expect(cachedBefore.plan?.code).toBe('ent_test_growth');
    const rawCached = await redis.get(`entitlement:${t.tenantId}`);
    expect(rawCached).toBeTruthy();

    // Downgrade to Starter (maxOutlets=1, maxUsersPerOutlet=2) must be refused
    await expect(
      entitlementService.changeTenantPlan(t.tenantId, starterPlanId),
    ).rejects.toThrow(/Archive 1 outlet\(s\).*Archive 1 user\(s\)/);

    // Archive 1 outlet and 1 staff -> now 1 outlet, 2 users -> downgrade succeeds
    await ownerPrisma.outlet.update({
      where: { id: o2Id },
      data: { archivedAt: new Date() },
    });
    await ownerPrisma.appUser.update({
      where: { id: s1Id },
      data: { archivedAt: new Date() },
    });

    await entitlementService.changeTenantPlan(t.tenantId, starterPlanId);

    // Cache was cleared and new plan is active immediately
    const afterSnap = await entitlementService.getEntitlements(t.tenantId);
    expect(afterSnap.plan?.code).toBe('ent_test_starter');
    expect(await entitlementService.hasModule(t.tenantId, 'inventory')).toBe(false);
  });
});
