import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import type { MenuCategory, TaxRule } from '@prisma/client';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { AuthTokensResponse } from '../src/auth/auth.service.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import { GLOBAL_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import type { AddonGroupWithAddons } from '../src/menu/addon-groups.service.js';
import type { MenuItemResponse } from '../src/menu/items.service.js';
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

describe('AddonGroups & Outlet Availability Integration Tests', () => {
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

  async function createStaffWithOutlets(
    tenantId: string,
    roleName: 'Manager' | 'Cashier' | 'Kitchen' | 'Waiter' | 'Store',
    outletIds: string[],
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
    for (const outletId of outletIds) {
      await ownerPrisma.userOutlet.create({
        data: { tenantId, userId, outletId },
      });
    }
    return jwtService.sign({
      userId,
      tenantId,
      role: roleName,
      permissions: [...SYSTEM_ROLE_PERMISSIONS[roleName]],
      outletIds,
    });
  }

  async function createOutlet(tenantId: string, name: string) {
    return ownerPrisma.outlet.create({
      data: {
        tenantId,
        name,
        code: `O${randomInt(10000, 99999)}`,
        businessType: 'RESTAURANT',
        modules: {},
        settings: {},
      },
    });
  }

  async function createItem(token: string, tenantId: string, name: string): Promise<MenuItemResponse> {
    const cat = (
      await request(app.getHttpServer())
        .post('/categories')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: `Cat-${randomUUID().slice(0, 6)}` })
        .expect(201)
    ).body as MenuCategory;

    const taxes = (
      await request(app.getHttpServer())
        .get('/tax-rules')
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as TaxRule[];
    const gst5 = taxes.find((t) => t.rateBp === 500)!;

    return (
      await request(app.getHttpServer())
        .post('/items')
        .set('Authorization', `Bearer ${token}`)
        .send({
          categoryId: cat.id,
          name,
          foodType: 'VEG',
          taxRuleId: gst5.id,
          variants: [{ name: 'Regular', pricePaise: 20000 }],
        })
        .expect(201)
    ).body as MenuItemResponse;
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

  it('validates addon groups (minSelect <= maxSelect, 0 paise allowed), supports replace-by-id, and archives', async () => {
    const owner = await signupOwner('Addons Kitchen', 'Owner Addons');
    const token = owner.accessToken;
    const tenantId = owner.user.tenantId;

    // minSelect > maxSelect rejected
    await request(app.getHttpServer())
      .post('/addon-groups')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Invalid Bounds',
        minSelect: 3,
        maxSelect: 1,
        addons: [{ name: 'A', pricePaise: 0, foodType: 'VEG' }],
      })
      .expect(400);

    // 0 paise add-on allowed
    const createRes = await request(app.getHttpServer())
      .post('/addon-groups')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Pizza Toppings',
        minSelect: 0,
        maxSelect: 3,
        addons: [
          { name: 'Oregano', pricePaise: 0, foodType: 'VEG' },
          { name: 'Extra Cheese', pricePaise: 5000, foodType: 'VEG' },
        ],
      })
      .expect(201);

    const group = createRes.body as AddonGroupWithAddons;
    expect(group.addons).toHaveLength(2);
    const oreganoId = group.addons[0].id;
    const cheeseId = group.addons[1].id;

    // Duplicate group name rejected
    await request(app.getHttpServer())
      .post('/addon-groups')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'pizza toppings',
        minSelect: 0,
        maxSelect: 1,
        addons: [],
      })
      .expect(409);

    // PATCH with minSelect > maxSelect rejected
    await request(app.getHttpServer())
      .patch(`/addon-groups/${group.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ minSelect: 5 })
      .expect(400);

    // Replace-by-id: keep oreganoId (updated), omit cheeseId (archived, not deleted), add Jalapenos
    const patchRes = await request(app.getHttpServer())
      .patch(`/addon-groups/${group.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Gourmet Toppings',
        minSelect: 1,
        maxSelect: 2,
        addons: [
          { id: oreganoId, name: 'Oregano Pack', pricePaise: 0, foodType: 'VEG' },
          { name: 'Jalapenos', pricePaise: 3000, foodType: 'VEG' },
        ],
      })
      .expect(200);

    const updated = patchRes.body as AddonGroupWithAddons;
    expect(updated.name).toBe('Gourmet Toppings');
    expect(updated.addons).toHaveLength(2);
    expect(updated.addons[0].id).toBe(oreganoId);
    expect(updated.addons[0].name).toBe('Oregano Pack');
    expect(updated.addons[1].name).toBe('Jalapenos');

    // Verify omitted addon was archived, not deleted
    const archivedAddon = await ownerPrisma.addon.findUniqueOrThrow({ where: { id: cheeseId } });
    expect(archivedAddon.archivedAt).not.toBeNull();

    // GET lists active groups with active addons
    const listRes = (
      await request(app.getHttpServer())
        .get('/addon-groups')
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as AddonGroupWithAddons[];
    expect(listRes).toHaveLength(1);
    expect(listRes[0].addons).toHaveLength(2);

    // Archive group
    await request(app.getHttpServer())
      .post(`/addon-groups/${group.id}/archive`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const afterArchive = (
      await request(app.getHttpServer())
        .get('/addon-groups')
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as AddonGroupWithAddons[];
    expect(afterArchive).toHaveLength(0);

    const audits = await appPrisma.withTenant(tenantId, (tx) =>
      tx.auditLog.findMany({
        where: { tenantId, entityType: 'addon_group', entityId: group.id },
        orderBy: { createdAt: 'asc' },
      }),
    );
    expect(audits.map((a) => a.action)).toEqual([
      'ADDON_GROUP_CREATED',
      'ADDON_GROUP_UPDATED',
      'ADDON_GROUP_ARCHIVED',
    ]);
  });

  it('attaches and reorders addon groups on an item via PUT /items/:id/addon-groups', async () => {
    const owner = await signupOwner('Attach Kitchen', 'Owner Attach');
    const token = owner.accessToken;
    const item = await createItem(token, owner.user.tenantId, 'Margherita');

    const g1 = (
      await request(app.getHttpServer())
        .post('/addon-groups')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Crust', minSelect: 1, maxSelect: 1, addons: [] })
        .expect(201)
    ).body as AddonGroupWithAddons;

    const g2 = (
      await request(app.getHttpServer())
        .post('/addon-groups')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Dips', minSelect: 0, maxSelect: 2, addons: [] })
        .expect(201)
    ).body as AddonGroupWithAddons;

    const attached = (
      await request(app.getHttpServer())
        .put(`/items/${item.id}/addon-groups`)
        .set('Authorization', `Bearer ${token}`)
        .send({ groupIds: [g2.id, g1.id] })
        .expect(200)
    ).body as MenuItemResponse;
    expect(attached.addonGroupIds).toEqual([g2.id, g1.id]);

    const reordered = (
      await request(app.getHttpServer())
        .put(`/items/${item.id}/addon-groups`)
        .set('Authorization', `Bearer ${token}`)
        .send({ groupIds: [g1.id, g2.id] })
        .expect(200)
    ).body as MenuItemResponse;
    expect(reordered.addonGroupIds).toEqual([g1.id, g2.id]);
  });

  it('toggles item availability per outlet, bumps menu_version, logs audit, and enforces permissions & outlet assignment', async () => {
    const owner = await signupOwner('Avail Kitchen', 'Owner Avail');
    const token = owner.accessToken;
    const tenantId = owner.user.tenantId;

    const outlet1 = await createOutlet(tenantId, 'Outlet 1');
    const outlet2 = await createOutlet(tenantId, 'Outlet 2');
    const item = await createItem(token, tenantId, 'Veg Biryani');

    const cashierToken = await createStaffWithOutlets(tenantId, 'Cashier', [outlet1.id]);
    const kitchenToken = await createStaffWithOutlets(tenantId, 'Kitchen', [outlet1.id]);
    const waiterToken = await createStaffWithOutlets(tenantId, 'Waiter', [outlet1.id]);
    const storeToken = await createStaffWithOutlets(tenantId, 'Store', [outlet1.id]);

    // Waiter and Store do not have item.toggle -> 403
    await request(app.getHttpServer())
      .put(`/items/${item.id}/availability`)
      .set('Authorization', `Bearer ${waiterToken}`)
      .send({ outletId: outlet1.id, isAvailable: false })
      .expect(403);
    await request(app.getHttpServer())
      .put(`/items/${item.id}/availability`)
      .set('Authorization', `Bearer ${storeToken}`)
      .send({ outletId: outlet1.id, isAvailable: false })
      .expect(403);

    // Cashier CANNOT change prices (menu.edit denied)
    await request(app.getHttpServer())
      .patch(`/items/${item.id}`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        variants: [{ id: item.variants[0].id, name: 'Regular', pricePaise: 99900 }],
      })
      .expect(403);

    // Cashier CANNOT toggle an unassigned outlet (outlet2)
    await request(app.getHttpServer())
      .put(`/items/${item.id}/availability`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ outletId: outlet2.id, isAvailable: false })
      .expect(403);

    const vBefore = (
      await ownerPrisma.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: { menuVersion: true },
      })
    ).menuVersion;

    // Cashier CAN toggle assigned outlet (outlet1) to unavailable
    await request(app.getHttpServer())
      .put(`/items/${item.id}/availability`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ outletId: outlet1.id, isAvailable: false })
      .expect(200);

    const vAfter = (
      await ownerPrisma.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: { menuVersion: true },
      })
    ).menuVersion;
    expect(vAfter).toBe(vBefore + 1);

    // Outlet 1 reports item unavailable; Outlet 2 reports empty unavailable list
    const avail1 = (
      await request(app.getHttpServer())
        .get(`/outlets/${outlet1.id}/availability`)
        .set('Authorization', `Bearer ${cashierToken}`)
        .expect(200)
    ).body as { outletId: string; unavailableItemIds: string[] };
    expect(avail1.unavailableItemIds).toEqual([item.id]);

    const avail2 = (
      await request(app.getHttpServer())
        .get(`/outlets/${outlet2.id}/availability`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as { outletId: string; unavailableItemIds: string[] };
    expect(avail2.unavailableItemIds).toEqual([]);

    // Kitchen CAN toggle assigned outlet back to available
    await request(app.getHttpServer())
      .put(`/items/${item.id}/availability`)
      .set('Authorization', `Bearer ${kitchenToken}`)
      .send({ outletId: outlet1.id, isAvailable: true })
      .expect(200);

    const avail1After = (
      await request(app.getHttpServer())
        .get(`/outlets/${outlet1.id}/availability`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as { outletId: string; unavailableItemIds: string[] };
    expect(avail1After.unavailableItemIds).toEqual([]);

    // Owner can toggle any outlet (including outlet2)
    await request(app.getHttpServer())
      .put(`/items/${item.id}/availability`)
      .set('Authorization', `Bearer ${token}`)
      .send({ outletId: outlet2.id, isAvailable: false })
      .expect(200);

    const audits = await appPrisma.withTenant(tenantId, (tx) =>
      tx.auditLog.findMany({
        where: { tenantId, action: 'ITEM_AVAILABILITY_UPDATED' },
      }),
    );
    expect(audits).toHaveLength(3);
  });

  it('enforces tenant isolation for addon groups and outlet availability', async () => {
    const tenantA = await signupOwner('Iso A', 'Owner A');
    const tenantB = await signupOwner('Iso B', 'Owner B');

    const outletA = await createOutlet(tenantA.user.tenantId, 'A Outlet');
    const itemA = await createItem(tenantA.accessToken, tenantA.user.tenantId, 'Item A');
    const itemB = await createItem(tenantB.accessToken, tenantB.user.tenantId, 'Item B');

    const groupA = (
      await request(app.getHttpServer())
        .post('/addon-groups')
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({ name: 'A Addons', minSelect: 0, maxSelect: 1, addons: [] })
        .expect(201)
    ).body as AddonGroupWithAddons;

    // Tenant B cannot see or mutate Tenant A's addon group
    const groupsB = (
      await request(app.getHttpServer())
        .get('/addon-groups')
        .set('Authorization', `Bearer ${tenantB.accessToken}`)
        .expect(200)
    ).body as AddonGroupWithAddons[];
    expect(groupsB).toHaveLength(0);

    await request(app.getHttpServer())
      .patch(`/addon-groups/${groupA.id}`)
      .set('Authorization', `Bearer ${tenantB.accessToken}`)
      .send({ name: 'Hijacked' })
      .expect(404);

    // Tenant B cannot attach Tenant A's addon group to Tenant B's item
    await request(app.getHttpServer())
      .put(`/items/${itemB.id}/addon-groups`)
      .set('Authorization', `Bearer ${tenantB.accessToken}`)
      .send({ groupIds: [groupA.id] })
      .expect(400);

    // Tenant B cannot toggle or read availability on Tenant A's item/outlet
    await request(app.getHttpServer())
      .put(`/items/${itemA.id}/availability`)
      .set('Authorization', `Bearer ${tenantB.accessToken}`)
      .send({ outletId: outletA.id, isAvailable: false })
      .expect(404);

    await request(app.getHttpServer())
      .get(`/outlets/${outletA.id}/availability`)
      .set('Authorization', `Bearer ${tenantB.accessToken}`)
      .expect(404);
  });
});
