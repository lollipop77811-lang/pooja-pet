import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import type { Outlet } from '@prisma/client';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AuditService, type PaginatedAuditLogsResponse } from '../src/audit/audit.service.js';
import type { AuthTokensResponse } from '../src/auth/auth.service.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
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

describe('Audit Log Integration Tests', () => {
  let app: INestApplication<App>;
  let ownerPrisma: PrismaMigrateService;
  let redis: RedisService;
  let jwtService: JwtService;
  let auditService: AuditService;
  const otpSender = new CapturingOtpSender();

  const createdTenantIds: string[] = [];
  const usedPhones: string[] = [];

  function nextPhone(): string {
    const phone = `+919${randomInt(100_000_000, 999_999_999)}`;
    usedPhones.push(phone);
    return phone;
  }

  async function signupOwner(businessName: string, ownerName: string): Promise<{
    tokens: AuthTokensResponse;
    phone: string;
  }> {
    const phone = nextPhone();
    await request(app.getHttpServer())
      .post('/auth/signup')
      .send({ businessName, ownerName, phone })
      .expect(200);

    const res = await request(app.getHttpServer())
      .post('/auth/signup/verify')
      .send({ phone, otp: otpSender.getOtp(phone) })
      .expect(201);

    const tokens = res.body as AuthTokensResponse;
    createdTenantIds.push(tokens.user.tenantId);
    return { tokens, phone };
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

    ownerPrisma = moduleRef.get(PrismaMigrateService);
    redis = moduleRef.get(RedisService);
    jwtService = moduleRef.get(JwtService);
    auditService = moduleRef.get(AuditService);
  });

  beforeEach(async () => {
    const rlKeys = await redis.keys('ratelimit:*');
    if (rlKeys.length > 0) await redis.del(...rlKeys);

    const lockKeys = await redis.keys('pin:lockout:*');
    if (lockKeys.length > 0) await redis.del(...lockKeys);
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

  it('redacts OTPs, PINs, tokens, and masks full phone numbers in audit metadata', async () => {
    const { tokens } = await signupOwner('Masking Cafe', 'Owner Mask');
    const tenantId = tokens.user.tenantId;

    await auditService.record({
      tenantId,
      userId: tokens.user.id,
      action: 'TEST_MASKING_CHECK',
      entityType: 'security',
      entityId: tokens.user.id,
      metadata: {
        otp: '654321',
        pin: '4321',
        pinHash: '$argon2id$secret',
        accessToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VySWQiOiIxIn0.signature',
        refreshToken: 'opaque-refresh-secret',
        password: 'super-secret-password',
        phone: '+919876543210',
        nested: {
          mobile: '9876543210',
          rawPhoneInTextField: '+919123456789',
          embeddedJwt: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIyIn0.sig2',
        },
      },
      ip: '127.0.0.1',
    });

    const row = await ownerPrisma.auditLog.findFirstOrThrow({
      where: { tenantId, action: 'TEST_MASKING_CHECK' },
    });

    const serialized = JSON.stringify(row.metadata);
    expect(serialized).not.toContain('654321');
    expect(serialized).not.toContain('4321');
    expect(serialized).not.toContain('$argon2id$secret');
    expect(serialized).not.toContain('eyJhbGciOi');
    expect(serialized).not.toContain('opaque-refresh-secret');
    expect(serialized).not.toContain('super-secret-password');
    expect(serialized).not.toContain('+919876543210');
    expect(serialized).not.toContain('9876543210');
    expect(serialized).not.toContain('+919123456789');

    const meta = row.metadata as Record<string, unknown>;
    expect(meta.otp).toBe('[REDACTED]');
    expect(meta.pin).toBe('[REDACTED]');
    expect(meta.accessToken).toBe('[REDACTED]');
    expect(meta.refreshToken).toBe('[REDACTED]');
    expect(meta.phone).toBe('+********3210');
    expect((meta.nested as Record<string, unknown>).mobile).toBe('******3210');
    expect((meta.nested as Record<string, unknown>).rawPhoneInTextField).toBe('+********6789');
    expect((meta.nested as Record<string, unknown>).embeddedJwt).toBe('[REDACTED]');
  });

  it('records all required actions and serves GET /audit-logs to Owner only with pagination and filters', async () => {
    const { tokens: ownerTokens, phone: ownerPhone } = await signupOwner(
      'Audit Full Kitchen',
      'Owner Audit',
    );
    const tenantId = ownerTokens.user.tenantId;

    // 1. Login failure (wrong OTP) + Login success (OTP) + Logout
    await request(app.getHttpServer())
      .post('/auth/login/request')
      .send({ phone: ownerPhone })
      .expect(200);
    const loginOtp = otpSender.getOtp(ownerPhone);
    const wrongOtp = loginOtp === '000000' ? '111111' : '000000';

    await request(app.getHttpServer())
      .post('/auth/login/verify')
      .send({ phone: ownerPhone, otp: wrongOtp })
      .expect(401);

    const loginRes = await request(app.getHttpServer())
      .post('/auth/login/verify')
      .send({ phone: ownerPhone, otp: loginOtp })
      .expect(200);
    const loggedInTokens = loginRes.body as AuthTokensResponse;

    await request(app.getHttpServer())
      .post('/auth/logout')
      .send({ refreshToken: loggedInTokens.refreshToken })
      .expect(200);

    // 2. Outlet create, update, archive
    const outlet = (
      await request(app.getHttpServer())
        .post('/outlets')
        .set('Authorization', `Bearer ${ownerTokens.accessToken}`)
        .send({ name: 'Audit Outlet', businessType: 'RESTAURANT' })
        .expect(201)
    ).body as Outlet;

    await request(app.getHttpServer())
      .patch(`/outlets/${outlet.id}`)
      .set('Authorization', `Bearer ${ownerTokens.accessToken}`)
      .send({ name: 'Audit Outlet Renamed' })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/outlets/${outlet.id}/archive`)
      .set('Authorization', `Bearer ${ownerTokens.accessToken}`)
      .expect(200);

    // Create a second active outlet for PIN login
    const activeOutlet = (
      await request(app.getHttpServer())
        .post('/outlets')
        .set('Authorization', `Bearer ${ownerTokens.accessToken}`)
        .send({ name: 'Active Outlet', businessType: 'CLOUD_KITCHEN' })
        .expect(201)
    ).body as Outlet;

    // 3. Staff create, role change, PIN reset, archive
    const cashierRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId, name: 'Cashier' },
    });
    const waiterRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId, name: 'Waiter' },
    });
    const managerRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId, name: 'Manager' },
    });

    const staffPhone = nextPhone();
    const staff = (
      await request(app.getHttpServer())
        .post('/staff')
        .set('Authorization', `Bearer ${ownerTokens.accessToken}`)
        .send({
          name: 'Audit Staff',
          phone: staffPhone,
          username: `audit_staff_${randomUUID().slice(0, 6)}`,
          roleId: cashierRole.id,
          outletIds: [activeOutlet.id],
        })
        .expect(201)
    ).body as StaffMemberResponse;

    await request(app.getHttpServer())
      .patch(`/staff/${staff.id}`)
      .set('Authorization', `Bearer ${ownerTokens.accessToken}`)
      .send({ roleId: waiterRole.id })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/staff/${staff.id}/pin`)
      .set('Authorization', `Bearer ${ownerTokens.accessToken}`)
      .send({ pin: '1234' })
      .expect(200);

    // PIN login failure + PIN login success
    await request(app.getHttpServer())
      .post('/auth/pin-login')
      .send({ outletCode: activeOutlet.code, username: staff.username, pin: '9999' })
      .expect(401);

    await request(app.getHttpServer())
      .post('/auth/pin-login')
      .send({ outletCode: activeOutlet.code, username: staff.username, pin: '1234' })
      .expect(200);

    // Archive staff
    await request(app.getHttpServer())
      .post(`/staff/${staff.id}/archive`)
      .set('Authorization', `Bearer ${ownerTokens.accessToken}`)
      .expect(200);

    // 4. Permission denied (403) — Manager & Waiter cannot access GET /audit-logs (settings.manage)
    const manager = (
      await request(app.getHttpServer())
        .post('/staff')
        .set('Authorization', `Bearer ${ownerTokens.accessToken}`)
        .send({
          name: 'Audit Manager',
          username: `audit_mgr_${randomUUID().slice(0, 6)}`,
          roleId: managerRole.id,
          outletIds: [activeOutlet.id],
        })
        .expect(201)
    ).body as StaffMemberResponse;

    const managerToken = await jwtService.signAsync({
      sub: manager.id,
      userId: manager.id,
      tenantId,
      role: 'Manager',
    });

    await request(app.getHttpServer())
      .get('/audit-logs')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(403);

    // Verify Owner can query GET /audit-logs and all required actions are present
    const allLogsRes = await request(app.getHttpServer())
      .get('/audit-logs?limit=100')
      .set('Authorization', `Bearer ${ownerTokens.accessToken}`)
      .expect(200);

    const allLogs = allLogsRes.body as PaginatedAuditLogsResponse;
    const actions = allLogs.items.map((item) => item.action);

    expect(actions).toContain('AUTH_SIGNUP');
    expect(actions).toContain('AUTH_LOGIN_FAILED');
    expect(actions).toContain('AUTH_LOGIN_SUCCESS');
    expect(actions).toContain('AUTH_LOGOUT');
    expect(actions).toContain('OUTLET_CREATED');
    expect(actions).toContain('OUTLET_UPDATED');
    expect(actions).toContain('OUTLET_ARCHIVED');
    expect(actions).toContain('STAFF_CREATED');
    expect(actions).toContain('STAFF_ROLE_CHANGED');
    expect(actions).toContain('STAFF_PIN_SET');
    expect(actions).toContain('AUTH_PIN_LOGIN_FAILED');
    expect(actions).toContain('AUTH_PIN_LOGIN_SUCCESS');
    expect(actions).toContain('STAFF_ARCHIVED');
    expect(actions).toContain('PERMISSION_DENIED');

    // Ensure full phone numbers, OTPs, and PINs never appear in any audit log metadata
    const serializedAll = JSON.stringify(allLogs.items.map((i) => i.metadata));
    expect(serializedAll).not.toContain(ownerPhone);
    expect(serializedAll).not.toContain(staffPhone);
    expect(serializedAll).not.toContain(loginOtp);
    expect(serializedAll).not.toContain('1234');
    expect(serializedAll).not.toContain('9999');

    // Test pagination
    const page1Res = await request(app.getHttpServer())
      .get('/audit-logs?page=1&limit=5')
      .set('Authorization', `Bearer ${ownerTokens.accessToken}`)
      .expect(200);
    const page2Res = await request(app.getHttpServer())
      .get('/audit-logs?page=2&limit=5')
      .set('Authorization', `Bearer ${ownerTokens.accessToken}`)
      .expect(200);

    const page1 = page1Res.body as PaginatedAuditLogsResponse;
    const page2 = page2Res.body as PaginatedAuditLogsResponse;
    expect(page1.items).toHaveLength(5);
    expect(page2.items).toHaveLength(5);
    expect(page1.total).toBe(allLogs.total);
    expect(page1.totalPages).toBe(Math.ceil(allLogs.total / 5));
    expect(page1.items.some((i) => page2.items.some((j) => j.id === i.id))).toBe(false);

    // Test filter by action
    const filteredActionRes = await request(app.getHttpServer())
      .get('/audit-logs?action=PERMISSION_DENIED')
      .set('Authorization', `Bearer ${ownerTokens.accessToken}`)
      .expect(200);
    const filteredAction = filteredActionRes.body as PaginatedAuditLogsResponse;
    expect(filteredAction.items.length).toBeGreaterThanOrEqual(1);
    expect(filteredAction.items.every((i) => i.action === 'PERMISSION_DENIED')).toBe(true);

    // Test filter by userId
    const filteredUserRes = await request(app.getHttpServer())
      .get(`/audit-logs?userId=${manager.id}`)
      .set('Authorization', `Bearer ${ownerTokens.accessToken}`)
      .expect(200);
    const filteredUser = filteredUserRes.body as PaginatedAuditLogsResponse;
    expect(filteredUser.items.length).toBeGreaterThanOrEqual(1);
    expect(filteredUser.items.every((i) => i.userId === manager.id)).toBe(true);

    // Test date range filter
    const futureFrom = new Date(Date.now() + 60_000).toISOString();
    const emptyFutureRes = await request(app.getHttpServer())
      .get(`/audit-logs?from=${encodeURIComponent(futureFrom)}`)
      .set('Authorization', `Bearer ${ownerTokens.accessToken}`)
      .expect(200);
    expect((emptyFutureRes.body as PaginatedAuditLogsResponse).items).toHaveLength(0);

    const pastFrom = new Date(Date.now() - 60_000).toISOString();
    const presentTo = new Date(Date.now() + 60_000).toISOString();
    const rangeRes = await request(app.getHttpServer())
      .get(
        `/audit-logs?from=${encodeURIComponent(pastFrom)}&to=${encodeURIComponent(presentTo)}`,
      )
      .set('Authorization', `Bearer ${ownerTokens.accessToken}`)
      .expect(200);
    expect((rangeRes.body as PaginatedAuditLogsResponse).total).toBe(allLogs.total);

    // Test cross-tenant isolation on GET /audit-logs
    const { tokens: otherOwner } = await signupOwner('Other Tenant', 'Other Owner');
    const otherLogsRes = await request(app.getHttpServer())
      .get('/audit-logs?limit=100')
      .set('Authorization', `Bearer ${otherOwner.accessToken}`)
      .expect(200);
    const otherLogs = otherLogsRes.body as PaginatedAuditLogsResponse;
    expect(otherLogs.items.every((i) => i.tenantId === otherOwner.user.tenantId)).toBe(true);
    expect(otherLogs.items.some((i) => i.tenantId === tenantId)).toBe(false);
  });
});
