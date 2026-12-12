import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import * as argon2 from 'argon2';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generateTotpCode } from '../src/admin/totp.util.js';
import { AppModule } from '../src/app.module.js';
import type {
  AdminLoginResponse,
  PaginatedAdminTenantsResponse,
} from '../src/admin/admin.types.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import { PrismaAdminService } from '../src/prisma/prisma-admin.service.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
import { RedisService } from '../src/redis/redis.service.js';

class TestOtpSender implements OtpSender {
  public readonly otpsByPhone = new Map<string, string>();

  async sendOtp(phone: string, otp: string): Promise<void> {
    this.otpsByPhone.set(phone, otp);
  }
}

describe('Super Admin v0 Integration Tests', () => {
  let app: INestApplication;
  let ownerPrisma: PrismaMigrateService;
  let adminPrisma: PrismaAdminService;
  let redis: RedisService;
  let jwtService: JwtService;
  let otpSender: TestOtpSender;

  const createdTenantIds: string[] = [];
  const usedPhones: string[] = [];
  const createdAdminIds: string[] = [];
  const rateLimitKeys: string[] = [];

  const testAdminEmail = `superadmin_${randomUUID().slice(0, 8)}@example.com`;
  const testAdminPassword = 'StrongAdminPassword!123';

  function uniquePhone(): string {
    return `+9193${String(randomInt(10000000, 99999999))}`;
  }

  async function signupTenant(businessName: string, ownerName: string) {
    const phone = uniquePhone();
    usedPhones.push(phone);

    await request(app.getHttpServer())
      .post('/auth/signup')
      .send({ businessName, ownerName, phone })
      .expect(200);

    const otp = otpSender.otpsByPhone.get(phone);
    if (!otp) {
      throw new Error(`Missing OTP for ${phone}`);
    }

    const res = await request(app.getHttpServer())
      .post('/auth/signup/verify')
      .send({ phone, otp })
      .expect(201);

    const body = res.body as {
      accessToken: string;
      user: { id: string; tenantId: string };
    };
    createdTenantIds.push(body.user.tenantId);
    return { ...body, phone };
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
    adminPrisma = moduleRef.get(PrismaAdminService);
    redis = moduleRef.get(RedisService);
    jwtService = moduleRef.get(JwtService);

    const passwordHash = await argon2.hash(testAdminPassword);
    const createdAdmin = await ownerPrisma.superAdmin.create({
      data: {
        email: testAdminEmail,
        passwordHash,
      },
    });
    createdAdminIds.push(createdAdmin.id);
    rateLimitKeys.push(`ratelimit:admin:email:${testAdminEmail}`);
    const existingAdminRl = await redis.keys('ratelimit:admin:*');
    if (existingAdminRl.length > 0) {
      await redis.del(...existingAdminRl);
    }
  });

  beforeEach(async () => {
    const ipKeys = await redis.keys('ratelimit:*:ip:*');
    if (ipKeys.length > 0) {
      await redis.del(...ipKeys);
    }
  });

  afterAll(async () => {
    for (const phone of usedPhones) {
      await redis.del(`auth:signup:${phone}`);
      await ownerPrisma.otpCode.deleteMany({ where: { target: phone } });
    }
    for (const key of rateLimitKeys) {
      await redis.del(key);
    }
    for (const adminId of createdAdminIds) {
      await ownerPrisma.adminAuditLog.deleteMany({ where: { adminId } });
      await ownerPrisma.superAdmin.deleteMany({ where: { id: adminId } });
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

  it('logs in super admin with its own audience/secret, rejects tenant tokens on admin routes, and rejects admin tokens on tenant routes', async () => {
    const owner = await signupTenant('Alpha Dining', 'Owner Alpha');

    // Super admin login succeeds
    const loginRes = await request(app.getHttpServer())
      .post('/admin/auth/login')
      .send({ email: testAdminEmail, password: testAdminPassword })
      .expect(200);
    const loginBody = loginRes.body as AdminLoginResponse;
    expect(loginBody.accessToken).toBeTruthy();
    expect(loginBody.admin.email).toBe(testAdminEmail);

    const decoded = jwtService.decode(loginBody.accessToken) as Record<string, unknown>;
    expect(decoded.aud).toBe('super-admin');
    expect(decoded.tokenType).toBe('super_admin');

    // Tenant token rejected on admin routes
    await request(app.getHttpServer())
      .get('/admin/tenants')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(401);

    await request(app.getHttpServer())
      .get('/admin/plans')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(401);

    // Super admin token rejected on tenant routes
    await request(app.getHttpServer())
      .get('/me')
      .set('Authorization', `Bearer ${loginBody.accessToken}`)
      .expect(401);

    await request(app.getHttpServer())
      .get('/outlets')
      .set('Authorization', `Bearer ${loginBody.accessToken}`)
      .expect(401);

    await request(app.getHttpServer())
      .get('/staff')
      .set('Authorization', `Bearer ${loginBody.accessToken}`)
      .expect(401);

    await request(app.getHttpServer())
      .get('/onboarding')
      .set('Authorization', `Bearer ${loginBody.accessToken}`)
      .expect(401);
  });

  it('reads cross-tenant list with search, pagination, masked owner phone, and seeded plans', async () => {
    const tenantA = await signupTenant(`Saffron Spice ${randomUUID().slice(0, 4)}`, 'Owner A');
    const tenantB = await signupTenant(`Tandoor Cloud ${randomUUID().slice(0, 4)}`, 'Owner B');

    await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({ name: 'Saffron One', businessType: 'RESTAURANT' })
      .expect(201);

    const loginRes = await request(app.getHttpServer())
      .post('/admin/auth/login')
      .send({ email: testAdminEmail, password: testAdminPassword })
      .expect(200);
    const adminToken = (loginRes.body as AdminLoginResponse).accessToken;

    // GET /admin/plans returns trial, starter, growth
    const plansRes = await request(app.getHttpServer())
      .get('/admin/plans')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const planCodes = (plansRes.body as Array<{ code: string }>).map((p) => p.code);
    expect(planCodes).toEqual(expect.arrayContaining(['trial', 'starter', 'growth']));

    // Search by tenant name
    const byNameRes = await request(app.getHttpServer())
      .get('/admin/tenants')
      .query({ search: 'Saffron Spice', page: 1, limit: 10 })
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const byName = byNameRes.body as PaginatedAdminTenantsResponse;
    const matchA = byName.items.find((item) => item.id === tenantA.user.tenantId);
    expect(matchA).toBeDefined();
    expect(matchA?.outletCount).toBe(1);
    expect(matchA?.plan?.code).toBe('trial');
    expect(matchA?.ownerPhone).not.toBe(tenantA.phone);
    expect(matchA?.ownerPhone?.endsWith(tenantA.phone.slice(-4))).toBe(true);

    // Search by owner phone suffix
    const byPhoneRes = await request(app.getHttpServer())
      .get('/admin/tenants')
      .query({ search: tenantB.phone.slice(-6) })
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const byPhone = byPhoneRes.body as PaginatedAdminTenantsResponse;
    expect(byPhone.items.some((item) => item.id === tenantB.user.tenantId)).toBe(true);
  });

  it('enforces admin_reader read-only privileges and rate limits super admin login', async () => {
    // Verify table privileges in information_schema
    const grants = await ownerPrisma.$queryRaw<
      Array<{ table_name: string; privilege_type: string }>
    >`
      SELECT table_name, privilege_type
      FROM information_schema.role_table_grants
      WHERE grantee = 'admin_reader' AND table_schema = 'public'
      ORDER BY table_name, privilege_type
    `;
    expect(grants).toEqual([
      { table_name: 'account_closure_request', privilege_type: 'SELECT' },
      { table_name: 'admin_audit_log', privilege_type: 'SELECT' },
      { table_name: 'app_user', privilege_type: 'SELECT' },
      { table_name: 'data_export_job', privilege_type: 'SELECT' },
      { table_name: 'feature_flag', privilege_type: 'SELECT' },
      { table_name: 'outlet', privilege_type: 'SELECT' },
      { table_name: 'pilot_feedback', privilege_type: 'SELECT' },
      { table_name: 'plan', privilege_type: 'SELECT' },
      { table_name: 'platform_invoice', privilege_type: 'SELECT' },
      { table_name: 'razorpay_event', privilege_type: 'SELECT' },
      { table_name: 'support_ticket', privilege_type: 'SELECT' },
      { table_name: 'tenant', privilege_type: 'SELECT' },
    ]);

    // Verify admin_reader cannot INSERT/UPDATE/DELETE on granted tables
    await expect(
      adminPrisma.tenant.create({
        data: { name: 'Should Fail' },
      }),
    ).rejects.toThrow(/permission denied/i);

    await expect(
      adminPrisma.plan.updateMany({
        data: { name: 'Hacked' },
      }),
    ).rejects.toThrow(/permission denied/i);

    await expect(adminPrisma.auditLog.findMany({ take: 1 })).rejects.toThrow(/permission denied/i);

    // Verify login rate limiting (use dedicated email key so earlier tests don't count against it)
    const rateEmail = `ratelimit_${randomUUID().slice(0, 6)}@example.com`;
    rateLimitKeys.push(`ratelimit:admin:email:${rateEmail}`);

    for (let i = 0; i < 5; i++) {
      await request(app.getHttpServer())
        .post('/admin/auth/login')
        .send({ email: rateEmail, password: 'wrong-password' })
        .expect(401);
    }

    await request(app.getHttpServer())
      .post('/admin/auth/login')
      .send({ email: rateEmail, password: 'wrong-password' })
      .expect(429);
  });

  it('enforces TOTP, SUPPORT vs ADMIN roles, audit logs every action, supports feature flags, and refuses tenant tokens', async () => {
    const tenantA = await signupTenant('Ops Test Cafe', 'Ops Owner');
    const supportEmail = `support_${randomUUID().slice(0, 8)}@example.com`;
    const password = 'SupportPass!123';
    const argon2 = await import('argon2');
    const passwordHash = await argon2.hash(password);

    const supportAdmin = await ownerPrisma.superAdmin.create({
      data: { email: supportEmail, passwordHash, role: 'SUPPORT' },
    });
    const adminUser = await ownerPrisma.superAdmin.findUniqueOrThrow({
      where: { email: testAdminEmail },
    });

    try {
      // 1. Login as SUPPORT and enroll + confirm TOTP
      const supLogin1 = await request(app.getHttpServer())
        .post('/admin/auth/login')
        .send({ email: supportEmail, password })
        .expect(200);
      const supToken = (supLogin1.body as { accessToken: string }).accessToken;

      const enrollRes = await request(app.getHttpServer())
        .post('/admin/auth/totp/enroll')
        .set('Authorization', `Bearer ${supToken}`)
        .expect(201);
      const { secret, otpauthUrl, backupCodes } = enrollRes.body as {
        secret: string;
        otpauthUrl: string;
        backupCodes: string[];
      };
      expect(otpauthUrl).toContain('otpauth://totp/');
      expect(backupCodes.length).toBe(8);

      const code = generateTotpCode(secret);
      await request(app.getHttpServer())
        .post('/admin/auth/totp/confirm')
        .set('Authorization', `Bearer ${supToken}`)
        .send({ code })
        .expect(201);

      // 2. Subsequent login requires TOTP challenge
      const challengeRes = await request(app.getHttpServer())
        .post('/admin/auth/login')
        .send({ email: supportEmail, password })
        .expect(200);
      expect((challengeRes.body as { requiresTotp: boolean }).requiresTotp).toBe(true);
      const challengeToken = (challengeRes.body as { challengeToken: string }).challengeToken;

      const verifyRes = await request(app.getHttpServer())
        .post('/admin/auth/totp/verify')
        .send({ challengeToken, code: generateTotpCode(secret) })
        .expect(200);
      const sup2faToken = (verifyRes.body as { accessToken: string }).accessToken;
      expect(sup2faToken).toBeTruthy();

      // 3. SUPPORT can read detail, reveal contact (audit-logged), extend trial <= 14d, reset OTP lockout
      await request(app.getHttpServer())
        .get(`/admin/tenants/${tenantA.user.tenantId}`)
        .set('Authorization', `Bearer ${sup2faToken}`)
        .expect(200);

      const revealRes = await request(app.getHttpServer())
        .post(`/admin/tenants/${tenantA.user.tenantId}/reveal-contact`)
        .set('Authorization', `Bearer ${sup2faToken}`)
        .expect(201);
      expect((revealRes.body as { phone: string }).phone).toBe(tenantA.phone);

      await request(app.getHttpServer())
        .post(`/admin/tenants/${tenantA.user.tenantId}/extend-trial`)
        .set('Authorization', `Bearer ${sup2faToken}`)
        .send({ days: 7 })
        .expect(201);

      // SUPPORT cannot extend > 14 days, cannot change plan, cannot suspend
      await request(app.getHttpServer())
        .post(`/admin/tenants/${tenantA.user.tenantId}/extend-trial`)
        .set('Authorization', `Bearer ${sup2faToken}`)
        .send({ days: 30 })
        .expect(403);

      const plansRes = await request(app.getHttpServer())
        .get('/admin/plans')
        .set('Authorization', `Bearer ${sup2faToken}`)
        .expect(200);
      const starterPlanId = (plansRes.body as Array<{ id: string; code: string }>).find(
        (p) => p.code === 'starter',
      )!.id;

      await request(app.getHttpServer())
        .post(`/admin/tenants/${tenantA.user.tenantId}/change-plan`)
        .set('Authorization', `Bearer ${sup2faToken}`)
        .send({ planId: starterPlanId, note: 'Attempt by support' })
        .expect(403);

      await request(app.getHttpServer())
        .post(`/admin/tenants/${tenantA.user.tenantId}/suspend`)
        .set('Authorization', `Bearer ${sup2faToken}`)
        .send({ reason: 'Attempt by support' })
        .expect(403);

      // 4. ADMIN can suspend, unsuspend, change plan, create feature flags, view dashboard & audit logs
      const adminLoginRes = await request(app.getHttpServer())
        .post('/admin/auth/login')
        .send({ email: testAdminEmail, password: testAdminPassword })
        .expect(200);
      const freshAdminToken = (adminLoginRes.body as { accessToken: string }).accessToken;

      await request(app.getHttpServer())
        .post(`/admin/tenants/${tenantA.user.tenantId}/suspend`)
        .set('Authorization', `Bearer ${freshAdminToken}`)
        .send({ reason: 'Test suspend' })
        .expect(201);

      await request(app.getHttpServer())
        .post(`/admin/tenants/${tenantA.user.tenantId}/unsuspend`)
        .set('Authorization', `Bearer ${freshAdminToken}`)
        .expect(201);

      await request(app.getHttpServer())
        .get('/admin/dashboard')
        .set('Authorization', `Bearer ${freshAdminToken}`)
        .expect(200);

      // Feature flag overrides module on tenant
      const flagRes = await request(app.getHttpServer())
        .post('/admin/feature-flags')
        .set('Authorization', `Bearer ${freshAdminToken}`)
        .send({
          module: 'payroll',
          targetTenantId: tenantA.user.tenantId,
          enabled: false,
        })
        .expect(201);
      const flagId = (flagRes.body as { id: string }).id;

      // Verify audit logs contain actions with adminId
      const auditRes = await request(app.getHttpServer())
        .get('/admin/audit-logs')
        .query({ tenantId: tenantA.user.tenantId })
        .set('Authorization', `Bearer ${freshAdminToken}`)
        .expect(200);
      const auditItems = (auditRes.body as { items: Array<{ action: string; adminId: string }> }).items;
      expect(auditItems.some((a) => a.action === 'OWNER_CONTACT_REVEALED' && a.adminId === supportAdmin.id)).toBe(true);
      expect(auditItems.some((a) => a.action === 'TENANT_SUSPENDED' && a.adminId === adminUser.id)).toBe(true);

      await request(app.getHttpServer())
        .delete(`/admin/feature-flags/${flagId}`)
        .set('Authorization', `Bearer ${freshAdminToken}`)
        .expect(200);

      // 5. Tenant tokens are refused on admin endpoints
      await request(app.getHttpServer())
        .get('/admin/dashboard')
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .expect(401);
    } finally {
      await ownerPrisma.adminAuditLog.deleteMany({
        where: { adminId: { in: [supportAdmin.id, adminUser.id] } },
      });
      await ownerPrisma.superAdmin.delete({ where: { id: supportAdmin.id } });
    }
  });
});
