import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import type { MenuCategory, SalesChannel, TaxRule } from '@prisma/client';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { AuthTokensResponse } from '../src/auth/auth.service.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import { GLOBAL_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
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

describe('MenuSetup Module Integration Tests', () => {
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

  async function createStaffToken(
    tenantId: string,
    roleName: 'Manager' | 'Cashier' | 'Kitchen',
  ): Promise<string> {
    const role = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId, name: roleName },
    });
    const userId = randomUUID();
    await ownerPrisma.appUser.create({
      data: {
        id: userId,
        tenantId,
        name: `${roleName} User`,
        username: `${roleName.toLowerCase()}_${randomUUID().slice(0, 6)}`,
        phone: nextPhone(),
        roleId: role.id,
        status: 'ACTIVE',
      },
    });
    return jwtService.sign({
      userId,
      tenantId,
      role: roleName,
      permissions: [...SYSTEM_ROLE_PERMISSIONS[roleName]],
      outletIds: [],
    });
  }

  async function getMenuVersion(tenantId: string): Promise<number> {
    const tenant = await ownerPrisma.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { menuVersion: true },
    });
    return tenant.menuVersion;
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
      await ownerPrisma.itemOutletAvailability.deleteMany({ where: { tenantId } });
      await ownerPrisma.itemAddonGroup.deleteMany({ where: { tenantId } });
      await ownerPrisma.addon.deleteMany({ where: { tenantId } });
      await ownerPrisma.addonGroup.deleteMany({ where: { tenantId } });
      await ownerPrisma.channelPrice.deleteMany({ where: { tenantId } });
      await ownerPrisma.variant.deleteMany({ where: { tenantId } });
      await ownerPrisma.menuItem.deleteMany({ where: { tenantId } });
      await ownerPrisma.menuCategory.deleteMany({ where: { tenantId } });
      await ownerPrisma.taxRule.deleteMany({ where: { tenantId } });
      await ownerPrisma.salesChannel.deleteMany({ where: { tenantId } });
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

  describe('Sales Channels CRUD, defaults, duplicates, and menu_version', () => {
    it('supports CRUD, blocks archiving default channels, enforces unique names, and bumps menu_version', async () => {
      const owner = await signupOwner('Channels Kitchen', 'Owner One');
      const token = owner.accessToken;
      const tenantId = owner.user.tenantId;

      expect(await getMenuVersion(tenantId)).toBe(1);

      // 1. Default seeded channels
      const listRes = await request(app.getHttpServer())
        .get('/sales-channels')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      const defaults = listRes.body as SalesChannel[];
      expect(defaults.map((c) => c.code)).toEqual(['DINE_IN', 'TAKEAWAY', 'ONLINE']);

      // 2. Archiving any default channel fails with 409
      for (const ch of defaults) {
        await request(app.getHttpServer())
          .post(`/sales-channels/${ch.id}/archive`)
          .set('Authorization', `Bearer ${token}`)
          .expect(409);
      }
      expect(await getMenuVersion(tenantId)).toBe(1);

      // 3. Create custom channel
      const createRes = await request(app.getHttpServer())
        .post('/sales-channels')
        .set('Authorization', `Bearer ${token}`)
        .send({ code: 'swiggy', name: 'Swiggy' })
        .expect(201);
      const swiggy = createRes.body as SalesChannel;
      expect(swiggy.code).toBe('SWIGGY');
      expect(swiggy.name).toBe('Swiggy');
      expect(await getMenuVersion(tenantId)).toBe(2);

      // 4. Case-insensitive duplicate name rejected
      await request(app.getHttpServer())
        .post('/sales-channels')
        .set('Authorization', `Bearer ${token}`)
        .send({ code: 'SWIGGY_2', name: 'sWiGgY' })
        .expect(409);

      await request(app.getHttpServer())
        .post('/sales-channels')
        .set('Authorization', `Bearer ${token}`)
        .send({ code: 'DINE_IN_2', name: 'dine-in' })
        .expect(409);

      // 5. Update custom channel
      const patchRes = await request(app.getHttpServer())
        .patch(`/sales-channels/${swiggy.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Swiggy Direct', sortOrder: 10 })
        .expect(200);
      expect((patchRes.body as SalesChannel).name).toBe('Swiggy Direct');
      expect((patchRes.body as SalesChannel).sortOrder).toBe(10);
      expect(await getMenuVersion(tenantId)).toBe(3);

      // 6. Archive custom channel
      await request(app.getHttpServer())
        .post(`/sales-channels/${swiggy.id}/archive`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(await getMenuVersion(tenantId)).toBe(4);

      const afterArchive = await request(app.getHttpServer())
        .get('/sales-channels')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect((afterArchive.body as SalesChannel[]).map((c) => c.code)).toEqual([
        'DINE_IN',
        'TAKEAWAY',
        'ONLINE',
      ]);

      // Verify audit logs recorded
      const audits = await appPrisma.withTenant(tenantId, (tx) =>
        tx.auditLog.findMany({
          where: { tenantId, entityType: 'sales_channel' },
          orderBy: { createdAt: 'asc' },
        }),
      );
      expect(audits.map((a) => a.action)).toEqual([
        'SALES_CHANNEL_CREATED',
        'SALES_CHANNEL_UPDATED',
        'SALES_CHANNEL_ARCHIVED',
      ]);
    });
  });

  describe('Tax Rules CRUD, single default invariant, archive guards, and menu_version', () => {
    it('enforces exactly one default rule, blocks archiving default or in-use rules, and bumps menu_version', async () => {
      const owner = await signupOwner('Tax Kitchen', 'Owner Tax');
      const token = owner.accessToken;
      const tenantId = owner.user.tenantId;

      const listRes = await request(app.getHttpServer())
        .get('/tax-rules')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      const seeded = listRes.body as TaxRule[];
      expect(seeded).toHaveLength(4);
      const gst5 = seeded.find((r) => r.rateBp === 500)!;
      const gst12 = seeded.find((r) => r.rateBp === 1200)!;
      expect(gst5.isDefault).toBe(true);

      // Validation: rateBp > 4000 rejected
      await request(app.getHttpServer())
        .post('/tax-rules')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Too High', rateBp: 4500 })
        .expect(400);

      // Duplicate name case-insensitive rejected
      await request(app.getHttpServer())
        .post('/tax-rules')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'gst 5%', rateBp: 500 })
        .expect(409);

      // Cannot archive default rule
      await request(app.getHttpServer())
        .post(`/tax-rules/${gst5.id}/archive`)
        .set('Authorization', `Bearer ${token}`)
        .expect(409);

      // Cannot unset default directly
      await request(app.getHttpServer())
        .patch(`/tax-rules/${gst5.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ isDefault: false })
        .expect(409);

      // Create new default tax rule -> unsets previous default
      const createRes = await request(app.getHttpServer())
        .post('/tax-rules')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'GST 28%', rateBp: 2800, hsnCode: '9963', isDefault: true })
        .expect(201);
      const gst28 = createRes.body as TaxRule;
      expect(gst28.isDefault).toBe(true);
      expect(await getMenuVersion(tenantId)).toBe(2);

      const afterCreateList = (
        await request(app.getHttpServer())
          .get('/tax-rules')
          .set('Authorization', `Bearer ${token}`)
          .expect(200)
      ).body as TaxRule[];
      const defaultsNow = afterCreateList.filter((r) => r.isDefault);
      expect(defaultsNow).toHaveLength(1);
      expect(defaultsNow[0].id).toBe(gst28.id);

      // Switch default back to gst5 via PATCH
      await request(app.getHttpServer())
        .patch(`/tax-rules/${gst5.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ isDefault: true })
        .expect(200);
      expect(await getMenuVersion(tenantId)).toBe(3);

      // Now gst28 is no longer default, so it can be archived
      await request(app.getHttpServer())
        .post(`/tax-rules/${gst28.id}/archive`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(await getMenuVersion(tenantId)).toBe(4);

      // Re-creating a tax rule with the archived name succeeds
      const recreated = await request(app.getHttpServer())
        .post('/tax-rules')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'gst 28%', rateBp: 2800 })
        .expect(201);
      expect(recreated.body).toBeDefined();
      expect(await getMenuVersion(tenantId)).toBe(5);

      // Cannot archive a tax rule used by an active menu item
      const category = await ownerPrisma.menuCategory.create({
        data: { tenantId, name: 'Test Cat', sortOrder: 1 },
      });
      const activeItem = await ownerPrisma.menuItem.create({
        data: {
          tenantId,
          categoryId: category.id,
          name: 'Taxed Dish',
          foodType: 'VEG',
          taxRuleId: gst12.id,
        },
      });

      const blockedArchive = await request(app.getHttpServer())
        .post(`/tax-rules/${gst12.id}/archive`)
        .set('Authorization', `Bearer ${token}`)
        .expect(409);
      expect((blockedArchive.body as { message: string }).message).toContain('active menu items');

      // Once item is archived, archiving gst12 succeeds
      await ownerPrisma.menuItem.update({
        where: { id: activeItem.id },
        data: { archivedAt: new Date() },
      });
      await request(app.getHttpServer())
        .post(`/tax-rules/${gst12.id}/archive`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
    });
  });

  describe('Categories CRUD, reorder, archive with active items, and menu_version', () => {
    it('supports CRUD, reorder, duplicate check, and returns 409 when archiving category with active items', async () => {
      const owner = await signupOwner('Category Kitchen', 'Owner Cat');
      const token = owner.accessToken;
      const tenantId = owner.user.tenantId;

      const cat1 = (
        await request(app.getHttpServer())
          .post('/categories')
          .set('Authorization', `Bearer ${token}`)
          .send({ name: 'Starters' })
          .expect(201)
      ).body as MenuCategory;

      const cat2 = (
        await request(app.getHttpServer())
          .post('/categories')
          .set('Authorization', `Bearer ${token}`)
          .send({ name: 'Mains' })
          .expect(201)
      ).body as MenuCategory;

      const cat3 = (
        await request(app.getHttpServer())
          .post('/categories')
          .set('Authorization', `Bearer ${token}`)
          .send({ name: 'Desserts' })
          .expect(201)
      ).body as MenuCategory;
      expect(await getMenuVersion(tenantId)).toBe(4);

      // Duplicate name case-insensitive rejected
      await request(app.getHttpServer())
        .post('/categories')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'STARTERS' })
        .expect(409);

      // Reorder
      const reorderRes = await request(app.getHttpServer())
        .post('/categories/reorder')
        .set('Authorization', `Bearer ${token}`)
        .send({ orderedIds: [cat3.id, cat1.id, cat2.id] })
        .expect(200);
      expect((reorderRes.body as MenuCategory[]).map((c) => c.id)).toEqual([
        cat3.id,
        cat1.id,
        cat2.id,
      ]);
      expect(await getMenuVersion(tenantId)).toBe(5);

      // Update name
      const patched = (
        await request(app.getHttpServer())
          .patch(`/categories/${cat2.id}`)
          .set('Authorization', `Bearer ${token}`)
          .send({ name: 'Main Course' })
          .expect(200)
      ).body as MenuCategory;
      expect(patched.name).toBe('Main Course');
      expect(await getMenuVersion(tenantId)).toBe(6);

      // Archiving a category with an active item returns 409 with clear message
      const defaultTax = await ownerPrisma.taxRule.findFirstOrThrow({
        where: { tenantId, isDefault: true, archivedAt: null },
      });
      const item = await ownerPrisma.menuItem.create({
        data: {
          tenantId,
          categoryId: cat1.id,
          name: 'Paneer Tikka',
          foodType: 'VEG',
          taxRuleId: defaultTax.id,
        },
      });

      const archiveErr = await request(app.getHttpServer())
        .post(`/categories/${cat1.id}/archive`)
        .set('Authorization', `Bearer ${token}`)
        .expect(409);
      expect((archiveErr.body as { message: string }).message).toBe(
        'Category cannot be archived because it still has active menu items',
      );

      // Archive item -> now category can be archived
      await ownerPrisma.menuItem.update({
        where: { id: item.id },
        data: { archivedAt: new Date() },
      });
      await request(app.getHttpServer())
        .post(`/categories/${cat1.id}/archive`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(await getMenuVersion(tenantId)).toBe(7);

      // GET excludes archived category and preserves order
      const remaining = (
        await request(app.getHttpServer())
          .get('/categories')
          .set('Authorization', `Bearer ${token}`)
          .expect(200)
      ).body as MenuCategory[];
      expect(remaining.map((c) => c.id)).toEqual([cat3.id, cat2.id]);
    });
  });

  describe('Permission Matrix & Tenant Isolation', () => {
    it('allows Owner/Manager writes, Cashier read-only, and denies Kitchen', async () => {
      const owner = await signupOwner('RBAC Kitchen', 'Owner RBAC');
      const tenantId = owner.user.tenantId;

      const managerToken = await createStaffToken(tenantId, 'Manager');
      const cashierToken = await createStaffToken(tenantId, 'Cashier');
      const kitchenToken = await createStaffToken(tenantId, 'Kitchen');

      // Manager can write
      const catByManager = (
        await request(app.getHttpServer())
          .post('/categories')
          .set('Authorization', `Bearer ${managerToken}`)
          .send({ name: 'Beverages' })
          .expect(201)
      ).body as MenuCategory;

      const chByManager = (
        await request(app.getHttpServer())
          .post('/sales-channels')
          .set('Authorization', `Bearer ${managerToken}`)
          .send({ code: 'ZOMATO', name: 'Zomato' })
          .expect(201)
      ).body as SalesChannel;

      const trByManager = (
        await request(app.getHttpServer())
          .post('/tax-rules')
          .set('Authorization', `Bearer ${managerToken}`)
          .send({ name: 'GST 28%', rateBp: 2800 })
          .expect(201)
      ).body as TaxRule;

      // Cashier can read (order.create)
      await request(app.getHttpServer())
        .get('/sales-channels')
        .set('Authorization', `Bearer ${cashierToken}`)
        .expect(200);
      await request(app.getHttpServer())
        .get('/tax-rules')
        .set('Authorization', `Bearer ${cashierToken}`)
        .expect(200);
      await request(app.getHttpServer())
        .get('/categories')
        .set('Authorization', `Bearer ${cashierToken}`)
        .expect(200);

      // Cashier is denied on all writes
      await request(app.getHttpServer())
        .post('/sales-channels')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send({ code: 'UBER', name: 'UberEats' })
        .expect(403);
      await request(app.getHttpServer())
        .patch(`/sales-channels/${chByManager.id}`)
        .set('Authorization', `Bearer ${cashierToken}`)
        .send({ name: 'Changed' })
        .expect(403);
      await request(app.getHttpServer())
        .post(`/sales-channels/${chByManager.id}/archive`)
        .set('Authorization', `Bearer ${cashierToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .post('/tax-rules')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send({ name: 'Cashier Tax', rateBp: 100 })
        .expect(403);
      await request(app.getHttpServer())
        .patch(`/tax-rules/${trByManager.id}`)
        .set('Authorization', `Bearer ${cashierToken}`)
        .send({ name: 'Changed' })
        .expect(403);
      await request(app.getHttpServer())
        .post(`/tax-rules/${trByManager.id}/archive`)
        .set('Authorization', `Bearer ${cashierToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .post('/categories')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send({ name: 'Cashier Cat' })
        .expect(403);
      await request(app.getHttpServer())
        .patch(`/categories/${catByManager.id}`)
        .set('Authorization', `Bearer ${cashierToken}`)
        .send({ name: 'Changed' })
        .expect(403);
      await request(app.getHttpServer())
        .post('/categories/reorder')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send({ orderedIds: [catByManager.id] })
        .expect(403);
      await request(app.getHttpServer())
        .post(`/categories/${catByManager.id}/archive`)
        .set('Authorization', `Bearer ${cashierToken}`)
        .expect(403);

      // Kitchen is denied on reads and writes
      await request(app.getHttpServer())
        .get('/sales-channels')
        .set('Authorization', `Bearer ${kitchenToken}`)
        .expect(403);
      await request(app.getHttpServer())
        .get('/tax-rules')
        .set('Authorization', `Bearer ${kitchenToken}`)
        .expect(403);
      await request(app.getHttpServer())
        .get('/categories')
        .set('Authorization', `Bearer ${kitchenToken}`)
        .expect(403);
      await request(app.getHttpServer())
        .post('/categories')
        .set('Authorization', `Bearer ${kitchenToken}`)
        .send({ name: 'Kitchen Cat' })
        .expect(403);
    });

    it('isolates sales channels, tax rules, and categories across tenants', async () => {
      const tenantA = await signupOwner('Tenant A Bistro', 'Owner A');
      const tenantB = await signupOwner('Tenant B Bistro', 'Owner B');

      const catA = (
        await request(app.getHttpServer())
          .post('/categories')
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send({ name: 'Secret A Category' })
          .expect(201)
      ).body as MenuCategory;

      const chA = (
        await request(app.getHttpServer())
          .post('/sales-channels')
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send({ code: 'A_DIRECT', name: 'A Direct' })
          .expect(201)
      ).body as SalesChannel;

      const trA = (
        await request(app.getHttpServer())
          .post('/tax-rules')
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send({ name: 'A Special Tax', rateBp: 300 })
          .expect(201)
      ).body as TaxRule;

      // Tenant B cannot see Tenant A's rows
      const catsB = (
        await request(app.getHttpServer())
          .get('/categories')
          .set('Authorization', `Bearer ${tenantB.accessToken}`)
          .expect(200)
      ).body as MenuCategory[];
      expect(catsB).toHaveLength(0);

      const channelsB = (
        await request(app.getHttpServer())
          .get('/sales-channels')
          .set('Authorization', `Bearer ${tenantB.accessToken}`)
          .expect(200)
      ).body as SalesChannel[];
      expect(channelsB.some((c) => c.id === chA.id)).toBe(false);

      const taxesB = (
        await request(app.getHttpServer())
          .get('/tax-rules')
          .set('Authorization', `Bearer ${tenantB.accessToken}`)
          .expect(200)
      ).body as TaxRule[];
      expect(taxesB.some((t) => t.id === trA.id)).toBe(false);

      // Tenant B cannot modify, archive, or reorder Tenant A's rows
      await request(app.getHttpServer())
        .patch(`/categories/${catA.id}`)
        .set('Authorization', `Bearer ${tenantB.accessToken}`)
        .send({ name: 'Hijacked' })
        .expect(404);
      await request(app.getHttpServer())
        .post(`/categories/${catA.id}/archive`)
        .set('Authorization', `Bearer ${tenantB.accessToken}`)
        .expect(404);
      await request(app.getHttpServer())
        .post('/categories/reorder')
        .set('Authorization', `Bearer ${tenantB.accessToken}`)
        .send({ orderedIds: [catA.id] })
        .expect(400);

      await request(app.getHttpServer())
        .patch(`/sales-channels/${chA.id}`)
        .set('Authorization', `Bearer ${tenantB.accessToken}`)
        .send({ name: 'Hijacked' })
        .expect(404);
      await request(app.getHttpServer())
        .post(`/sales-channels/${chA.id}/archive`)
        .set('Authorization', `Bearer ${tenantB.accessToken}`)
        .expect(404);

      await request(app.getHttpServer())
        .patch(`/tax-rules/${trA.id}`)
        .set('Authorization', `Bearer ${tenantB.accessToken}`)
        .send({ name: 'Hijacked' })
        .expect(404);
      await request(app.getHttpServer())
        .post(`/tax-rules/${trA.id}/archive`)
        .set('Authorization', `Bearer ${tenantB.accessToken}`)
        .expect(404);
    });
  });
});
