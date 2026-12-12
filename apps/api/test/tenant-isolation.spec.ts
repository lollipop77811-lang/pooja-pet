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
    await owner.outboxEvent.deleteMany({ where: { tenantId } });
    await owner.stockCountLine.deleteMany({ where: { tenantId } });
    await owner.stockCount.deleteMany({ where: { tenantId } });
    await owner.recipeLine.deleteMany({ where: { tenantId } });
    await owner.recipe.deleteMany({ where: { tenantId } });
    await owner.stockBalance.deleteMany({ where: { tenantId } });
    await owner.stockMovement.deleteMany({ where: { tenantId } });
    await owner.purchaseLine.deleteMany({ where: { tenantId } });
    await owner.purchase.deleteMany({ where: { tenantId } });
    await owner.supplier.deleteMany({ where: { tenantId } });
    await owner.ingredientOutlet.deleteMany({ where: { tenantId } });
    await owner.ingredientUnit.deleteMany({ where: { tenantId } });
    await owner.ingredient.deleteMany({ where: { tenantId } });
    await owner.printJob.deleteMany({ where: { tenantId } });
    await owner.printDevice.deleteMany({ where: { tenantId } });
    await owner.printer.deleteMany({ where: { tenantId } });
    await owner.creditNote.deleteMany({ where: { tenantId } });
    await owner.invoice.deleteMany({ where: { tenantId } });
    await owner.invoiceSequence.deleteMany({ where: { tenantId } });
    await owner.orderSequence.deleteMany({ where: { tenantId } });
    await owner.payment.deleteMany({ where: { tenantId } });
    await owner.orderItem.deleteMany({ where: { tenantId } });
    await owner.approval.deleteMany({ where: { tenantId } });
    await owner.posOrder.deleteMany({ where: { tenantId } });
    await owner.diningTable.deleteMany({ where: { tenantId } });
    await owner.diningArea.deleteMany({ where: { tenantId } });
    await owner.itemOutletAvailability.deleteMany({ where: { tenantId } });
    await owner.itemAddonGroup.deleteMany({ where: { tenantId } });
    await owner.addon.deleteMany({ where: { tenantId } });
    await owner.addonGroup.deleteMany({ where: { tenantId } });
    await owner.channelPrice.deleteMany({ where: { tenantId } });
    await owner.variant.deleteMany({ where: { tenantId } });
    await owner.menuItem.deleteMany({ where: { tenantId } });
    await owner.menuCategory.deleteMany({ where: { tenantId } });
    await owner.taxRule.deleteMany({ where: { tenantId } });
    await owner.salesChannel.deleteMany({ where: { tenantId } });
    await owner.userOutlet.deleteMany({ where: { tenantId } });
    await owner.refreshToken.deleteMany({ where: { tenantId } });
    await owner.auditLog.deleteMany({ where: { tenantId } });
    await owner.importJob.deleteMany({ where: { tenantId } });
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

      // We expect all 31 tenant tables (7 Stage 1 + 10 Stage 2 menu tables + import_job + 10 Stage 3 order/billing tables + 3 printing tables)
      const expectedTables = [
        'account_closure_request',
        'activation_event',
        'addon',
        'addon_group',
        'app_user',
        'approval',
        'attendance',
        'audit_log',
        'cash_movement',
        'channel_price',
        'credit_note',
        'data_export_job',
        'day_session',
        'dining_area',
        'dining_table',
        'holiday',
        'import_job',
        'ingredient',
        'ingredient_outlet',
        'ingredient_unit',
        'invoice',
        'invoice_sequence',
        'item_addon_group',
        'item_outlet_availability',
        'kitchen_station',
        'kot',
        'kot_item',
        'kot_sequence',
        'leave_record',
        'leave_type',
        'menu_category',
        'menu_item',
        'menu_snapshot',
        'order_item',
        'order_sequence',
        'outbox_event',
        'outlet',
        'payment',
        'pilot_feedback',
        'platform_invoice',
        'pos_device',
        'pos_order',
        'print_device',
        'print_job',
        'printer',
        'purchase',
        'purchase_line',
        'recipe',
        'recipe_line',
        'refresh_token',
        'role',
        'roster',
        'salary_advance',
        'salary_advance_recovery',
        'salary_line',
        'salary_sheet',
        'salary_structure',
        'sales_channel',
        'shift',
        'station_printer',
        'station_route',
        'stock_balance',
        'stock_count',
        'stock_count_line',
        'stock_movement',
        'supplier',
        'support_ticket',
        'sync_review',
        'tax_rule',
        'tenant',
        'user_outlet',
        'variant',
      ];
      expect(tablesWithTenant.map((t) => t.table_name)).toEqual(expectedTables);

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

  describe('Menu Tables Isolation & Composite FKs', () => {
    interface MenuFixture {
      channelId: string;
      taxRuleId: string;
      categoryId: string;
      itemId: string;
      variantId: string;
      channelPriceId: string;
      addonGroupId: string;
      addonId: string;
      itemAddonGroupId: string;
      availabilityId: string;
    }

    let menuA: MenuFixture;
    let menuB: MenuFixture;

    async function seedMenuFixture(
      owner: PrismaMigrateService,
      tenantId: string,
      outletId: string,
      suffix: string,
    ): Promise<MenuFixture> {
      const channel = await owner.salesChannel.create({
        data: { tenantId, code: `DINE_IN_${suffix}`, name: `Dine-in ${suffix}`, sortOrder: 1 },
      });
      const taxRule = await owner.taxRule.create({
        data: { tenantId, name: `GST 5% ${suffix}`, rateBp: 500, isDefault: true },
      });
      const category = await owner.menuCategory.create({
        data: { tenantId, name: `Starters ${suffix}`, sortOrder: 1 },
      });
      const item = await owner.menuItem.create({
        data: {
          tenantId,
          categoryId: category.id,
          name: `Paneer Tikka ${suffix}`,
          foodType: 'VEG',
          taxRuleId: taxRule.id,
          sortOrder: 1,
        },
      });
      const variant = await owner.variant.create({
        data: { tenantId, itemId: item.id, name: 'Regular', pricePaise: 25000, sortOrder: 1 },
      });
      const channelPrice = await owner.channelPrice.create({
        data: { tenantId, variantId: variant.id, channelId: channel.id, pricePaise: 27500 },
      });
      const addonGroup = await owner.addonGroup.create({
        data: { tenantId, name: `Toppings ${suffix}`, minSelect: 0, maxSelect: 2 },
      });
      const addon = await owner.addon.create({
        data: {
          tenantId,
          groupId: addonGroup.id,
          name: `Extra Cheese ${suffix}`,
          pricePaise: 4000,
          foodType: 'VEG',
          sortOrder: 1,
        },
      });
      const itemAddonGroup = await owner.itemAddonGroup.create({
        data: { tenantId, itemId: item.id, groupId: addonGroup.id, sortOrder: 1 },
      });
      const availability = await owner.itemOutletAvailability.create({
        data: { tenantId, itemId: item.id, outletId, isAvailable: false },
      });

      return {
        channelId: channel.id,
        taxRuleId: taxRule.id,
        categoryId: category.id,
        itemId: item.id,
        variantId: variant.id,
        channelPriceId: channelPrice.id,
        addonGroupId: addonGroup.id,
        addonId: addon.id,
        itemAddonGroupId: itemAddonGroup.id,
        availabilityId: availability.id,
      };
    }

    beforeAll(async () => {
      menuA = await seedMenuFixture(ownerPrisma, tenantA.tenantId, tenantA.outletId, 'A');
      menuB = await seedMenuFixture(ownerPrisma, tenantB.tenantId, tenantB.outletId, 'B');
    });

    it('isolates all 10 menu tables by tenant and denies reads without tenant context', async () => {
      const noTenantCounts = await Promise.all([
        appPrisma.salesChannel.count(),
        appPrisma.taxRule.count(),
        appPrisma.menuCategory.count(),
        appPrisma.menuItem.count(),
        appPrisma.variant.count(),
        appPrisma.channelPrice.count(),
        appPrisma.addonGroup.count(),
        appPrisma.addon.count(),
        appPrisma.itemAddonGroup.count(),
        appPrisma.itemOutletAvailability.count(),
      ]);
      expect(noTenantCounts).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

      await appPrisma.withTenant(tenantA.tenantId, async (tx) => {
        expect((await tx.salesChannel.findMany()).map((r) => r.id)).toEqual([menuA.channelId]);
        expect((await tx.taxRule.findMany()).map((r) => r.id)).toEqual([menuA.taxRuleId]);
        expect((await tx.menuCategory.findMany()).map((r) => r.id)).toEqual([menuA.categoryId]);
        expect((await tx.menuItem.findMany()).map((r) => r.id)).toEqual([menuA.itemId]);
        expect((await tx.variant.findMany()).map((r) => r.id)).toEqual([menuA.variantId]);
        expect((await tx.channelPrice.findMany()).map((r) => r.id)).toEqual([menuA.channelPriceId]);
        expect((await tx.addonGroup.findMany()).map((r) => r.id)).toEqual([menuA.addonGroupId]);
        expect((await tx.addon.findMany()).map((r) => r.id)).toEqual([menuA.addonId]);
        expect((await tx.itemAddonGroup.findMany()).map((r) => r.id)).toEqual([menuA.itemAddonGroupId]);
        expect((await tx.itemOutletAvailability.findMany()).map((r) => r.id)).toEqual([menuA.availabilityId]);
      });
    });

    it('blocks cross-tenant inserts and updates on menu tables via RLS', async () => {
      await expect(
        appPrisma.withTenant(tenantA.tenantId, async (tx) => {
          return tx.menuCategory.create({
            data: { tenantId: tenantB.tenantId, name: 'Hacked Category', sortOrder: 99 },
          });
        }),
      ).rejects.toThrow();

      await appPrisma.withTenant(tenantA.tenantId, async (tx) => {
        const updated = await tx.menuItem.updateMany({
          where: { id: menuB.itemId },
          data: { name: 'Tampered' },
        });
        expect(updated.count).toBe(0);
      });
    });

    it('rejects cross-tenant composite foreign key references even for owner role', async () => {
      // Tenant A menu_item referencing Tenant B category_id
      await expect(
        ownerPrisma.menuItem.create({
          data: {
            tenantId: tenantA.tenantId,
            categoryId: menuB.categoryId,
            name: 'Cross-tenant Item',
            foodType: 'VEG',
            taxRuleId: menuA.taxRuleId,
            sortOrder: 2,
          },
        }),
      ).rejects.toThrow();

      // Tenant A menu_item referencing Tenant B tax_rule_id
      await expect(
        ownerPrisma.menuItem.create({
          data: {
            tenantId: tenantA.tenantId,
            categoryId: menuA.categoryId,
            name: 'Cross-tenant Tax Item',
            foodType: 'VEG',
            taxRuleId: menuB.taxRuleId,
            sortOrder: 3,
          },
        }),
      ).rejects.toThrow();

      // Tenant A item_outlet_availability referencing Tenant B outlet_id
      await expect(
        ownerPrisma.itemOutletAvailability.create({
          data: {
            tenantId: tenantA.tenantId,
            itemId: menuA.itemId,
            outletId: tenantB.outletId,
            isAvailable: false,
          },
        }),
      ).rejects.toThrow();
    });
  });

  describe('Orders & Billing Tables Isolation & Composite FKs', () => {
    interface OrdersFixture {
      channelId: string;
      taxRuleId: string;
      categoryId: string;
      menuItemId: string;
      variantId: string;
      diningAreaId: string;
      diningTableId: string;
      orderId: string;
      approvalId: string;
      orderItemId: string;
      paymentId: string;
      invoiceId: string;
      invoiceSequenceId: string;
      creditNoteId: string;
      orderSequenceId: string;
    }

    let ordersA: OrdersFixture;
    let ordersB: OrdersFixture;

    async function seedOrdersFixture(t: TenantFixture, suffix: string): Promise<OrdersFixture> {
      const channelId = randomUUID();
      const taxRuleId = randomUUID();
      const categoryId = randomUUID();
      const menuItemId = randomUUID();
      const variantId = randomUUID();
      const diningAreaId = randomUUID();
      const diningTableId = randomUUID();
      const orderId = randomUUID();
      const approvalId = randomUUID();
      const orderItemId = randomUUID();
      const paymentId = randomUUID();
      const invoiceId = randomUUID();
      const invoiceSequenceId = randomUUID();
      const creditNoteId = randomUUID();
      const orderSequenceId = randomUUID();
      const businessDate = '2026-12-02';

      await ownerPrisma.salesChannel.create({
        data: { id: channelId, tenantId: t.tenantId, code: `DINE_IN_${suffix}`, name: `Dine In ${suffix}`, sortOrder: 1 },
      });
      await ownerPrisma.taxRule.create({
        data: { id: taxRuleId, tenantId: t.tenantId, name: `GST 5 ${suffix}`, rateBp: 500, isDefault: true },
      });
      await ownerPrisma.menuCategory.create({
        data: { id: categoryId, tenantId: t.tenantId, name: `Mains ${suffix}`, sortOrder: 1 },
      });
      await ownerPrisma.menuItem.create({
        data: {
          id: menuItemId,
          tenantId: t.tenantId,
          categoryId,
          name: `Paneer Tikka ${suffix}`,
          foodType: 'VEG',
          taxRuleId,
          sortOrder: 1,
        },
      });
      await ownerPrisma.variant.create({
        data: { id: variantId, tenantId: t.tenantId, itemId: menuItemId, name: 'Full', pricePaise: 25000, sortOrder: 1 },
      });

      await ownerPrisma.diningArea.create({
        data: { id: diningAreaId, tenantId: t.tenantId, outletId: t.outletId, name: `Hall ${suffix}`, sortOrder: 1 },
      });
      await ownerPrisma.diningTable.create({
        data: {
          id: diningTableId,
          tenantId: t.tenantId,
          outletId: t.outletId,
          areaId: diningAreaId,
          name: `T1-${suffix}`,
          seats: 4,
          sortOrder: 1,
        },
      });
      await ownerPrisma.posOrder.create({
        data: {
          id: orderId,
          tenantId: t.tenantId,
          outletId: t.outletId,
          clientId: randomUUID(),
          orderNumber: 1,
          businessDate,
          orderType: 'DINE_IN',
          channelId,
          tableId: diningTableId,
          pricesIncludeGst: false,
          gstScheme: 'REGULAR',
          totals: { grandTotalPaise: 26250 },
          createdBy: t.userId,
        },
      });
      await ownerPrisma.approval.create({
        data: {
          id: approvalId,
          tenantId: t.tenantId,
          outletId: t.outletId,
          action: 'VOID_ITEM',
          orderId,
          approvedBy: t.userId,
          requestedBy: t.userId,
          expiresAt: new Date(Date.now() + 3600_000),
        },
      });
      await ownerPrisma.orderItem.create({
        data: {
          id: orderItemId,
          tenantId: t.tenantId,
          outletId: t.outletId,
          orderId,
          businessDate: '2026-12-02',
          clientId: randomUUID(),
          menuItemId,
          variantId,
          itemName: `Paneer Tikka ${suffix}`,
          variantName: 'Full',
          unitPricePaise: 25000,
          qty: 1,
          taxRateBp: 500,
          approvalId,
        },
      });
      await ownerPrisma.payment.create({
        data: {
          id: paymentId,
          tenantId: t.tenantId,
          outletId: t.outletId,
          orderId,
          businessDate: '2026-12-02',
          clientId: randomUUID(),
          method: 'CASH',
          amountPaise: 26250,
          tenderedPaise: 30000,
          changePaise: 3750,
          receivedBy: t.userId,
        },
      });
      await ownerPrisma.invoice.create({
        data: {
          id: invoiceId,
          tenantId: t.tenantId,
          outletId: t.outletId,
          orderId,
          businessDate: '2026-12-02',
          documentType: 'TAX_INVOICE',
          series: 'INV',
          financialYear: '2026-27',
          sequenceNo: 1,
          invoiceNumber: `INV26-${suffix}01`.slice(0, 16),
          totals: { grandTotalPaise: 26250 },
          sellerSnapshot: { legalName: `Tenant ${suffix}` },
        },
      });
      await ownerPrisma.invoiceSequence.create({
        data: {
          id: invoiceSequenceId,
          tenantId: t.tenantId,
          outletId: t.outletId,
          series: 'INV',
          financialYear: '2026-27',
          nextNo: 2,
        },
      });
      await ownerPrisma.creditNote.create({
        data: {
          id: creditNoteId,
          tenantId: t.tenantId,
          outletId: t.outletId,
          invoiceId,
          businessDate: '2026-12-02',
          number: `CN26-${suffix}01`,
          financialYear: '2026-27',
          reason: 'Customer cancellation',
          lines: [],
          totals: { grandTotalPaise: 26250 },
          refundMethod: 'CASH',
          approvalId,
          createdBy: t.userId,
        },
      });
      await ownerPrisma.orderSequence.create({
        data: {
          id: orderSequenceId,
          tenantId: t.tenantId,
          outletId: t.outletId,
          businessDate,
          nextNo: 2,
        },
      });

      return {
        channelId,
        taxRuleId,
        categoryId,
        menuItemId,
        variantId,
        diningAreaId,
        diningTableId,
        orderId,
        approvalId,
        orderItemId,
        paymentId,
        invoiceId,
        invoiceSequenceId,
        creditNoteId,
        orderSequenceId,
      };
    }

    beforeAll(async () => {
      ordersA = await seedOrdersFixture(tenantA, 'OA');
      ordersB = await seedOrdersFixture(tenantB, 'OB');
    });

    it('isolates all 10 orders & billing tables by tenant and denies reads without tenant context', async () => {
      const noTenantCounts = await Promise.all([
        appPrisma.diningArea.count(),
        appPrisma.diningTable.count(),
        appPrisma.posOrder.count(),
        appPrisma.orderItem.count(),
        appPrisma.payment.count(),
        appPrisma.invoice.count(),
        appPrisma.invoiceSequence.count(),
        appPrisma.creditNote.count(),
        appPrisma.approval.count(),
        appPrisma.orderSequence.count(),
      ]);
      expect(noTenantCounts).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

      await appPrisma.withTenant(tenantA.tenantId, async (tx) => {
        expect((await tx.diningArea.findMany()).map((r) => r.id)).toEqual([ordersA.diningAreaId]);
        expect((await tx.diningTable.findMany()).map((r) => r.id)).toEqual([ordersA.diningTableId]);
        expect((await tx.posOrder.findMany()).map((r) => r.id)).toEqual([ordersA.orderId]);
        expect((await tx.orderItem.findMany()).map((r) => r.id)).toEqual([ordersA.orderItemId]);
        expect((await tx.payment.findMany()).map((r) => r.id)).toEqual([ordersA.paymentId]);
        expect((await tx.invoice.findMany()).map((r) => r.id)).toEqual([ordersA.invoiceId]);
        expect((await tx.invoiceSequence.findMany()).map((r) => r.id)).toEqual([ordersA.invoiceSequenceId]);
        expect((await tx.creditNote.findMany()).map((r) => r.id)).toEqual([ordersA.creditNoteId]);
        expect((await tx.approval.findMany()).map((r) => r.id)).toEqual([ordersA.approvalId]);
        expect((await tx.orderSequence.findMany()).map((r) => r.id)).toEqual([ordersA.orderSequenceId]);
      });
    });

    it('blocks cross-tenant inserts and updates on orders & billing tables via RLS', async () => {
      await expect(
        appPrisma.withTenant(tenantA.tenantId, async (tx) => {
          return tx.diningArea.create({
            data: { tenantId: tenantB.tenantId, outletId: tenantB.outletId, name: 'Hacked Area', sortOrder: 99 },
          });
        }),
      ).rejects.toThrow();

      await appPrisma.withTenant(tenantA.tenantId, async (tx) => {
        const updated = await tx.posOrder.updateMany({
          where: { id: ordersB.orderId },
          data: { notes: 'Tampered' },
        });
        expect(updated.count).toBe(0);
      });
    });

    it('rejects cross-tenant composite foreign key references on orders & billing tables even for owner role', async () => {
      // Tenant A pos_order referencing Tenant B outlet_id
      await expect(
        ownerPrisma.posOrder.create({
          data: {
            tenantId: tenantA.tenantId,
            outletId: tenantB.outletId,
            clientId: randomUUID(),
            orderNumber: 99,
            businessDate: '2026-12-02',
            orderType: 'TAKEAWAY',
            channelId: ordersA.channelId,
            pricesIncludeGst: false,
            gstScheme: 'REGULAR',
            totals: {},
            createdBy: tenantA.userId,
          },
        }),
      ).rejects.toThrow();

      // Tenant A pos_order referencing Tenant B channel_id
      await expect(
        ownerPrisma.posOrder.create({
          data: {
            tenantId: tenantA.tenantId,
            outletId: tenantA.outletId,
            clientId: randomUUID(),
            orderNumber: 100,
            businessDate: '2026-12-02',
            orderType: 'TAKEAWAY',
            channelId: ordersB.channelId,
            pricesIncludeGst: false,
            gstScheme: 'REGULAR',
            totals: {},
            createdBy: tenantA.userId,
          },
        }),
      ).rejects.toThrow();

      // Tenant A invoice referencing Tenant B order_id
      await expect(
        ownerPrisma.invoice.create({
          data: {
            tenantId: tenantA.tenantId,
            outletId: tenantA.outletId,
            orderId: ordersB.orderId,
            documentType: 'TAX_INVOICE',
            series: 'INV',
            financialYear: '2026-27',
            sequenceNo: 99,
            invoiceNumber: 'INV26-X99',
            totals: {},
            sellerSnapshot: {},
          },
        }),
      ).rejects.toThrow();
    });

    describe('Stage 4 Kitchen Tables Tenant Isolation', () => {
      interface KitchenFixture {
        stationId: string;
        printerId: string;
        stationRouteId: string;
        stationPrinterId: string;
        kotId: string;
        kotItemId: string;
        kotSequenceId: string;
      }

      let kitchenA: KitchenFixture;
      let kitchenB: KitchenFixture;

      async function seedKitchenFixture(
        t: TenantFixture,
        orders: OrdersFixture,
        suffix: string,
      ): Promise<KitchenFixture> {
        const stationId = randomUUID();
        const printerId = randomUUID();
        const stationRouteId = randomUUID();
        const stationPrinterId = randomUUID();
        const kotId = randomUUID();
        const kotItemId = randomUUID();
        const kotSequenceId = randomUUID();
        const businessDate = '2026-12-04';

        await ownerPrisma.kitchenStation.create({
          data: {
            id: stationId,
            tenantId: t.tenantId,
            outletId: t.outletId,
            name: `Kitchen ${suffix}`,
            isDefault: true,
            sortOrder: 0,
          },
        });

        await ownerPrisma.printer.create({
          data: {
            id: printerId,
            tenantId: t.tenantId,
            outletId: t.outletId,
            name: `KOT Printer ${suffix}`,
            role: 'KOT',
            connection: 'LAN',
            host: '127.0.0.1',
            port: 9100,
          },
        });

        await ownerPrisma.stationRoute.create({
          data: {
            id: stationRouteId,
            tenantId: t.tenantId,
            outletId: t.outletId,
            stationId,
            categoryId: orders.categoryId,
          },
        });

        await ownerPrisma.stationPrinter.create({
          data: {
            id: stationPrinterId,
            tenantId: t.tenantId,
            stationId,
            printerId,
          },
        });

        await ownerPrisma.kot.create({
          data: {
            id: kotId,
            tenantId: t.tenantId,
            outletId: t.outletId,
            orderId: orders.orderId,
            stationId,
            kotNumber: 1,
            businessDate,
            kind: 'NEW',
            status: 'NEW',
            createdBy: t.userId,
          },
        });

        await ownerPrisma.kotItem.create({
          data: {
            id: kotItemId,
            tenantId: t.tenantId,
            kotId,
            orderItemId: orders.orderItemId,
            itemName: `Dish ${suffix}`,
            variantName: 'Regular',
            addons: [],
            qty: 1,
            status: 'NEW',
          },
        });

        await ownerPrisma.kotSequence.create({
          data: {
            id: kotSequenceId,
            tenantId: t.tenantId,
            outletId: t.outletId,
            businessDate,
            nextNo: 2,
          },
        });

        return {
          stationId,
          printerId,
          stationRouteId,
          stationPrinterId,
          kotId,
          kotItemId,
          kotSequenceId,
        };
      }

      beforeAll(async () => {
        kitchenA = await seedKitchenFixture(tenantA, ordersA, 'KA');
        kitchenB = await seedKitchenFixture(tenantB, ordersB, 'KB');
      });

      it('isolates all 6 kitchen tables by tenant and denies reads without tenant context', async () => {
        const noTenantCounts = await Promise.all([
          appPrisma.kitchenStation.count(),
          appPrisma.stationRoute.count(),
          appPrisma.stationPrinter.count(),
          appPrisma.kot.count(),
          appPrisma.kotItem.count(),
          appPrisma.kotSequence.count(),
        ]);
        expect(noTenantCounts).toEqual([0, 0, 0, 0, 0, 0]);

        await appPrisma.withTenant(tenantA.tenantId, async (tx) => {
          expect((await tx.kitchenStation.findMany()).map((r) => r.id)).toEqual([
            kitchenA.stationId,
          ]);
          expect((await tx.stationRoute.findMany()).map((r) => r.id)).toEqual([
            kitchenA.stationRouteId,
          ]);
          expect((await tx.stationPrinter.findMany()).map((r) => r.id)).toEqual([
            kitchenA.stationPrinterId,
          ]);
          expect((await tx.kot.findMany()).map((r) => r.id)).toEqual([kitchenA.kotId]);
          expect((await tx.kotItem.findMany()).map((r) => r.id)).toEqual([
            kitchenA.kotItemId,
          ]);
          expect((await tx.kotSequence.findMany()).map((r) => r.id)).toEqual([
            kitchenA.kotSequenceId,
          ]);
        });
      });

      it('blocks cross-tenant inserts and updates on kitchen tables via RLS', async () => {
        await expect(
          appPrisma.withTenant(tenantA.tenantId, async (tx) => {
            return tx.kitchenStation.create({
              data: {
                tenantId: tenantB.tenantId,
                outletId: tenantB.outletId,
                name: 'Hacked Station',
                isDefault: false,
                sortOrder: 9,
              },
            });
          }),
        ).rejects.toThrow();

        await appPrisma.withTenant(tenantA.tenantId, async (tx) => {
          const updated = await tx.kot.updateMany({
            where: { id: kitchenB.kotId },
            data: { status: 'READY' },
          });
          expect(updated.count).toBe(0);
        });
      });

      it('rejects cross-tenant composite foreign key references on kitchen tables even for owner role', async () => {
        // Tenant A station_route referencing Tenant B category_id
        await expect(
          ownerPrisma.stationRoute.create({
            data: {
              tenantId: tenantA.tenantId,
              outletId: tenantA.outletId,
              stationId: kitchenA.stationId,
              categoryId: ordersB.categoryId,
            },
          }),
        ).rejects.toThrow();

        // Tenant A station_printer referencing Tenant B printer_id
        await expect(
          ownerPrisma.stationPrinter.create({
            data: {
              tenantId: tenantA.tenantId,
              stationId: kitchenA.stationId,
              printerId: kitchenB.printerId,
            },
          }),
        ).rejects.toThrow();

        // Tenant A kot referencing Tenant B station_id
        await expect(
          ownerPrisma.kot.create({
            data: {
              tenantId: tenantA.tenantId,
              outletId: tenantA.outletId,
              orderId: ordersA.orderId,
              stationId: kitchenB.stationId,
              kotNumber: 99,
              businessDate: '2026-12-04',
              kind: 'NEW',
              status: 'NEW',
              createdBy: tenantA.userId,
            },
          }),
        ).rejects.toThrow();
      });
    });

    describe('Inventory Tables Isolation & Composite FKs', () => {
      interface InvFixture {
        ingredientId: string;
        unitId: string;
        supplierId: string;
        purchaseId: string;
        recipeId: string;
        stockCountId: string;
        outboxId: string;
      }

      let invA: InvFixture;
      let invB: InvFixture;

      async function seedInventoryFixture(
        t: TenantFixture,
        suffix: string,
      ): Promise<InvFixture> {
        const category = await ownerPrisma.menuCategory.create({
          data: { tenantId: t.tenantId, name: `CatInv ${suffix}`, sortOrder: 1 },
        });
        const taxRule = await ownerPrisma.taxRule.create({
          data: { tenantId: t.tenantId, name: `GSTInv ${suffix}`, rateBp: 500 },
        });
        const item = await ownerPrisma.menuItem.create({
          data: {
            tenantId: t.tenantId,
            categoryId: category.id,
            name: `ItemInv ${suffix}`,
            foodType: 'VEG',
            taxRuleId: taxRule.id,
          },
        });
        const variant = await ownerPrisma.variant.create({
          data: { tenantId: t.tenantId, itemId: item.id, name: 'Regular', pricePaise: 10_000 },
        });

        const ingredient = await ownerPrisma.ingredient.create({
          data: {
            tenantId: t.tenantId,
            name: `Flour ${suffix}`,
            baseUnit: 'G',
            category: 'Dry',
          },
        });
        const unit = await ownerPrisma.ingredientUnit.create({
          data: {
            tenantId: t.tenantId,
            ingredientId: ingredient.id,
            name: 'kg',
            factor: '1000.000',
          },
        });
        await ownerPrisma.ingredientOutlet.create({
          data: {
            tenantId: t.tenantId,
            ingredientId: ingredient.id,
            outletId: t.outletId,
            reorderLevel: '500.000',
          },
        });
        const supplier = await ownerPrisma.supplier.create({
          data: { tenantId: t.tenantId, name: `Supplier ${suffix}` },
        });
        const purchase = await ownerPrisma.purchase.create({
          data: {
            tenantId: t.tenantId,
            outletId: t.outletId,
            supplierId: supplier.id,
            invoiceNo: `PINV-${suffix}`,
            invoiceDate: '2026-12-07',
            businessDate: '2026-12-07',
            status: 'POSTED',
            totalPaise: 5000,
            createdBy: t.userId,
          },
        });
        await ownerPrisma.purchaseLine.create({
          data: {
            tenantId: t.tenantId,
            purchaseId: purchase.id,
            ingredientId: ingredient.id,
            unitId: unit.id,
            qty: '1.000',
            qtyBase: '1000.000',
            unitPricePaise: 5000,
            lineTotalPaise: 5000,
          },
        });
        await ownerPrisma.stockMovement.create({
          data: {
            tenantId: t.tenantId,
            outletId: t.outletId,
            ingredientId: ingredient.id,
            type: 'PURCHASE',
            qtyBase: '1000.000',
            unitCostPaise: '5.0000',
            valuePaise: 5000,
            referenceType: 'PURCHASE',
            referenceId: purchase.id,
            businessDate: '2026-12-07',
            createdBy: t.userId,
          },
        });
        await ownerPrisma.stockBalance.create({
          data: {
            tenantId: t.tenantId,
            outletId: t.outletId,
            ingredientId: ingredient.id,
            qtyBase: '1000.000',
            avgCostPaise: '5.0000',
            valuePaise: 5000,
          },
        });
        const recipe = await ownerPrisma.recipe.create({
          data: {
            tenantId: t.tenantId,
            variantId: variant.id,
            updatedBy: t.userId,
          },
        });
        await ownerPrisma.recipeLine.create({
          data: {
            tenantId: t.tenantId,
            recipeId: recipe.id,
            ingredientId: ingredient.id,
            qtyBase: '100.000',
          },
        });
        const stockCount = await ownerPrisma.stockCount.create({
          data: {
            tenantId: t.tenantId,
            outletId: t.outletId,
            businessDate: '2026-12-07',
            countedBy: t.userId,
          },
        });
        await ownerPrisma.stockCountLine.create({
          data: {
            tenantId: t.tenantId,
            stockCountId: stockCount.id,
            ingredientId: ingredient.id,
            systemQty: '1000.000',
            countedQty: '950.000',
            differenceQty: '-50.000',
          },
        });
        const outbox = await ownerPrisma.outboxEvent.create({
          data: {
            tenantId: t.tenantId,
            type: 'INVOICE_ISSUED',
            payload: { ok: true },
          },
        });

        return {
          ingredientId: ingredient.id,
          unitId: unit.id,
          supplierId: supplier.id,
          purchaseId: purchase.id,
          recipeId: recipe.id,
          stockCountId: stockCount.id,
          outboxId: outbox.id,
        };
      }

      beforeAll(async () => {
        invA = await seedInventoryFixture(tenantA, 'IA');
        invB = await seedInventoryFixture(tenantB, 'IB');
      });

      it('isolates all 13 inventory tables by tenant and denies reads without tenant context', async () => {
        await appPrisma.withTenant(tenantA.tenantId, async (tx) => {
          expect(await tx.ingredient.findMany()).toHaveLength(1);
          expect(await tx.ingredientUnit.findMany()).toHaveLength(1);
          expect(await tx.ingredientOutlet.findMany()).toHaveLength(1);
          expect(await tx.supplier.findMany()).toHaveLength(1);
          expect(await tx.purchase.findMany()).toHaveLength(1);
          expect(await tx.purchaseLine.findMany()).toHaveLength(1);
          expect(await tx.stockMovement.findMany()).toHaveLength(1);
          expect(await tx.stockBalance.findMany()).toHaveLength(1);
          expect(await tx.recipe.findMany()).toHaveLength(1);
          expect(await tx.recipeLine.findMany()).toHaveLength(1);
          expect(await tx.stockCount.findMany()).toHaveLength(1);
          expect(await tx.stockCountLine.findMany()).toHaveLength(1);
          expect(await tx.outboxEvent.findMany()).toHaveLength(1);
        });

        expect(await appPrisma.ingredient.findMany()).toHaveLength(0);
        expect(await appPrisma.stockBalance.findMany()).toHaveLength(0);
        expect(await appPrisma.outboxEvent.findMany()).toHaveLength(0);
      });

      it('blocks cross-tenant writes and composite FK references on inventory tables', async () => {
        await expect(
          appPrisma.withTenant(tenantA.tenantId, async (tx) => {
            await tx.supplier.create({
              data: { tenantId: tenantB.tenantId, name: 'Spoofed Supplier' },
            });
          }),
        ).rejects.toThrow();

        await appPrisma.withTenant(tenantA.tenantId, async (tx) => {
          const updated = await tx.ingredient.updateMany({
            where: { id: invB.ingredientId },
            data: { name: 'Hacked' },
          });
          expect(updated.count).toBe(0);
        });

        // Cross-tenant composite FK fails even for ownerPrisma
        await expect(
          ownerPrisma.purchaseLine.create({
            data: {
              tenantId: tenantA.tenantId,
              purchaseId: invA.purchaseId,
              ingredientId: invB.ingredientId,
              unitId: invA.unitId,
              qty: '1.000',
              qtyBase: '1000.000',
              unitPricePaise: 1000,
              lineTotalPaise: 1000,
            },
          }),
        ).rejects.toThrow();
      });
    });
  });
});
