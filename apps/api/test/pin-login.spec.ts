import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import type { Outlet } from '@prisma/client';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { AuthTokensResponse, JwtPayload, PinLoginResponse } from '../src/auth/auth.service.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import type { MeResponse } from '../src/me/me.controller.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
import { PrismaService, withTenant } from '../src/prisma/prisma.service.js';
import { RedisService } from '../src/redis/redis.service.js';
import type { StaffMemberResponse } from '../src/staff/staff.service.js';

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

describe('PIN Login Integration Tests', () => {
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

  async function signupOwnerWithTwoOutlets(): Promise<{
    owner: AuthTokensResponse;
    outletA: Outlet;
    outletB: Outlet;
  }> {
    const phone = nextPhone();
    await request(app.getHttpServer())
      .post('/auth/signup')
      .send({ businessName: 'PIN Test Kitchen', ownerName: 'Owner PIN', phone })
      .expect(200);

    const verifyRes = await request(app.getHttpServer())
      .post('/auth/signup/verify')
      .send({ phone, otp: otpSender.getOtp(phone) })
      .expect(201);
    const owner = verifyRes.body as AuthTokensResponse;
    createdTenantIds.push(owner.user.tenantId);

    const multiPlan = await ownerPrisma.plan.create({
      data: {
        code: `pin_plan_${randomUUID().slice(0, 6)}`,
        name: 'PIN Multi',
        maxOutlets: 5,
        maxUsers: 20,
        modules: {},
        priceMonthlyPaise: 100000,
      },
    });
    createdPlanIds.push(multiPlan.id);
    await ownerPrisma.tenant.update({
      where: { id: owner.user.tenantId },
      data: { planId: multiPlan.id },
    });

    const outletA = (
      await request(app.getHttpServer())
        .post('/outlets')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ name: 'Outlet Alpha', businessType: 'RESTAURANT' })
        .expect(201)
    ).body as Outlet;

    const outletB = (
      await request(app.getHttpServer())
        .post('/outlets')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ name: 'Outlet Beta', businessType: 'CLOUD_KITCHEN' })
        .expect(201)
    ).body as Outlet;

    return { owner, outletA, outletB };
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
  });

  beforeEach(async () => {
    const rlKeys = await redis.keys('ratelimit:*');
    if (rlKeys.length > 0) await redis.del(...rlKeys);

    const lockKeys = await redis.keys('pin:lockout:*');
    if (lockKeys.length > 0) await redis.del(...lockKeys);
  });

  afterEach(() => {
    vi.useRealTimers();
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

  it('sets PIN hashed with argon2, logs in successfully with 12h outlet-scoped token (no refresh token), enforces permissions, and audit-logs without PIN', async () => {
    const { owner, outletA } = await signupOwnerWithTwoOutlets();

    const cashierRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: owner.user.tenantId, name: 'Cashier' },
    });

    const staff = (
      await request(app.getHttpServer())
        .post('/staff')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          name: 'POS Cashier',
          username: 'pos_cashier_1',
          roleId: cashierRole.id,
          outletIds: [outletA.id],
        })
        .expect(201)
    ).body as StaffMemberResponse;

    const pin = '482915';

    // Set 6-digit PIN
    await request(app.getHttpServer())
      .post(`/staff/${staff.id}/pin`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ pin })
      .expect(200);

    // Verify pinHash is stored as argon2, not plaintext
    const dbUser = await ownerPrisma.appUser.findUniqueOrThrow({ where: { id: staff.id } });
    expect(dbUser.pinHash).not.toBeNull();
    expect(dbUser.pinHash).not.toBe(pin);
    expect(dbUser.pinHash?.startsWith('$argon2')).toBe(true);

    // Log in with PIN
    const loginRes = await request(app.getHttpServer())
      .post('/auth/pin-login')
      .send({
        outletCode: outletA.code,
        username: 'pos_cashier_1',
        pin,
      })
      .expect(200);

    const loginBody = loginRes.body as PinLoginResponse & { refreshToken?: string };
    expect(loginBody.accessToken).toBeTypeOf('string');
    expect(loginBody.refreshToken).toBeUndefined();
    expect(loginBody.user.outletId).toBe(outletA.id);
    expect(loginBody.user.role).toBe('Cashier');

    // Verify 12h expiry and outletId claim in JWT
    const decoded = jwtService.verify<JwtPayload & { exp: number; iat: number }>(
      loginBody.accessToken,
    );
    expect(decoded.userId).toBe(staff.id);
    expect(decoded.tenantId).toBe(owner.user.tenantId);
    expect(decoded.outletId).toBe(outletA.id);
    expect(decoded.role).toBe('Cashier');
    expect(decoded.exp - decoded.iat).toBe(12 * 60 * 60);

    // Token works on /me and is scoped to outletA
    const meRes = await request(app.getHttpServer())
      .get('/me')
      .set('Authorization', `Bearer ${loginBody.accessToken}`)
      .expect(200);
    const me = meRes.body as MeResponse;
    expect(me.outlets.map((o) => o.id)).toEqual([outletA.id]);
    expect(me.permissions.sort()).toEqual([
      'discount.apply',
      'item.toggle',
      'order.create',
      'payment.collect',
    ]);

    // PIN-login token is rejected by owner/manager endpoints via @RequirePermission
    await request(app.getHttpServer())
      .get('/staff')
      .set('Authorization', `Bearer ${loginBody.accessToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post(`/staff/${staff.id}/pin`)
      .set('Authorization', `Bearer ${loginBody.accessToken}`)
      .send({ pin: '1234' })
      .expect(403);

    await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${loginBody.accessToken}`)
      .send({ name: 'Rogue Outlet', businessType: 'CLOUD_KITCHEN' })
      .expect(403);

    // Audit logs written for pin set and pin login success, never containing the PIN
    await withTenant(appPrisma, owner.user.tenantId, async (tx) => {
      const logs = await tx.auditLog.findMany({
        where: { tenantId: owner.user.tenantId, entityId: staff.id },
      });
      const actions = logs.map((l) => l.action);
      expect(actions).toContain('STAFF_PIN_SET');
      expect(actions).toContain('AUTH_PIN_LOGIN_SUCCESS');
      expect(JSON.stringify(logs)).not.toContain(pin);
    });
  });

  it('returns the same generic error for wrong outlet, wrong username, or wrong PIN and audit-logs failures without PIN', async () => {
    const { owner, outletA } = await signupOwnerWithTwoOutlets();

    const waiterRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: owner.user.tenantId, name: 'Waiter' },
    });

    const waiter = (
      await request(app.getHttpServer())
        .post('/staff')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          name: 'Floor Waiter',
          username: 'waiter_generic',
          roleId: waiterRole.id,
          outletIds: [outletA.id],
        })
        .expect(201)
    ).body as StaffMemberResponse;

    await request(app.getHttpServer())
      .post(`/staff/${waiter.id}/pin`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ pin: '2468' })
      .expect(200);

    const wrongOutletRes = await request(app.getHttpServer())
      .post('/auth/pin-login')
      .send({ outletCode: 'ZZZZZZ', username: 'waiter_generic', pin: '2468' })
      .expect(401);

    const wrongUserRes = await request(app.getHttpServer())
      .post('/auth/pin-login')
      .send({ outletCode: outletA.code, username: 'no_such_user', pin: '2468' })
      .expect(401);

    const wrongPinRes = await request(app.getHttpServer())
      .post('/auth/pin-login')
      .send({ outletCode: outletA.code, username: 'waiter_generic', pin: '9999' })
      .expect(401);

    expect((wrongOutletRes.body as { message: string }).message).toBe(
      (wrongUserRes.body as { message: string }).message,
    );
    expect((wrongUserRes.body as { message: string }).message).toBe(
      (wrongPinRes.body as { message: string }).message,
    );

    await withTenant(appPrisma, owner.user.tenantId, async (tx) => {
      const failLogs = await tx.auditLog.findMany({
        where: { tenantId: owner.user.tenantId, action: 'AUTH_PIN_LOGIN_FAILED' },
      });
      expect(failLogs.length).toBeGreaterThanOrEqual(2);
      expect(JSON.stringify(failLogs)).not.toContain('9999');
      expect(JSON.stringify(failLogs)).not.toContain('2468');
    });
  });

  it('locks user after 5 failed attempts and unlocks after 15 minutes (fake timers)', async () => {
    const { owner, outletA } = await signupOwnerWithTwoOutlets();

    const kitchenRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: owner.user.tenantId, name: 'Kitchen' },
    });

    const chef = (
      await request(app.getHttpServer())
        .post('/staff')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          name: 'Tandoor Chef',
          username: 'chef_lockout',
          roleId: kitchenRole.id,
          outletIds: [outletA.id],
        })
        .expect(201)
    ).body as StaffMemberResponse;

    await request(app.getHttpServer())
      .post(`/staff/${chef.id}/pin`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ pin: '1357' })
      .expect(200);

    // Freeze only Date so async Postgres/Redis/HTTP timers continue normally
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-26T12:00:00.000Z'));

    // 5 failed attempts
    for (let i = 0; i < 5; i++) {
      await request(app.getHttpServer())
        .post('/auth/pin-login')
        .send({ outletCode: outletA.code, username: 'chef_lockout', pin: '0000' })
        .expect(401);
    }

    // Even with the right PIN, user is locked (429)
    await request(app.getHttpServer())
      .post('/auth/pin-login')
      .send({ outletCode: outletA.code, username: 'chef_lockout', pin: '1357' })
      .expect(429);

    // Advance 14 minutes -> still locked
    vi.advanceTimersByTime(14 * 60 * 1000);
    await request(app.getHttpServer())
      .post('/auth/pin-login')
      .send({ outletCode: outletA.code, username: 'chef_lockout', pin: '1357' })
      .expect(429);

    // Advance 2 more minutes (16 minutes total > 15 min lockout) -> unlocked and succeeds!
    vi.advanceTimersByTime(2 * 60 * 1000);
    const unlockedRes = await request(app.getHttpServer())
      .post('/auth/pin-login')
      .send({ outletCode: outletA.code, username: 'chef_lockout', pin: '1357' })
      .expect(200);

    expect((unlockedRes.body as PinLoginResponse).accessToken).toBeTypeOf('string');
  });

  it('rejects login when user is not assigned to that outlet', async () => {
    const { owner, outletA, outletB } = await signupOwnerWithTwoOutlets();

    const storeRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: owner.user.tenantId, name: 'Store' },
    });

    const storeKeeper = (
      await request(app.getHttpServer())
        .post('/staff')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          name: 'Store Keeper',
          username: 'store_assigned_a',
          roleId: storeRole.id,
          outletIds: [outletA.id],
        })
        .expect(201)
    ).body as StaffMemberResponse;

    await request(app.getHttpServer())
      .post(`/staff/${storeKeeper.id}/pin`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ pin: '5566' })
      .expect(200);

    // Assigned to outletA -> succeeds
    await request(app.getHttpServer())
      .post('/auth/pin-login')
      .send({ outletCode: outletA.code, username: 'store_assigned_a', pin: '5566' })
      .expect(200);

    // NOT assigned to outletB -> fails with generic 401
    const resB = await request(app.getHttpServer())
      .post('/auth/pin-login')
      .send({ outletCode: outletB.code, username: 'store_assigned_a', pin: '5566' })
      .expect(401);
    expect((resB.body as { message: string }).message).toBe(
      'Invalid outlet code, username, or PIN',
    );
  });

  it('prevents an archived user from logging in with PIN', async () => {
    const { owner, outletA } = await signupOwnerWithTwoOutlets();

    const cashierRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: owner.user.tenantId, name: 'Cashier' },
    });

    const staff = (
      await request(app.getHttpServer())
        .post('/staff')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          name: 'Archived Cashier',
          username: 'cashier_archived',
          roleId: cashierRole.id,
          outletIds: [outletA.id],
        })
        .expect(201)
    ).body as StaffMemberResponse;

    await request(app.getHttpServer())
      .post(`/staff/${staff.id}/pin`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ pin: '7788' })
      .expect(200);

    // Archive user
    await request(app.getHttpServer())
      .post(`/staff/${staff.id}/archive`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);

    // Archived user cannot log in
    const res = await request(app.getHttpServer())
      .post('/auth/pin-login')
      .send({ outletCode: outletA.code, username: 'cashier_archived', pin: '7788' })
      .expect(401);
    expect((res.body as { message: string }).message).toBe(
      'Invalid outlet code, username, or PIN',
    );
  });
});
