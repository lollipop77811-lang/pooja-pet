import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { randomInt } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { AuthTokensResponse, JwtPayload } from '../src/auth/auth.service.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
import { PrismaService, withTenant } from '../src/prisma/prisma.service.js';
import { RedisService } from '../src/redis/redis.service.js';

class CapturingOtpSender implements OtpSender {
  public readonly sent: Array<{ phone: string; otp: string; purpose: 'SIGNUP' | 'LOGIN' }> = [];

  async sendOtp(phone: string, otp: string, purpose: 'SIGNUP' | 'LOGIN'): Promise<void> {
    this.sent.push({ phone, otp, purpose });
  }

  latestFor(phone: string): string {
    const matches = this.sent.filter((item) => item.phone === phone);
    const last = matches[matches.length - 1];
    if (!last) {
      throw new Error(`No OTP captured for phone ${phone}`);
    }
    return last.otp;
  }

  clear(): void {
    this.sent.length = 0;
  }
}

describe('Auth Module Integration Tests', () => {
  let app: INestApplication<App>;
  let appPrisma: PrismaService;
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

  async function clearRateLimits(): Promise<void> {
    const keys = await redis.keys('ratelimit:otp:*');
    if (keys.length > 0) {
      await redis.del(...keys);
    }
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

    // Ensure trial plan exists for tests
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
  });

  beforeEach(async () => {
    otpSender.clear();
    await clearRateLimits();
  });

  afterAll(async () => {
    await clearRateLimits();
    for (const phone of usedPhones) {
      await redis.del(`auth:signup:${phone}`);
      await ownerPrisma.otpCode.deleteMany({ where: { target: phone } });
    }
    for (const tenantId of createdTenantIds) {
      await ownerPrisma.auditLog.deleteMany({ where: { tenantId } });
      await ownerPrisma.refreshToken.deleteMany({ where: { tenantId } });
      await ownerPrisma.userOutlet.deleteMany({ where: { tenantId } });
      await ownerPrisma.appUser.deleteMany({ where: { tenantId } });
      await ownerPrisma.role.deleteMany({ where: { tenantId } });
      await ownerPrisma.outlet.deleteMany({ where: { tenantId } });
      await ownerPrisma.tenant.deleteMany({ where: { id: tenantId } });
    }
    await app.close();
  });

  it('completes successful signup, creates trial tenant + Owner role + user + tokens in one transaction', async () => {
    const phone = nextPhone();

    const signupRes = await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        businessName: 'Spice Route Kitchen',
        ownerName: 'Aarav Sharma',
        phone,
        email: 'aarav@spiceroute.in',
      })
      .expect(200);

    expect(signupRes.body).toEqual({ message: 'OTP sent successfully' });

    const otp = otpSender.latestFor(phone);
    expect(otp).toMatch(/^\d{6}$/);

    // Verify OTP is stored hashed (argon2), not plaintext
    const otpRow = await ownerPrisma.otpCode.findFirst({
      where: { target: phone, purpose: 'SIGNUP' },
      orderBy: { createdAt: 'desc' },
    });
    expect(otpRow).toBeDefined();
    expect(otpRow?.codeHash).not.toBe(otp);
    expect(otpRow?.codeHash.startsWith('$argon2')).toBe(true);

    const beforeVerify = Date.now();
    const verifyRes = await request(app.getHttpServer())
      .post('/auth/signup/verify')
      .send({ phone, otp })
      .expect(201);

    const body = verifyRes.body as AuthTokensResponse;
    expect(body.accessToken).toBeTypeOf('string');
    expect(body.refreshToken).toBeTypeOf('string');
    expect(body.user.phone).toBe(phone);
    expect(body.user.email).toBe('aarav@spiceroute.in');
    expect(body.user.role).toBe('Owner');

    createdTenantIds.push(body.user.tenantId);

    // Verify JWT payload & 15m expiry
    const decoded = jwtService.verify<JwtPayload & { exp: number; iat: number }>(body.accessToken);
    expect(decoded.userId).toBe(body.user.id);
    expect(decoded.tenantId).toBe(body.user.tenantId);
    expect(decoded.role).toBe('Owner');
    expect(decoded.exp - decoded.iat).toBe(15 * 60);

    // Verify tenant, roles, user, and audit log through withTenant
    await withTenant(appPrisma, body.user.tenantId, async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: body.user.tenantId },
        include: { plan: true },
      });
      expect(tenant).toBeDefined();
      expect(tenant?.name).toBe('Spice Route Kitchen');
      expect(tenant?.status).toBe('TRIAL');
      expect(tenant?.menuVersion).toBe(1);
      expect(tenant?.plan?.code).toBe('trial');
      expect(tenant?.plan?.maxOutlets).toBe(1);
      expect(tenant?.plan?.maxUsers).toBe(5);

      const channels = await tx.salesChannel.findMany({
        where: { tenantId: body.user.tenantId },
        orderBy: { sortOrder: 'asc' },
      });
      expect(channels.map((c) => ({ code: c.code, name: c.name }))).toEqual([
        { code: 'DINE_IN', name: 'Dine-in' },
        { code: 'TAKEAWAY', name: 'Takeaway' },
        { code: 'ONLINE', name: 'Online' },
      ]);

      const taxRules = await tx.taxRule.findMany({
        where: { tenantId: body.user.tenantId },
        orderBy: { rateBp: 'asc' },
      });
      expect(taxRules.map((t) => ({ name: t.name, rateBp: t.rateBp, isDefault: t.isDefault }))).toEqual([
        { name: 'GST 0%', rateBp: 0, isDefault: false },
        { name: 'GST 5%', rateBp: 500, isDefault: true },
        { name: 'GST 12%', rateBp: 1200, isDefault: false },
        { name: 'GST 18%', rateBp: 1800, isDefault: false },
      ]);

      const expectedTrialEndMin = beforeVerify + 13 * 24 * 60 * 60 * 1000;
      const expectedTrialEndMax = Date.now() + 15 * 24 * 60 * 60 * 1000;
      expect(tenant?.trialEndsAt?.getTime()).toBeGreaterThan(expectedTrialEndMin);
      expect(tenant?.trialEndsAt?.getTime()).toBeLessThan(expectedTrialEndMax);

      const roles = await tx.role.findMany({ where: { tenantId: body.user.tenantId } });
      expect(roles.some((r) => r.name === 'Owner' && r.isSystem)).toBe(true);
      expect(roles.some((r) => r.name === 'Manager' && r.isSystem)).toBe(true);

      const user = await tx.appUser.findUnique({
        where: { id: body.user.id },
        include: { role: true },
      });
      expect(user?.role.name).toBe('Owner');

      const audit = await tx.auditLog.findFirst({
        where: { tenantId: body.user.tenantId, action: 'AUTH_SIGNUP' },
      });
      expect(audit).toBeDefined();
    });
  });

  it('rejects wrong OTP and locks after 5 failed attempts', async () => {
    const phone = nextPhone();

    await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        businessName: 'Wrong OTP Cafe',
        ownerName: 'Priya Nair',
        phone,
      })
      .expect(200);

    const realOtp = otpSender.latestFor(phone);
    const wrongOtp = realOtp === '000000' ? '111111' : '000000';

    for (let i = 1; i <= 5; i++) {
      await request(app.getHttpServer())
        .post('/auth/signup/verify')
        .send({ phone, otp: wrongOtp })
        .expect(401);
    }

    // Even the valid OTP is now rejected after 5 failed attempts
    await request(app.getHttpServer())
      .post('/auth/signup/verify')
      .send({ phone, otp: realOtp })
      .expect(401);
  });

  it('rejects expired OTP', async () => {
    const phone = nextPhone();

    await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        businessName: 'Expired OTP Kitchen',
        ownerName: 'Vikram Patel',
        phone,
      })
      .expect(200);

    const otp = otpSender.latestFor(phone);

    // Backdate expiresAt in DB to simulate expiry
    await ownerPrisma.otpCode.updateMany({
      where: { target: phone, purpose: 'SIGNUP', consumedAt: null },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const res = await request(app.getHttpServer())
      .post('/auth/signup/verify')
      .send({ phone, otp })
      .expect(401);

    expect((res.body as { message: string }).message).toMatch(/expired/i);
  });

  it('prevents OTP reuse for both signup and login', async () => {
    const phone = nextPhone();

    await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        businessName: 'Single Use Bistro',
        ownerName: 'Neha Gupta',
        phone,
      })
      .expect(200);

    const signupOtp = otpSender.latestFor(phone);

    const verifyRes = await request(app.getHttpServer())
      .post('/auth/signup/verify')
      .send({ phone, otp: signupOtp })
      .expect(201);

    createdTenantIds.push((verifyRes.body as AuthTokensResponse).user.tenantId);

    // Reusing signup OTP must fail
    await request(app.getHttpServer())
      .post('/auth/signup/verify')
      .send({ phone, otp: signupOtp })
      .expect(401);

    // Login flow: same response for existing and non-existing phones
    const unknownPhone = nextPhone();
    const unknownLoginReq = await request(app.getHttpServer())
      .post('/auth/login/request')
      .send({ phone: unknownPhone })
      .expect(200);
    const knownLoginReq = await request(app.getHttpServer())
      .post('/auth/login/request')
      .send({ phone })
      .expect(200);

    expect(unknownLoginReq.body).toEqual(knownLoginReq.body);
    expect(otpSender.sent.some((s) => s.phone === unknownPhone)).toBe(false);

    const loginOtp = otpSender.latestFor(phone);
    await request(app.getHttpServer())
      .post('/auth/login/verify')
      .send({ phone, otp: loginOtp })
      .expect(200);

    // Reusing login OTP must fail
    await request(app.getHttpServer())
      .post('/auth/login/verify')
      .send({ phone, otp: loginOtp })
      .expect(401);
  });

  it('enforces Redis rate limit per phone and per IP on OTP requests', async () => {
    const phone = nextPhone();

    // Per-phone limit is 5 requests per window
    for (let i = 0; i < 5; i++) {
      await request(app.getHttpServer())
        .post('/auth/login/request')
        .send({ phone })
        .expect(200);
    }

    // 6th request for the same phone is rate-limited
    await request(app.getHttpServer())
      .post('/auth/login/request')
      .send({ phone })
      .expect(429);

    // Per-IP limit (20 requests): 5 already sent above, send 15 more across fresh phones
    for (let i = 0; i < 15; i++) {
      await request(app.getHttpServer())
        .post('/auth/login/request')
        .send({ phone: nextPhone() })
        .expect(200);
    }

    // 21st request from the same IP is rate-limited even with a new phone
    await request(app.getHttpServer())
      .post('/auth/login/request')
      .send({ phone: nextPhone() })
      .expect(429);
  });

  it('rotates refresh tokens, revokes old tokens, and supports logout', async () => {
    const phone = nextPhone();

    await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        businessName: 'Rotation Tandoor',
        ownerName: 'Rohan Mehta',
        phone,
      })
      .expect(200);

    const signupRes = await request(app.getHttpServer())
      .post('/auth/signup/verify')
      .send({ phone, otp: otpSender.latestFor(phone) })
      .expect(201);

    const firstTokens = signupRes.body as AuthTokensResponse;
    createdTenantIds.push(firstTokens.user.tenantId);

    // Refresh rotates token
    const refreshRes = await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken: firstTokens.refreshToken })
      .expect(200);

    const rotatedTokens = refreshRes.body as AuthTokensResponse;
    expect(rotatedTokens.refreshToken).not.toBe(firstTokens.refreshToken);
    expect(rotatedTokens.accessToken).toBeTypeOf('string');

    // Reusing the old revoked refresh token must fail (and revokes descendant tokens)
    await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken: firstTokens.refreshToken })
      .expect(401);

    // Descendant token was also revoked by reuse detection
    await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken: rotatedTokens.refreshToken })
      .expect(401);

    // Fresh login + logout revokes refresh token
    await request(app.getHttpServer()).post('/auth/login/request').send({ phone }).expect(200);
    const loginRes = await request(app.getHttpServer())
      .post('/auth/login/verify')
      .send({ phone, otp: otpSender.latestFor(phone) })
      .expect(200);
    const loggedInTokens = loginRes.body as AuthTokensResponse;

    await request(app.getHttpServer())
      .post('/auth/logout')
      .send({ refreshToken: loggedInTokens.refreshToken })
      .expect(200);

    await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken: loggedInTokens.refreshToken })
      .expect(401);
  });

  it('creates two isolated tenants when two businesses sign up', async () => {
    const phone1 = nextPhone();
    const phone2 = nextPhone();

    await request(app.getHttpServer())
      .post('/auth/signup')
      .send({ businessName: 'Kitchen Alpha', ownerName: 'Owner One', phone: phone1 })
      .expect(200);
    const res1 = await request(app.getHttpServer())
      .post('/auth/signup/verify')
      .send({ phone: phone1, otp: otpSender.latestFor(phone1) })
      .expect(201);

    await request(app.getHttpServer())
      .post('/auth/signup')
      .send({ businessName: 'Kitchen Beta', ownerName: 'Owner Two', phone: phone2 })
      .expect(200);
    const res2 = await request(app.getHttpServer())
      .post('/auth/signup/verify')
      .send({ phone: phone2, otp: otpSender.latestFor(phone2) })
      .expect(201);

    const auth1 = res1.body as AuthTokensResponse;
    const auth2 = res2.body as AuthTokensResponse;
    createdTenantIds.push(auth1.user.tenantId, auth2.user.tenantId);

    expect(auth1.user.tenantId).not.toBe(auth2.user.tenantId);

    // Tenant 1 only sees Tenant 1's tenant, roles, and users
    await withTenant(appPrisma, auth1.user.tenantId, async (tx) => {
      const tenants = await tx.tenant.findMany();
      expect(tenants).toHaveLength(1);
      expect(tenants[0].id).toBe(auth1.user.tenantId);
      expect(tenants[0].name).toBe('Kitchen Alpha');

      const users = await tx.appUser.findMany();
      expect(users).toHaveLength(1);
      expect(users[0].phone).toBe(phone1);
    });

    // Tenant 2 only sees Tenant 2's tenant, roles, and users
    await withTenant(appPrisma, auth2.user.tenantId, async (tx) => {
      const tenants = await tx.tenant.findMany();
      expect(tenants).toHaveLength(1);
      expect(tenants[0].id).toBe(auth2.user.tenantId);
      expect(tenants[0].name).toBe('Kitchen Beta');

      const users = await tx.appUser.findMany();
      expect(users).toHaveLength(1);
      expect(users[0].phone).toBe(phone2);
    });
  });
});
