import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'crypto';
import { PrismaService, withTenant } from '../src/prisma/prisma.service.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';

interface TenantFixture {
  tenantId: string;
  outletId: string;
  roleId: string;
  userId: string;
  userOutletId: string;
  refreshTokenId: string;
  auditLogId: string;
}

describe('Tenant Isolation & Row-Level Security Integration Tests', () => {
  let appPrisma: PrismaService;
  let ownerPrisma: PrismaMigrateService;

  let tenantA: TenantFixture;
  let tenantB: TenantFixture;
  let systemRoleId: string;

  /**
   * Helper that creates a complete fixture for a tenant:
   * tenant, outlet, role, app_user, user_outlet, refresh_token, and audit_log.
   */
  async function createTenantFixture(
    owner: PrismaMigrateService,
    prefix: string,
    code: string,
    phone: string,
  ): Promise<TenantFixture> {
    const tenantId = randomUUID();
    const outletId = randomUUID();
    const roleId = randomUUID();
    const userId = randomUUID();
    const userOutletId = randomUUID();
    const refreshTokenId = randomUUID();
    const auditLogId = randomUUID();

    // 1. Tenant
    await owner.tenant.create({
      data: {
        id: tenantId,
        name: `Tenant ${prefix}`,
        status: 'ACTIVE',
      },
    });

    // 2. Outlet
    await owner.outlet.create({
      data: {
        id: outletId,
        tenantId,
        name: `Outlet ${prefix}`,
        code,
        businessType: 'RESTAURANT',
        address: `${prefix} Street`,
      },
    });

    // 3. Custom Role
    await owner.role.create({
      data: {
        id: roleId,
        tenantId,
        name: `Manager ${prefix}`,
        isSystem: false,
      },
    });

    // 4. User
    await owner.appUser.create({
      data: {
        id: userId,
        tenantId,
        name: `User ${prefix}`,
        phone,
        username: `user_${prefix.toLowerCase()}`,
        roleId,
        status: 'ACTIVE',
      },
    });

    // 5. User-Outlet Mapping
    await owner.userOutlet.create({
      data: {
        id: userOutletId,
        userId,
        outletId,
        tenantId,
      },
    });

    // 6. Refresh Token
    await owner.refreshToken.create({
      data: {
        id: refreshTokenId,
        tenantId,
        userId,
        tokenHash: `token_hash_${prefix.toLowerCase()}_${randomUUID()}`,
        expiresAt: new Date(Date.now() + 86400000),
      },
    });

    // 7. Audit Log Row
    await owner.auditLog.create({
      data: {
        id: auditLogId,
        tenantId,
        userId,
        action: 'USER_LOGIN',
        entityType: 'app_user',
        entityId: userId,
        metadata: { loginMethod: 'OTP' },
        ip: '127.0.0.1',
      },
    });

    return {
      tenantId,
      outletId,
      roleId,
      userId,
      userOutletId,
      refreshTokenId,
      auditLogId,
    };
  }

  async function cleanupTenant(owner: PrismaMigrateService, tenantId: string) {
    await owner.userOutlet.deleteMany({ where: { tenantId } });
    await owner.refreshToken.deleteMany({ where: { tenantId } });
    await owner.auditLog.deleteMany({ where: { tenantId } });
    await owner.appUser.deleteMany({ where: { tenantId } });
    await owner.role.deleteMany({ where: { tenantId } });
    await owner.outlet.deleteMany({ where: { tenantId } });
    await owner.tenant.deleteMany({ where: { id: tenantId } });
  }

  beforeAll(async () => {
    appPrisma = new PrismaService();
    ownerPrisma = new PrismaMigrateService();
    await appPrisma.$connect();
    await ownerPrisma.$connect();

    // 1. Create global system role (tenant_id IS NULL)
    systemRoleId = randomUUID();
    await ownerPrisma.role.create({
      data: {
        id: systemRoleId,
        tenantId: null,
        name: `SYSTEM_ADMIN_${randomUUID().slice(0, 8)}`,
        isSystem: true,
      },
    });

    // 2. Setup Tenants A and B fixtures
    tenantA = await createTenantFixture(ownerPrisma, 'A', `OA${randomUUID().slice(0, 4)}`, '+919800000001');
    tenantB = await createTenantFixture(ownerPrisma, 'B', `OB${randomUUID().slice(0, 4)}`, '+919800000002');
  });

  afterAll(async () => {
    if (ownerPrisma) {
      if (tenantA) await cleanupTenant(ownerPrisma, tenantA.tenantId);
      if (tenantB) await cleanupTenant(ownerPrisma, tenantB.tenantId);
      if (systemRoleId) {
        await ownerPrisma.role.deleteMany({ where: { id: systemRoleId } });
      }
      await ownerPrisma.$disconnect();
    }
    if (appPrisma) {
      await appPrisma.$disconnect();
    }
  });

  describe('Tenant Scoped Reads (withTenant)', () => {
    it('as tenant A, reading outlet/app_user/role/audit_log/refresh_token/user_outlet returns ONLY As rows', async () => {
      await withTenant(appPrisma, tenantA.tenantId, async (tx) => {
        // Outlet
        const outlets = await tx.outlet.findMany();
        expect(outlets.every((o) => o.tenantId === tenantA.tenantId)).toBe(true);
        expect(outlets.some((o) => o.id === tenantA.outletId)).toBe(true);
        expect(outlets.some((o) => o.id === tenantB.outletId)).toBe(false);

        // App User
        const users = await tx.appUser.findMany();
        expect(users.every((u) => u.tenantId === tenantA.tenantId)).toBe(true);
        expect(users.some((u) => u.id === tenantA.userId)).toBe(true);
        expect(users.some((u) => u.id === tenantB.userId)).toBe(false);

        // Role: returns Tenant A custom roles AND system roles (tenant_id IS NULL), but NEVER Tenant B roles
        const roles = await tx.role.findMany();
        expect(roles.some((r) => r.id === tenantA.roleId)).toBe(true);
        expect(roles.some((r) => r.id === tenantB.roleId)).toBe(false);
        expect(roles.some((r) => r.id === systemRoleId)).toBe(true);

        // Audit Log
        const auditLogs = await tx.auditLog.findMany();
        expect(auditLogs.every((a) => a.tenantId === tenantA.tenantId)).toBe(true);
        expect(auditLogs.some((a) => a.id === tenantA.auditLogId)).toBe(true);
        expect(auditLogs.some((a) => a.id === tenantB.auditLogId)).toBe(false);

        // Refresh Token
        const tokens = await tx.refreshToken.findMany();
        expect(tokens.every((t) => t.tenantId === tenantA.tenantId)).toBe(true);
        expect(tokens.some((t) => t.id === tenantA.refreshTokenId)).toBe(true);
        expect(tokens.some((t) => t.id === tenantB.refreshTokenId)).toBe(false);

        // User Outlet
        const userOutlets = await tx.userOutlet.findMany();
        expect(userOutlets.every((uo) => uo.tenantId === tenantA.tenantId)).toBe(true);
        expect(userOutlets.some((uo) => uo.id === tenantA.userOutletId)).toBe(true);
        expect(userOutlets.some((uo) => uo.id === tenantB.userOutletId)).toBe(false);
      });
    });
  });

  describe('Cross-Tenant Write Protections', () => {
    it('as tenant A, inserting a row with tenant_id = B fails due to RLS WITH CHECK', async () => {
      await withTenant(appPrisma, tenantA.tenantId, async (tx) => {
        // Attempting to insert an outlet owned by Tenant B
        await expect(
          tx.outlet.create({
            data: {
              id: randomUUID(),
              tenantId: tenantB.tenantId,
              name: 'Injected Outlet',
              code: `INJ${randomUUID().slice(0, 3)}`,
              businessType: 'HYBRID',
              address: 'Cross-tenant street',
            },
          }),
        ).rejects.toThrow();

        // Attempting to insert a user owned by Tenant B
        await expect(
          tx.appUser.create({
            data: {
              id: randomUUID(),
              tenantId: tenantB.tenantId,
              name: 'Injected User',
              phone: '+919999988888',
              username: `injected_${randomUUID().slice(0, 6)}`,
              roleId: tenantA.roleId,
              status: 'ACTIVE',
            },
          }),
        ).rejects.toThrow();
      });
    });

    it('as tenant A, updating or deleting Bs rows affects 0 rows', async () => {
      await withTenant(appPrisma, tenantA.tenantId, async (tx) => {
        // Attempting to update Tenant B's outlet
        const updateOutletRes = await tx.outlet.updateMany({
          where: { id: tenantB.outletId },
          data: { name: 'Compromised Name' },
        });
        expect(updateOutletRes.count).toBe(0);

        // Attempting to update Tenant B's user
        const updateUserRes = await tx.appUser.updateMany({
          where: { id: tenantB.userId },
          data: { name: 'Compromised User' },
        });
        expect(updateUserRes.count).toBe(0);

        // Attempting to delete Tenant B's refresh token
        const deleteTokenRes = await tx.refreshToken.deleteMany({
          where: { id: tenantB.refreshTokenId },
        });
        expect(deleteTokenRes.count).toBe(0);

        // Attempting to delete Tenant B's user_outlet
        const deleteUserOutletRes = await tx.userOutlet.deleteMany({
          where: { id: tenantB.userOutletId },
        });
        expect(deleteUserOutletRes.count).toBe(0);
      });

      // Verify with owner client that Tenant B's data was completely untouched
      const bOutlet = await ownerPrisma.outlet.findUnique({ where: { id: tenantB.outletId } });
      expect(bOutlet?.name).toBe('Outlet B');

      const bUser = await ownerPrisma.appUser.findUnique({ where: { id: tenantB.userId } });
      expect(bUser?.name).toBe('User B');
    });
  });

  describe('Zero-Tenant Default Deny', () => {
    it('with no tenant set, every tenant table returns 0 rows', async () => {
      // Direct query through app_user without withTenant
      expect(await appPrisma.tenant.findMany()).toHaveLength(0);
      expect(await appPrisma.outlet.findMany()).toHaveLength(0);
      expect(await appPrisma.appUser.findMany()).toHaveLength(0);
      expect(await appPrisma.userOutlet.findMany()).toHaveLength(0);
      expect(await appPrisma.auditLog.findMany()).toHaveLength(0);
      expect(await appPrisma.refreshToken.findMany()).toHaveLength(0);

      // System roles can be read, but 0 tenant-owned roles are returned
      const roles = await appPrisma.role.findMany();
      expect(roles.every((r) => r.tenantId === null)).toBe(true);
      expect(roles.some((r) => r.id === tenantA.roleId)).toBe(false);
      expect(roles.some((r) => r.id === tenantB.roleId)).toBe(false);
    });
  });

  describe('Audit Log Immutability', () => {
    it('audit_log rows cannot be updated by app_user', async () => {
      await withTenant(appPrisma, tenantA.tenantId, async (tx) => {
        // Updating audit_log fails with permission denied
        await expect(
          tx.$executeRaw`UPDATE audit_log SET action = 'ALTERED' WHERE id = ${tenantA.auditLogId}::uuid`,
        ).rejects.toThrow(/permission denied/i);
      });
    });

    it('audit_log rows cannot be deleted by app_user', async () => {
      await withTenant(appPrisma, tenantA.tenantId, async (tx) => {
        // Deleting audit_log fails with permission denied
        await expect(
          tx.$executeRaw`DELETE FROM audit_log WHERE id = ${tenantA.auditLogId}::uuid`,
        ).rejects.toThrow(/permission denied/i);
      });

      // Verify the audit log row was not modified
      const originalLog = await ownerPrisma.auditLog.findUnique({
        where: { id: tenantA.auditLogId },
      });
      expect(originalLog?.action).toBe('USER_LOGIN');
    });
  });

  describe('RLS Architectural Guard Test', () => {
    it('asserts RLS is enabled and forced on every table with a tenant_id column', async () => {
      // Query information_schema for all tables in public schema containing tenant_id (plus tenant root)
      const tablesWithTenant = await ownerPrisma.$queryRaw<Array<{ table_name: string }>>`
        SELECT DISTINCT table_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND (column_name = 'tenant_id' OR table_name = 'tenant')
        ORDER BY table_name;
      `;

      // We expect at least the 7 Stage 1 tables: tenant, outlet, app_user, role, user_outlet, audit_log, refresh_token
      expect(tablesWithTenant.length).toBeGreaterThanOrEqual(7);

      for (const { table_name } of tablesWithTenant) {
        const [status] = await ownerPrisma.$queryRaw<
          Array<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>
        >`
          SELECT c.relrowsecurity, c.relforcerowsecurity
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relname = ${table_name};
        `;

        expect(status, `Expected pg_class entry for table "${table_name}"`).toBeDefined();
        expect(
          status.relrowsecurity,
          `Guard Failure: Table "${table_name}" has a tenant_id column but lacks ROW LEVEL SECURITY (relrowsecurity = false)`,
        ).toBe(true);
        expect(
          status.relforcerowsecurity,
          `Guard Failure: Table "${table_name}" has a tenant_id column but lacks FORCE ROW LEVEL SECURITY (relforcerowsecurity = false)`,
        ).toBe(true);
      }
    });
  });
});
