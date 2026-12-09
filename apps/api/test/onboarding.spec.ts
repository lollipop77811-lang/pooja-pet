import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Outlet } from '@prisma/client';
import { randomInt } from 'crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import type { MeResponse } from '../src/me/me.controller.js';
import type { OnboardingResponse } from '../src/onboarding/onboarding.types.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
import { RedisService } from '../src/redis/redis.service.js';

class TestOtpSender implements OtpSender {
  public readonly otpsByPhone = new Map<string, string>();

  async sendOtp(phone: string, otp: string): Promise<void> {
    this.otpsByPhone.set(phone, otp);
  }
}

interface SignupResult {
  accessToken: string;
  user: {
    id: string;
    tenantId: string;
    role: string;
  };
}

describe('Onboarding API Integration Tests', () => {
  let app: INestApplication;
  let ownerPrisma: PrismaMigrateService;
  let redis: RedisService;
  let otpSender: TestOtpSender;
  const createdTenantIds: string[] = [];
  const usedPhones: string[] = [];

  function uniquePhone(): string {
    const suffix = String(randomInt(10000000, 99999999));
    return `+9195${suffix}`;
  }

  async function signupOwner(businessName: string, ownerName: string): Promise<SignupResult> {
    const phone = uniquePhone();
    usedPhones.push(phone);

    await request(app.getHttpServer())
      .post('/auth/signup')
      .send({ businessName, ownerName, phone })
      .expect(200);

    const otp = otpSender.otpsByPhone.get(phone);
    if (!otp) {
      throw new Error(`Expected OTP for ${phone}`);
    }

    const verifyRes = await request(app.getHttpServer())
      .post('/auth/signup/verify')
      .send({ phone, otp })
      .expect(201);

    const body = verifyRes.body as SignupResult;
    createdTenantIds.push(body.user.tenantId);
    return body;
  }

  beforeAll(async () => {
    otpSender = new TestOtpSender();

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
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();

    ownerPrisma = moduleRef.get(PrismaMigrateService);
    redis = moduleRef.get(RedisService);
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
    await app.close();
  });

  it('returns default onboarding state and assignable roles for a new owner, and reflects progress in GET /me', async () => {
    const owner = await signupOwner('Spice Route Bistro', 'Aarav');

    const getRes = await request(app.getHttpServer())
      .get('/onboarding')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);

    const onboarding = getRes.body as OnboardingResponse;
    expect(onboarding.currentStep).toBe(1);
    expect(onboarding.completedSteps).toEqual([]);
    expect(onboarding.skippedSteps).toEqual([]);
    expect(onboarding.outletId).toBeNull();
    expect(onboarding.outlet).toBeNull();
    expect(onboarding.isComplete).toBe(false);
    expect(onboarding.roles.map((r) => r.name).sort()).toEqual([
      'Cashier',
      'Kitchen',
      'Manager',
      'Store',
      'Waiter',
    ]);

    const meRes = await request(app.getHttpServer())
      .get('/me')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const me = meRes.body as MeResponse;
    expect(me.onboarding).toEqual({
      currentStep: 1,
      completedSteps: [],
      skippedSteps: [],
      isComplete: false,
    });
  });

  it('persists progress across steps, supports tax settings + staff PIN creation, and finishes onboarding', async () => {
    const owner = await signupOwner('Curry Bowl Co', 'Diya');

    const initialRes = await request(app.getHttpServer())
      .get('/onboarding')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const initial = initialRes.body as OnboardingResponse;
    const cashierRole = initial.roles.find((r) => r.name === 'Cashier');
    expect(cashierRole).toBeDefined();

    // Step 1: create first outlet
    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        name: 'Indiranagar Kitchen',
        businessType: 'RESTAURANT',
        address: '100 Feet Road, Indiranagar',
      })
      .expect(201);
    const outlet = outletRes.body as Outlet;

    const afterStep1 = (
      await request(app.getHttpServer())
        .patch('/onboarding')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          currentStep: 2,
          completedSteps: [1],
          outletId: outlet.id,
        })
        .expect(200)
    ).body as OnboardingResponse;
    expect(afterStep1.currentStep).toBe(2);
    expect(afterStep1.completedSteps).toEqual([1]);
    expect(afterStep1.isComplete).toBe(false);
    expect(afterStep1.outlet?.id).toBe(outlet.id);

    // Step 2: save tax settings into outlet.settings
    await request(app.getHttpServer())
      .patch(`/outlets/${outlet.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        gstin: '29ABCDE1234F1Z5',
        settings: {
          pricesIncludeGst: true,
          serviceCharge: {
            enabled: true,
            rateBp: 500,
            taxRateBp: 0,
          },
        },
      })
      .expect(200);

    const afterStep2 = (
      await request(app.getHttpServer())
        .patch('/onboarding')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          currentStep: 3,
          completedSteps: [1, 2],
        })
        .expect(200)
    ).body as OnboardingResponse;
    expect(afterStep2.currentStep).toBe(3);
    expect(afterStep2.outlet?.gstin).toBe('29ABCDE1234F1Z5');
    expect(afterStep2.outlet?.settings).toEqual({
      pricesIncludeGst: true,
      serviceCharge: {
        enabled: true,
        rateBp: 500,
        taxRateBp: 0,
      },
    });

    // Step 3: skip Menu setup
    const afterStep3 = (
      await request(app.getHttpServer())
        .patch('/onboarding')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          currentStep: 4,
          skippedSteps: [3],
        })
        .expect(200)
    ).body as OnboardingResponse;
    expect(afterStep3.currentStep).toBe(4);
    expect(afterStep3.skippedSteps).toEqual([3]);
    expect(afterStep3.isComplete).toBe(false);

    // Step 4: create staff and set PIN
    const staffRes = await request(app.getHttpServer())
      .post('/staff')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        name: 'Rohan Counter',
        username: 'rohan1',
        roleId: cashierRole!.id,
        outletIds: [outlet.id],
      })
      .expect(201);
    const staffId = (staffRes.body as { id: string }).id;

    await request(app.getHttpServer())
      .post(`/staff/${staffId}/pin`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ pin: '2468' })
      .expect(200);

    const finished = (
      await request(app.getHttpServer())
        .patch('/onboarding')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          currentStep: 6,
          completedSteps: [1, 2, 4, 5, 6],
        })
        .expect(200)
    ).body as OnboardingResponse;
    expect(finished.isComplete).toBe(true);
    expect(finished.completedSteps).toEqual([1, 2, 4, 5, 6]);
    expect(finished.skippedSteps).toEqual([3]);

    const meRes = await request(app.getHttpServer())
      .get('/me')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect((meRes.body as MeResponse).onboarding.isComplete).toBe(true);

    const auditLogs = await ownerPrisma.auditLog.findMany({
      where: {
        tenantId: owner.user.tenantId,
        action: 'ONBOARDING_UPDATED',
      },
    });
    expect(auditLogs.length).toBeGreaterThanOrEqual(4);
  });

  it('allows full skip, validates inputs, restricts onboarding to Owners, and isolates tenants', async () => {
    const ownerA = await signupOwner('Tenant A Place', 'Owner A');
    const ownerB = await signupOwner('Tenant B Place', 'Owner B');

    // Validation error on invalid step
    await request(app.getHttpServer())
      .patch('/onboarding')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ currentStep: 9 })
      .expect(400);

    // Tenant B creates an outlet; Tenant A must not be able to link it
    const outletB = (
      await request(app.getHttpServer())
        .post('/outlets')
        .set('Authorization', `Bearer ${ownerB.accessToken}`)
        .send({ name: 'B Outlet', businessType: 'CLOUD_KITCHEN' })
        .expect(201)
    ).body as Outlet;

    await request(app.getHttpServer())
      .patch('/onboarding')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ outletId: outletB.id })
      .expect(404);

    // Owner A creates Manager and verifies Manager gets 403 on onboarding
    const rolesA = (
      (
        await request(app.getHttpServer())
          .get('/onboarding')
          .set('Authorization', `Bearer ${ownerA.accessToken}`)
          .expect(200)
      ).body as OnboardingResponse
    ).roles;
    const managerRole = rolesA.find((r) => r.name === 'Manager')!;

    await request(app.getHttpServer())
      .post('/staff')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({
        name: 'Manager User',
        username: 'mgr1',
        roleId: managerRole.id,
        outletIds: [],
      })
      .expect(201);

    const outletA = (
      await request(app.getHttpServer())
        .post('/outlets')
        .set('Authorization', `Bearer ${ownerA.accessToken}`)
        .send({ name: 'A Outlet', businessType: 'HYBRID' })
        .expect(201)
    ).body as Outlet;

    const mgrStaff = (
      await request(app.getHttpServer())
        .get('/staff')
        .set('Authorization', `Bearer ${ownerA.accessToken}`)
        .expect(200)
    ).body as Array<{ id: string; username: string }>;
    const mgrId = mgrStaff.find((s) => s.username === 'mgr1')!.id;

    await request(app.getHttpServer())
      .patch(`/staff/${mgrId}`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ outletIds: [outletA.id] })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/staff/${mgrId}/pin`)
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ pin: '1357' })
      .expect(200);

    const pinLogin = await request(app.getHttpServer())
      .post('/auth/pin-login')
      .send({ outletCode: outletA.code, username: 'mgr1', pin: '1357' })
      .expect(200);
    const managerToken = (pinLogin.body as { accessToken: string }).accessToken;

    await request(app.getHttpServer())
      .get('/onboarding')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .patch('/onboarding')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ skippedSteps: [1, 2, 3, 4] })
      .expect(403);

    // Owner B can fully skip onboarding
    const skippedAll = (
      await request(app.getHttpServer())
        .patch('/onboarding')
        .set('Authorization', `Bearer ${ownerB.accessToken}`)
        .send({ currentStep: 6, skippedSteps: [1, 2, 3, 4, 5, 6] })
        .expect(200)
    ).body as OnboardingResponse;
    expect(skippedAll.isComplete).toBe(true);
    expect(skippedAll.skippedSteps).toEqual([1, 2, 3, 4, 5, 6]);
  });
});
