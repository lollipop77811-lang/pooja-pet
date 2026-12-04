import { Controller, Get, INestApplication, ValidationPipe } from '@nestjs/common';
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
import { PermissionsCacheService } from '../src/auth/permissions-cache.service.js';
import { GLOBAL_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import type { MeResponse } from '../src/me/me.controller.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
import { PrismaService, withTenant } from '../src/prisma/prisma.service.js';
import { RedisService } from '../src/redis/redis.service.js';
import type { StaffMemberResponse } from '../src/staff/staff.service.js';

@Controller('test-unprotected')
class UndecoratedController {
  @Get('secret')
  getSecret(): { ok: boolean } {
    return { ok: true };
  }
}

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

describe('Roles, Permissions, /me & Staff Integration Tests', () => {
  let app: INestApplication<App>;
  let appPrisma: PrismaService;
  let ownerPrisma: PrismaMigrateService;
  let redis: RedisService;
  let jwtService: JwtService;
  let permissionsCache: PermissionsCacheService;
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

  async function signTokenForUser(userId: string, tenantId: string, role: string): Promise<string> {
    return jwtService.signAsync({
      sub: userId,
      userId,
      tenantId,
      role,
    });
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [UndecoratedController],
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
    permissionsCache = moduleRef.get(PermissionsCacheService);
  });

  beforeEach(async () => {
    const rlKeys = await redis.keys('ratelimit:otp:*');
    if (rlKeys.length > 0) await redis.del(...rlKeys);

    const permKeys = await redis.keys('perms:role:*');
    if (permKeys.length > 0) await redis.del(...permKeys);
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

  it('verifies all 12 global permissions and 6 system roles are seeded with exact permission mappings', async () => {
    const permissions = await ownerPrisma.permission.findMany();
    const permCodes = permissions.map((p) => p.code).sort();
    const expectedCodes = GLOBAL_PERMISSIONS.map((p) => p.code).sort();
    expect(permCodes).toEqual(expectedCodes);

    for (const [roleName, expectedPerms] of Object.entries(SYSTEM_ROLE_PERMISSIONS)) {
      const role = await ownerPrisma.role.findFirst({
        where: { tenantId: null, name: roleName, isSystem: true },
        include: { rolePermissions: { include: { permission: true } } },
      });
      expect(role, `System role "${roleName}" must be seeded`).toBeDefined();
      const actualPerms = role?.rolePermissions.map((rp) => rp.permission.code).sort();
      expect(actualPerms).toEqual([...expectedPerms].sort());
    }
  });

  it('rejects requests to an undecorated controller by default (default-deny)', async () => {
    const owner = await signupOwner('Default Deny Cafe', 'Owner');

    await request(app.getHttpServer())
      .get('/test-unprotected/secret')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(403);
  });

  it('caches role permissions in Redis and clears cache when role changes', async () => {
    const owner = await signupOwner('Cache Kitchen', 'Cache Owner');

    // Create a custom role in tenant
    const customRole = await ownerPrisma.role.create({
      data: {
        tenantId: owner.user.tenantId,
        name: 'Custom Staff',
        isSystem: false,
      },
    });
    const orderCreatePerm = await ownerPrisma.permission.findUniqueOrThrow({
      where: { code: 'order.create' },
    });
    const staffManagePerm = await ownerPrisma.permission.findUniqueOrThrow({
      where: { code: 'staff.manage' },
    });
    await ownerPrisma.rolePermission.create({
      data: { roleId: customRole.id, permissionId: orderCreatePerm.id },
    });

    const staffRes = await request(app.getHttpServer())
      .post('/staff')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        name: 'Cache Test Staff',
        username: `cache_staff_${randomUUID().slice(0, 6)}`,
        roleId: customRole.id,
        outletIds: [],
      })
      .expect(201);

    const staff = staffRes.body as StaffMemberResponse;
    const staffToken = await signTokenForUser(staff.id, owner.user.tenantId, 'Custom Staff');

    // Without staff.manage -> 403, and role permissions are now cached in Redis
    await request(app.getHttpServer())
      .get('/staff')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(403);

    const cachedRaw = await redis.get(`perms:role:${customRole.id}`);
    expect(cachedRaw).not.toBeNull();
    expect(JSON.parse(cachedRaw as string)).toEqual(['order.create']);

    // Add staff.manage permission to the custom role and clear role cache
    await ownerPrisma.rolePermission.create({
      data: { roleId: customRole.id, permissionId: staffManagePerm.id },
    });
    await permissionsCache.clearRoleCache(customRole.id);
    expect(await redis.get(`perms:role:${customRole.id}`)).toBeNull();

    // Now the staff member's request succeeds because fresh permissions were reloaded
    await request(app.getHttpServer())
      .get('/staff')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
  });

  it('GET /me returns user, role, permissions, and assigned outlets', async () => {
    const owner = await signupOwner('Me Endpoint Kitchen', 'Owner Me');

    const proPlan = await ownerPrisma.plan.create({
      data: {
        code: `me_pro_${randomUUID().slice(0, 6)}`,
        name: 'Me Pro',
        maxOutlets: 5,
        maxUsers: 20,
        modules: {},
        priceMonthlyPaise: 100000,
      },
    });
    createdPlanIds.push(proPlan.id);
    await ownerPrisma.tenant.update({
      where: { id: owner.user.tenantId },
      data: { planId: proPlan.id },
    });

    const o1 = (
      await request(app.getHttpServer())
        .post('/outlets')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ name: 'Outlet One', businessType: 'RESTAURANT' })
        .expect(201)
    ).body as Outlet;

    const o2 = (
      await request(app.getHttpServer())
        .post('/outlets')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ name: 'Outlet Two', businessType: 'CLOUD_KITCHEN' })
        .expect(201)
    ).body as Outlet;

    // Owner GET /me sees all 12 permissions and both outlets
    const ownerMeRes = await request(app.getHttpServer())
      .get('/me')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const ownerMe = ownerMeRes.body as MeResponse;
    expect(ownerMe.user.id).toBe(owner.user.id);
    expect(ownerMe.role.name).toBe('Owner');
    expect(ownerMe.permissions.sort()).toEqual([...SYSTEM_ROLE_PERMISSIONS.Owner].sort());
    expect(ownerMe.outlets.map((o) => o.id).sort()).toEqual([o1.id, o2.id].sort());

    // Create Cashier assigned only to Outlet One (no phone!)
    const cashierRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: owner.user.tenantId, name: 'Cashier' },
    });
    const cashierRes = await request(app.getHttpServer())
      .post('/staff')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        name: 'Counter Cashier',
        username: `cashier_${randomUUID().slice(0, 6)}`,
        roleId: cashierRole.id,
        outletIds: [o1.id],
      })
      .expect(201);

    const cashier = cashierRes.body as StaffMemberResponse;
    expect(cashier.phone).toBeNull();
    expect(cashier.outletIds).toEqual([o1.id]);

    const cashierToken = await signTokenForUser(cashier.id, owner.user.tenantId, 'Cashier');
    const cashierMeRes = await request(app.getHttpServer())
      .get('/me')
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(200);
    const cashierMe = cashierMeRes.body as MeResponse;
    expect(cashierMe.user.id).toBe(cashier.id);
    expect(cashierMe.role.name).toBe('Cashier');
    expect(cashierMe.permissions.sort()).toEqual([
      'discount.apply',
      'item.toggle',
      'order.create',
      'payment.collect',
    ]);
    expect(cashierMe.outlets).toHaveLength(1);
    expect(cashierMe.outlets[0].id).toBe(o1.id);
  });

  it('denies Cashier (403) on /staff and /outlets creation, while Owner can do everything', async () => {
    const owner = await signupOwner('RBAC Check Bistro', 'Owner RBAC');

    const outlet = (
      await request(app.getHttpServer())
        .post('/outlets')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ name: 'Main Branch', businessType: 'HYBRID' })
        .expect(201)
    ).body as Outlet;

    const cashierRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: owner.user.tenantId, name: 'Cashier' },
    });
    const waiterRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: owner.user.tenantId, name: 'Waiter' },
    });

    // Owner creates Cashier
    const cashier = (
      await request(app.getHttpServer())
        .post('/staff')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          name: 'Cashier User',
          username: `cashier_${randomUUID().slice(0, 6)}`,
          roleId: cashierRole.id,
          outletIds: [outlet.id],
        })
        .expect(201)
    ).body as StaffMemberResponse;

    const cashierToken = await signTokenForUser(cashier.id, owner.user.tenantId, 'Cashier');

    // Cashier gets 403 on all /staff endpoints and /outlets creation
    await request(app.getHttpServer())
      .get('/staff')
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post('/staff')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        name: 'Illegal Waiter',
        username: `illegal_${randomUUID().slice(0, 6)}`,
        roleId: waiterRole.id,
        outletIds: [outlet.id],
      })
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/staff/${cashier.id}`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ name: 'Self Edit' })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/staff/${cashier.id}/archive`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ name: 'Cashier Outlet', businessType: 'CLOUD_KITCHEN' })
      .expect(403);

    await request(app.getHttpServer())
      .get('/outlets')
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(403);

    // Owner can list staff, promote Cashier -> Waiter, and archive staff, with audit logs written
    const listRes = await request(app.getHttpServer())
      .get('/staff')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect((listRes.body as StaffMemberResponse[]).some((s) => s.id === cashier.id)).toBe(true);

    const updatedRes = await request(app.getHttpServer())
      .patch(`/staff/${cashier.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ roleId: waiterRole.id })
      .expect(200);
    expect((updatedRes.body as StaffMemberResponse).role.name).toBe('Waiter');

    const archivedRes = await request(app.getHttpServer())
      .post(`/staff/${cashier.id}/archive`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect((archivedRes.body as StaffMemberResponse).archivedAt).not.toBeNull();
    expect((archivedRes.body as StaffMemberResponse).status).toBe('DISABLED');

    // Archived staff is excluded from GET /staff
    const afterArchiveList = await request(app.getHttpServer())
      .get('/staff')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    expect((afterArchiveList.body as StaffMemberResponse[]).some((s) => s.id === cashier.id)).toBe(
      false,
    );

    // Verify audit logs for creation, role change, and archive
    await withTenant(appPrisma, owner.user.tenantId, async (tx) => {
      const logs = await tx.auditLog.findMany({
        where: { tenantId: owner.user.tenantId, entityId: cashier.id },
      });
      const actions = logs.map((l) => l.action);
      expect(actions).toContain('STAFF_CREATED');
      expect(actions).toContain('STAFF_ROLE_CHANGED');
      expect(actions).toContain('STAFF_ARCHIVED');
    });
  });

  it('prevents Manager from creating or editing an Owner, or assigning a role with more permissions than their own', async () => {
    const owner = await signupOwner('Hierarchy Kitchen', 'Top Owner');

    const ownerRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: owner.user.tenantId, name: 'Owner' },
    });
    const managerRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: owner.user.tenantId, name: 'Manager' },
    });
    const kitchenRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: owner.user.tenantId, name: 'Kitchen' },
    });

    // Create a custom role that has salary.view (Manager lacks salary.view)
    const payrollRole = await ownerPrisma.role.create({
      data: {
        tenantId: owner.user.tenantId,
        name: 'Payroll Viewer',
        isSystem: false,
      },
    });
    const salaryPerm = await ownerPrisma.permission.findUniqueOrThrow({
      where: { code: 'salary.view' },
    });
    await ownerPrisma.rolePermission.create({
      data: { roleId: payrollRole.id, permissionId: salaryPerm.id },
    });

    // Owner creates a Manager
    const manager = (
      await request(app.getHttpServer())
        .post('/staff')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          name: 'Floor Manager',
          phone: nextPhone(),
          username: `mgr_${randomUUID().slice(0, 6)}`,
          roleId: managerRole.id,
          outletIds: [],
        })
        .expect(201)
    ).body as StaffMemberResponse;

    const managerToken = await signTokenForUser(manager.id, owner.user.tenantId, 'Manager');

    // Manager CANNOT create an Owner (tenant Owner role OR global Owner role)
    await request(app.getHttpServer())
      .post('/staff')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        name: 'Rogue Owner',
        username: `rogue_${randomUUID().slice(0, 6)}`,
        roleId: ownerRole.id,
        outletIds: [],
      })
      .expect(403);

    const globalOwnerRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: null, name: 'Owner', isSystem: true },
    });
    await request(app.getHttpServer())
      .post('/staff')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        name: 'Rogue Global Owner',
        username: `rogue_global_${randomUUID().slice(0, 6)}`,
        roleId: globalOwnerRole.id,
        outletIds: [],
      })
      .expect(403);

    // Manager CANNOT edit or archive the Owner
    await request(app.getHttpServer())
      .patch(`/staff/${owner.user.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ name: 'Hacked Owner Name' })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/staff/${owner.user.id}/archive`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(403);

    // Manager CANNOT assign a role with salary.view (more permissions than Manager's own)
    await request(app.getHttpServer())
      .post('/staff')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        name: 'Overprivileged Staff',
        username: `overpriv_${randomUUID().slice(0, 6)}`,
        roleId: payrollRole.id,
        outletIds: [],
      })
      .expect(403);

    // Manager CAN create Kitchen staff and promote Kitchen -> Manager, but not -> Payroll Viewer
    const chef = (
      await request(app.getHttpServer())
        .post('/staff')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({
          name: 'Head Chef',
          username: `chef_${randomUUID().slice(0, 6)}`,
          roleId: kitchenRole.id,
          outletIds: [],
        })
        .expect(201)
    ).body as StaffMemberResponse;

    await request(app.getHttpServer())
      .patch(`/staff/${chef.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ roleId: payrollRole.id })
      .expect(403);
  });

  it('enforces permission and staff isolation across tenants', async () => {
    const ownerA = await signupOwner('Tenant A Dining', 'Owner A');
    const ownerB = await signupOwner('Tenant B Dining', 'Owner B');

    const cashierRoleA = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: ownerA.user.tenantId, name: 'Cashier' },
    });

    const customRoleA = await ownerPrisma.role.create({
      data: {
        tenantId: ownerA.user.tenantId,
        name: 'Tenant A Custom',
        isSystem: false,
      },
    });

    const outletA = (
      await request(app.getHttpServer())
        .post('/outlets')
        .set('Authorization', `Bearer ${ownerA.accessToken}`)
        .send({ name: 'Tenant A Outlet', businessType: 'RESTAURANT' })
        .expect(201)
    ).body as Outlet;

    const staffA = (
      await request(app.getHttpServer())
        .post('/staff')
        .set('Authorization', `Bearer ${ownerA.accessToken}`)
        .send({
          name: 'Staff A',
          username: `staff_a_${randomUUID().slice(0, 6)}`,
          roleId: cashierRoleA.id,
          outletIds: [outletA.id],
        })
        .expect(201)
    ).body as StaffMemberResponse;

    // Owner B (who HAS staff.manage in Tenant B) cannot read, edit, or archive Staff A
    const listB = await request(app.getHttpServer())
      .get('/staff')
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .expect(200);
    expect((listB.body as StaffMemberResponse[]).some((s) => s.id === staffA.id)).toBe(false);

    await request(app.getHttpServer())
      .patch(`/staff/${staffA.id}`)
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .send({ name: 'Cross Tenant Edit' })
      .expect(404);

    await request(app.getHttpServer())
      .post(`/staff/${staffA.id}/archive`)
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .expect(404);

    // Owner B cannot assign a role owned by Tenant A or attach Tenant A's outlet
    const cashierRoleB = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: ownerB.user.tenantId, name: 'Cashier' },
    });

    await request(app.getHttpServer())
      .post('/staff')
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .send({
        name: 'Cross Role Attempt',
        username: `cross_role_${randomUUID().slice(0, 6)}`,
        roleId: customRoleA.id,
        outletIds: [],
      })
      .expect(404);

    await request(app.getHttpServer())
      .post('/staff')
      .set('Authorization', `Bearer ${ownerB.accessToken}`)
      .send({
        name: 'Cross Outlet Attempt',
        username: `cross_outlet_${randomUUID().slice(0, 6)}`,
        roleId: cashierRoleB.id,
        outletIds: [outletA.id],
      })
      .expect(400);
  });
});
