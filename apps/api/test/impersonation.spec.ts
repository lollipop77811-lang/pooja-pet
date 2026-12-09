import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { SuperAdminRole, TenantStatus } from '@prisma/client';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SUPER_ADMIN_JWT_AUDIENCE, getSuperAdminJwtSecret } from '../src/admin/admin.types.js';
import { AppModule } from '../src/app.module.js';
import { SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';

describe('Support Impersonation Integration Tests', () => {
  let app: INestApplication<App>;
  let ownerPrisma: PrismaMigrateService;
  let jwtService: JwtService;

  let tenantId: string;
  let ownerId: string;
  let ownerToken: string;
  let supportAdminId: string;
  let fullAdminId: string;
  let supportToken: string;
  let fullAdminToken: string;

  function nextPhone(): string {
    return `+919${randomInt(100_000_000, 999_999_999)}`;
  }

  beforeAll(async () => {
    process.env.DISABLE_TRIAL_EXPIRY_JOB = 'true';
    process.env.DISABLE_SUBSCRIPTION_WORKER = 'true';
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

    const plan = await ownerPrisma.plan.upsert({
      where: { code: 'imp_test_plan' },
      create: {
        code: 'imp_test_plan',
        name: 'Imp Test Plan',
        maxOutlets: 5,
        maxUsersPerOutlet: 10,
        maxUsers: 50,
        modules: ['orders', 'kds', 'inventory', 'payroll', 'reports'],
        pricePerOutletPaise: 99_900,
        priceMonthlyPaise: 99_900,
      },
      update: {
        modules: ['orders', 'kds', 'inventory', 'payroll', 'reports'],
      },
    });

    const tenant = await ownerPrisma.tenant.create({
      data: {
        name: 'Impersonation Cafe',
        planId: plan.id,
        status: TenantStatus.ACTIVE,
      },
    });
    tenantId = tenant.id;

    const ownerRole = await ownerPrisma.role.create({
      data: { tenantId, name: 'Owner', isSystem: true },
    });
    for (const code of SYSTEM_ROLE_PERMISSIONS.Owner ?? []) {
      const perm = await ownerPrisma.permission.findUniqueOrThrow({ where: { code } });
      await ownerPrisma.rolePermission.create({
        data: { roleId: ownerRole.id, permissionId: perm.id },
      });
    }

    ownerId = randomUUID();
    await ownerPrisma.appUser.create({
      data: {
        id: ownerId,
        tenantId,
        name: 'Imp Owner',
        username: `imp_owner_${ownerId.slice(0, 8)}`,
        phone: nextPhone(),
        roleId: ownerRole.id,
        status: 'ACTIVE',
      },
    });
    ownerToken = jwtService.sign({
      userId: ownerId,
      tenantId,
      role: 'Owner',
      permissions: SYSTEM_ROLE_PERMISSIONS.Owner ?? [],
    });

    const supportAdmin = await ownerPrisma.superAdmin.create({
      data: {
        email: `imp_support_${randomUUID().slice(0, 8)}@example.com`,
        passwordHash: 'not-used',
        role: SuperAdminRole.SUPPORT,
      },
    });
    supportAdminId = supportAdmin.id;
    supportToken = await jwtService.signAsync(
      {
        sub: supportAdmin.id,
        adminId: supportAdmin.id,
        email: supportAdmin.email,
        role: SuperAdminRole.SUPPORT,
        tokenType: 'super_admin',
      },
      { secret: getSuperAdminJwtSecret(), audience: SUPER_ADMIN_JWT_AUDIENCE },
    );

    const fullAdmin = await ownerPrisma.superAdmin.create({
      data: {
        email: `imp_admin_${randomUUID().slice(0, 8)}@example.com`,
        passwordHash: 'not-used',
        role: SuperAdminRole.ADMIN,
      },
    });
    fullAdminId = fullAdmin.id;
    fullAdminToken = await jwtService.signAsync(
      {
        sub: fullAdmin.id,
        adminId: fullAdmin.id,
        email: fullAdmin.email,
        role: SuperAdminRole.ADMIN,
        tokenType: 'super_admin',
      },
      { secret: getSuperAdminJwtSecret(), audience: SUPER_ADMIN_JWT_AUDIENCE },
    );
  });

  afterAll(async () => {
    await ownerPrisma.adminAuditLog.deleteMany({
      where: { adminId: { in: [supportAdminId, fullAdminId] } },
    });
    await ownerPrisma.superAdmin.deleteMany({
      where: { id: { in: [supportAdminId, fullAdminId] } },
    });
    await ownerPrisma.tenant.delete({ where: { id: tenantId } }).catch(() => undefined);
    await app.close();
  });

  it('enforces READ_ONLY for SUPPORT, blocks writes, writes both audit logs, hides salary, and blocks admin API access', async () => {
    const reason = 'Investigate billing display issue';

    // 1. Customer token cannot impersonate
    await request(app.getHttpServer())
      .post(`/admin/tenants/${tenantId}/impersonate`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ reason, mode: 'READ_ONLY' })
      .expect(401);

    // 2. SUPPORT cannot use FULL mode
    await request(app.getHttpServer())
      .post(`/admin/tenants/${tenantId}/impersonate`)
      .set('Authorization', `Bearer ${supportToken}`)
      .send({ reason, mode: 'FULL' })
      .expect(403);

    // 3. SUPPORT starts READ_ONLY impersonation
    const roRes = await request(app.getHttpServer())
      .post(`/admin/tenants/${tenantId}/impersonate`)
      .set('Authorization', `Bearer ${supportToken}`)
      .send({ reason, mode: 'READ_ONLY' })
      .expect(201);
    const roBody = roRes.body as {
      accessToken: string;
      expiresAt: string;
      mode: string;
    };
    expect(roBody.mode).toBe('READ_ONLY');
    const roToken = roBody.accessToken;

    // 4. READ_ONLY allows GET /me (with impersonation metadata) and GET /outlets, but refuses writes
    const meRes = await request(app.getHttpServer())
      .get('/me')
      .set('Authorization', `Bearer ${roToken}`)
      .expect(200);
    expect((meRes.body as { impersonation: { mode: string; reason: string } }).impersonation.mode).toBe('READ_ONLY');
    expect((meRes.body as { impersonation: { reason: string } }).impersonation.reason).toBe(reason);

    const writeRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${roToken}`)
      .send({ name: 'Blocked Outlet', businessType: 'RESTAURANT' })
      .expect(403);
    expect((writeRes.body as { code: string }).code).toBe('IMPERSONATION_READ_ONLY');

    // 5. Impersonation token cannot reach Super Admin API or start another impersonation
    await request(app.getHttpServer())
      .get('/admin/dashboard')
      .set('Authorization', `Bearer ${roToken}`)
      .expect(401);
    await request(app.getHttpServer())
      .post(`/admin/tenants/${tenantId}/impersonate`)
      .set('Authorization', `Bearer ${roToken}`)
      .send({ reason: 'Nested', mode: 'READ_ONLY' })
      .expect(401);

    // 6. Both admin_audit_log and customer audit_log were written
    await new Promise((r) => setTimeout(r, 150));
    const [adminLogs, customerLogs] = await Promise.all([
      ownerPrisma.adminAuditLog.findMany({
        where: { adminId: supportAdminId, targetTenantId: tenantId },
      }),
      ownerPrisma.auditLog.findMany({
        where: { tenantId, action: { in: ['SUPPORT_SESSION_STARTED', 'SUPPORT_VIEWED_ACCOUNT'] } },
      }),
    ]);
    expect(adminLogs.some((l) => l.action === 'IMPERSONATION_STARTED')).toBe(true);
    expect(adminLogs.some((l) => l.action === 'IMPERSONATION_REQUEST')).toBe(true);
    expect(
      customerLogs.some(
        (l) =>
          (l.metadata as { message?: string } | null)?.message ===
          `Support viewed your account: ${reason}`,
      ),
    ).toBe(true);

    // 7. FULL mode by ADMIN still hides salary unless customer enables allowSupportSalaryView
    const fullRes = await request(app.getHttpServer())
      .post(`/admin/tenants/${tenantId}/impersonate`)
      .set('Authorization', `Bearer ${fullAdminToken}`)
      .send({ reason: 'Check payroll', mode: 'FULL' })
      .expect(201);
    const fullToken = (fullRes.body as { accessToken: string }).accessToken;

    await request(app.getHttpServer())
      .get('/salary-sheets')
      .set('Authorization', `Bearer ${fullToken}`)
      .expect(403);

    // Owner enables "Allow support to view salary"
    await request(app.getHttpServer())
      .patch('/me/support-settings')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ allowSupportSalaryView: true })
      .expect(200);

    await request(app.getHttpServer())
      .get('/salary-sheets')
      .set('Authorization', `Bearer ${fullToken}`)
      .expect(200);

    // 8. Expired impersonation token is rejected (401)
    const expiredToken = await jwtService.signAsync(
      {
        userId: ownerId,
        tenantId,
        role: 'Owner',
        permissions: [],
        impersonatedBy: fullAdminId,
        impersonationMode: 'READ_ONLY',
      },
      { secret: process.env.JWT_SECRET, expiresIn: '-10s' },
    );
    await request(app.getHttpServer())
      .get('/me')
      .set('Authorization', `Bearer ${expiredToken}`)
      .expect(401);
  });
});
