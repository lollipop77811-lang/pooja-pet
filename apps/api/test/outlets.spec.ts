import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import type { Outlet } from '@prisma/client';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { AuthTokensResponse } from '../src/auth/auth.service.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import { GLOBAL_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
import { PrismaService, withTenant } from '../src/prisma/prisma.service.js';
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

describe('Outlets Module Integration Tests', () => {
  let app: INestApplication<App>;
  let appPrisma: PrismaService;
  let ownerPrisma: PrismaMigrateService;
  let redis: RedisService;
  let jwtService: JwtService;
  const otpSender = new CapturingOtpSender();

  const createdTenantIds: string[] = [];
  const createdPlanIds: string[] = [];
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

    await ownerPrisma.plan.upsert({
      where: { code: 'trial' },
      update: { name: 'Trial', maxOutlets: 1, maxUsers: 5, priceMonthlyPaise: 0 },
      create: {
        code: 'trial',
        name: 'Trial',
        maxOutlets: 1,
        maxUsers: 5,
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
      await ownerPrisma.otpCode.deleteMany({ where: { target: phone } });
    }
    for (const tenantId of createdTenantIds) {
      await ownerPrisma.auditLog.deleteMany({ where: { tenantId } });
      await ownerPrisma.refreshToken.deleteMany({ where: { tenantId } });
      await ownerPrisma.userOutlet.deleteMany({ where: { tenantId } });
      await ownerPrisma.appUser.deleteMany({ where: { tenantId } });
      await ownerPrisma.rolePermission.deleteMany({
        where: { role: { tenantId } },
      });
      await ownerPrisma.role.deleteMany({ where: { tenantId } });
      await ownerPrisma.outlet.deleteMany({ where: { tenantId } });
      await ownerPrisma.tenant.deleteMany({ where: { id: tenantId } });
    }
    for (const planId of createdPlanIds) {
      await ownerPrisma.plan.deleteMany({ where: { id: planId } });
    }
    await app.close();
  });

  it('rejects unauthenticated requests to /outlets', async () => {
    await request(app.getHttpServer()).get('/outlets').expect(401);
    await request(app.getHttpServer())
      .post('/outlets')
      .send({ name: 'Unauth', businessType: 'RESTAURANT' })
      .expect(401);
  });

  it('sets default modules per businessType, generates valid 6-char code, and enforces max_outlets', async () => {
    const owner = await signupOwner('Multi Kitchen Co', 'Owner One');

    // 1. Create a multi-outlet plan so we can test all 3 businessType defaults on one tenant
    const multiPlan = await ownerPrisma.plan.create({
      data: {
        code: `growth_${randomUUID().slice(0, 6)}`,
        name: 'Growth',
        maxOutlets: 3,
        maxUsers: 20,
        modules: {},
        priceMonthlyPaise: 199900,
      },
    });
    createdPlanIds.push(multiPlan.id);

    await ownerPrisma.tenant.update({
      where: { id: owner.user.tenantId },
      data: { planId: multiPlan.id },
    });

    // CLOUD_KITCHEN defaults
    const ckRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Cloud Hub', businessType: 'CLOUD_KITCHEN', gstin: '27ABCDE1234F1Z5' })
      .expect(201);

    const ckOutlet = ckRes.body as Outlet;
    expect(ckOutlet.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(ckOutlet.address).toBeNull();
    expect(ckOutlet.modules).toEqual({
      tables: false,
      kds: true,
      aggregators: true,
      dineIn: false,
    });

    // RESTAURANT defaults
    const restRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Bistro Main', businessType: 'RESTAURANT', address: 'MG Road, Bengaluru' })
      .expect(201);

    const restOutlet = restRes.body as Outlet;
    expect(restOutlet.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(restOutlet.code).not.toBe(ckOutlet.code);
    expect(restOutlet.modules).toEqual({
      tables: true,
      kds: true,
      aggregators: false,
      dineIn: true,
    });

    // HYBRID defaults
    const hybridRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Hybrid Express', businessType: 'HYBRID' })
      .expect(201);

    const hybridOutlet = hybridRes.body as Outlet;
    expect(hybridOutlet.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(hybridOutlet.modules).toEqual({
      tables: true,
      kds: true,
      aggregators: true,
      dineIn: true,
    });

    // 4th outlet exceeds maxOutlets=3 -> 403 Forbidden with clear reason
    const limitRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Fourth Outlet', businessType: 'RESTAURANT' })
      .expect(403);

    expect((limitRes.body as { message: string }).message).toMatch(/maximum of 3 outlet/i);

    // Archive one outlet (never hard-deleted) -> now active count is 2, creating another succeeds
    const archiveRes = await request(app.getHttpServer())
      .post(`/outlets/${hybridOutlet.id}/archive`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);

    expect((archiveRes.body as Outlet).archivedAt).not.toBeNull();

    // Archived outlet is excluded from GET /outlets but remains in DB
    const listRes = await request(app.getHttpServer())
      .get('/outlets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const listedIds = (listRes.body as Outlet[]).map((o) => o.id);
    expect(listedIds).toContain(ckOutlet.id);
    expect(listedIds).toContain(restOutlet.id);
    expect(listedIds).not.toContain(hybridOutlet.id);

    await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Replacement Outlet', businessType: 'CLOUD_KITCHEN' })
      .expect(201);

    // Verify audit_log entries exist for create, update, archive
    await request(app.getHttpServer())
      .patch(`/outlets/${ckOutlet.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Cloud Hub Updated' })
      .expect(200);

    await withTenant(appPrisma, owner.user.tenantId, async (tx) => {
      const logs = await tx.auditLog.findMany({
        where: { tenantId: owner.user.tenantId, entityType: 'outlet' },
      });
      const actions = logs.map((l) => l.action);
      expect(actions).toContain('OUTLET_CREATED');
      expect(actions).toContain('OUTLET_UPDATED');
      expect(actions).toContain('OUTLET_ARCHIVED');
    });
  });

  it('enforces trial plan max_outlets = 1 limit out of the box', async () => {
    const owner = await signupOwner('Trial Kitchen', 'Trial Owner');

    await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'First Outlet', businessType: 'CLOUD_KITCHEN' })
      .expect(201);

    const res = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Second Outlet', businessType: 'CLOUD_KITCHEN' })
      .expect(403);

    expect((res.body as { message: string }).message).toMatch(/Trial plan allows a maximum of 1 outlet/i);
  });

  it('restricts Manager permissions: cannot create/archive, can only read and update assigned outlets', async () => {
    const owner = await signupOwner('Managed Dining', 'Boss');

    // Upgrade tenant to allow 2 outlets
    const proPlan = await ownerPrisma.plan.create({
      data: {
        code: `pro_${randomUUID().slice(0, 6)}`,
        name: 'Pro',
        maxOutlets: 5,
        maxUsers: 20,
        modules: {},
        priceMonthlyPaise: 299900,
      },
    });
    createdPlanIds.push(proPlan.id);
    await ownerPrisma.tenant.update({
      where: { id: owner.user.tenantId },
      data: { planId: proPlan.id },
    });

    const o1Res = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Assigned Outlet', businessType: 'RESTAURANT' })
      .expect(201);
    const assignedOutlet = o1Res.body as Outlet;

    const o2Res = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Unassigned Outlet', businessType: 'CLOUD_KITCHEN' })
      .expect(201);
    const unassignedOutlet = o2Res.body as Outlet;

    // Create a Manager user and assign only to o1
    const managerRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: owner.user.tenantId, name: 'Manager' },
    });
    const managerUser = await ownerPrisma.appUser.create({
      data: {
        tenantId: owner.user.tenantId,
        name: 'Store Manager',
        phone: nextPhone(),
        username: `mgr_${randomUUID().slice(0, 6)}`,
        roleId: managerRole.id,
        status: 'ACTIVE',
      },
    });
    await ownerPrisma.userOutlet.create({
      data: {
        tenantId: owner.user.tenantId,
        userId: managerUser.id,
        outletId: assignedOutlet.id,
      },
    });

    const managerToken = await jwtService.signAsync({
      sub: managerUser.id,
      userId: managerUser.id,
      tenantId: owner.user.tenantId,
      role: 'Manager',
    });

    // Manager CANNOT create or archive outlets
    await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ name: 'Manager Attempt', businessType: 'RESTAURANT' })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/outlets/${assignedOutlet.id}/archive`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(403);

    // Manager GET /outlets returns ONLY assigned outlet
    const mgrListRes = await request(app.getHttpServer())
      .get('/outlets')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const mgrOutlets = mgrListRes.body as Outlet[];
    expect(mgrOutlets).toHaveLength(1);
    expect(mgrOutlets[0].id).toBe(assignedOutlet.id);

    // Manager CAN update assigned outlet
    const patchAssigned = await request(app.getHttpServer())
      .patch(`/outlets/${assignedOutlet.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ name: 'Assigned Outlet Renamed' })
      .expect(200);
    expect((patchAssigned.body as Outlet).name).toBe('Assigned Outlet Renamed');

    // Manager CANNOT update unassigned outlet
    await request(app.getHttpServer())
      .patch(`/outlets/${unassignedOutlet.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ name: 'Forbidden Edit' })
      .expect(403);
  });

  it('prevents a user from another tenant from seeing, editing, or archiving these outlets', async () => {
    const ownerA = await signupOwner('Tenant A Bistro', 'Owner A');
    const ownerB = await signupOwner('Tenant B Kitchen', 'Owner B');

    const createRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ name: 'Tenant A Outlet', businessType: 'RESTAURANT' })
      .expect(201);

    const outletA = createRes.body as Outlet;

    // Owner B cannot see Tenant A's outlet
    const listB = await request(app.getHttpServer())
      .get('/outlets')
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .expect(200);
    expect((listB.body as Outlet[]).some((o) => o.id === outletA.id)).toBe(false);

    // Owner B cannot edit Tenant A's outlet
    await request(app.getHttpServer())
      .patch(`/outlets/${outletA.id}`)
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .send({ name: 'Cross-Tenant Hack' })
      .expect(404);

    // Owner B cannot archive Tenant A's outlet
    await request(app.getHttpServer())
      .post(`/outlets/${outletA.id}/archive`)
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .expect(404);

    // Confirm Outlet A is completely intact
    const listA = await request(app.getHttpServer())
      .get('/outlets')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .expect(200);
    expect((listA.body as Outlet[])).toHaveLength(1);
    expect((listA.body as Outlet[])[0].name).toBe('Tenant A Outlet');
    expect((listA.body as Outlet[])[0].archivedAt).toBeNull();
  });
});
