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
import type { MenuItemResponse, PaginatedItemsResponse } from '../src/menu/items.service.js';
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

describe('Menu Items Module Integration Tests', () => {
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

  async function setupMenuContext(token: string, tenantId: string) {
    const cat = (
      await request(app.getHttpServer())
        .post('/categories')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Main Course' })
        .expect(201)
    ).body as MenuCategory;

    const channels = (
      await request(app.getHttpServer())
        .get('/sales-channels')
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as SalesChannel[];

    const taxes = (
      await request(app.getHttpServer())
        .get('/tax-rules')
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as TaxRule[];

    const gst5 = taxes.find((t) => t.rateBp === 500)!;
    const online = channels.find((c) => c.code === 'ONLINE')!;
    const dineIn = channels.find((c) => c.code === 'DINE_IN')!;
    const takeaway = channels.find((c) => c.code === 'TAKEAWAY')!;

    // Ensure first active outlet exists for inclusive default tests
    const outlet = await ownerPrisma.outlet.create({
      data: {
        tenantId,
        name: 'Flagship Outlet',
        code: `FL${randomInt(1000, 9999)}`,
        businessType: 'RESTAURANT',
        modules: {},
        settings: {},
      },
    });

    return { cat, channels, gst5, online, dineIn, takeaway, outlet };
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

  it('creates, updates (preserving variant ids & archiving omitted variants), archives, and restores items', async () => {
    const owner = await signupOwner('Items Kitchen', 'Owner Items');
    const token = owner.accessToken;
    const tenantId = owner.user.tenantId;
    const { cat, gst5, online } = await setupMenuContext(token, tenantId);

    const tenantBefore = await ownerPrisma.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { menuVersion: true },
    });

    // Create item with 2 variants + channel override on one
    const createRes = await request(app.getHttpServer())
      .post('/items')
      .set('Authorization', `Bearer ${token}`)
      .send({
        categoryId: cat.id,
        name: 'Butter Chicken',
        description: 'Rich tomato gravy',
        foodType: 'NON_VEG',
        taxRuleId: gst5.id,
        variants: [
          {
            name: 'Half',
            pricePaise: 24000,
            channelPrices: [{ channelId: online.id, pricePaise: 26000 }],
          },
          {
            name: 'Full',
            pricePaise: 42000,
          },
        ],
      })
      .expect(201);

    const created = createRes.body as MenuItemResponse;
    expect(created.name).toBe('Butter Chicken');
    expect(created.variants).toHaveLength(2);
    const halfId = created.variants[0].id;
    const fullId = created.variants[1].id;

    // PATCH: keep Half (same id, updated price), omit Full (should archive, not delete), add Family Pack
    const patchRes = await request(app.getHttpServer())
      .patch(`/items/${created.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Classic Butter Chicken',
        variants: [
          {
            id: halfId,
            name: 'Half Portion',
            pricePaise: 25000,
            channelPrices: [{ channelId: online.id, pricePaise: 27000 }],
          },
          {
            name: 'Family Pack',
            pricePaise: 70000,
          },
        ],
      })
      .expect(200);

    const updated = patchRes.body as MenuItemResponse;
    expect(updated.name).toBe('Classic Butter Chicken');
    expect(updated.variants).toHaveLength(2);
    expect(updated.variants[0].id).toBe(halfId);
    expect(updated.variants[0].name).toBe('Half Portion');
    expect(updated.variants[0].pricePaise).toBe(25000);
    expect(updated.variants[1].name).toBe('Family Pack');

    // Verify omitted variant Full was archived, NEVER deleted
    const fullRow = await ownerPrisma.variant.findUniqueOrThrow({ where: { id: fullId } });
    expect(fullRow.archivedAt).not.toBeNull();

    // Archive item
    const archiveRes = await request(app.getHttpServer())
      .post(`/items/${created.id}/archive`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect((archiveRes.body as MenuItemResponse).archivedAt).not.toBeNull();

    // Excluded from default GET /items, included with includeArchived=true
    const activeList = (
      await request(app.getHttpServer())
        .get('/items')
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as PaginatedItemsResponse;
    expect(activeList.total).toBe(0);

    const withArchived = (
      await request(app.getHttpServer())
        .get('/items?includeArchived=true')
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as PaginatedItemsResponse;
    expect(withArchived.total).toBe(1);

    // Restore item
    const restoreRes = await request(app.getHttpServer())
      .post(`/items/${created.id}/restore`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect((restoreRes.body as MenuItemResponse).archivedAt).toBeNull();

    const tenantAfter = await ownerPrisma.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { menuVersion: true },
    });
    // 4 writes: create, update, archive, restore
    expect(tenantAfter.menuVersion).toBe(tenantBefore.menuVersion + 4);

    const audits = await appPrisma.withTenant(tenantId, (tx) =>
      tx.auditLog.findMany({
        where: { tenantId, entityType: 'menu_item', entityId: created.id },
        orderBy: { createdAt: 'asc' },
      }),
    );
    expect(audits.map((a) => a.action)).toEqual([
      'MENU_ITEM_CREATED',
      'MENU_ITEM_UPDATED',
      'MENU_ITEM_ARCHIVED',
      'MENU_ITEM_RESTORED',
    ]);
  });

  it('rejects float prices, negative prices, empty variants, duplicate variant names, and cross-tenant channelId', async () => {
    const tenantA = await signupOwner('Validation A', 'Owner A');
    const tenantB = await signupOwner('Validation B', 'Owner B');
    const ctxA = await setupMenuContext(tenantA.accessToken, tenantA.user.tenantId);
    const ctxB = await setupMenuContext(tenantB.accessToken, tenantB.user.tenantId);

    // Float price rejected
    await request(app.getHttpServer())
      .post('/items')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({
        categoryId: ctxA.cat.id,
        name: 'Float Dish',
        foodType: 'VEG',
        taxRuleId: ctxA.gst5.id,
        variants: [{ name: 'Regular', pricePaise: 199.5 }],
      })
      .expect(400);

    // Negative price rejected
    await request(app.getHttpServer())
      .post('/items')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({
        categoryId: ctxA.cat.id,
        name: 'Negative Dish',
        foodType: 'VEG',
        taxRuleId: ctxA.gst5.id,
        variants: [{ name: 'Regular', pricePaise: -100 }],
      })
      .expect(400);

    // Empty variants rejected
    await request(app.getHttpServer())
      .post('/items')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({
        categoryId: ctxA.cat.id,
        name: 'No Variants Dish',
        foodType: 'VEG',
        taxRuleId: ctxA.gst5.id,
        variants: [],
      })
      .expect(400);

    // Duplicate variant names within item rejected
    await request(app.getHttpServer())
      .post('/items')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({
        categoryId: ctxA.cat.id,
        name: 'Dup Variants Dish',
        foodType: 'VEG',
        taxRuleId: ctxA.gst5.id,
        variants: [
          { name: 'Regular', pricePaise: 10000 },
          { name: 'regular', pricePaise: 12000 },
        ],
      })
      .expect(400);

    // Cross-tenant channelId rejected
    await request(app.getHttpServer())
      .post('/items')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({
        categoryId: ctxA.cat.id,
        name: 'Cross Channel Dish',
        foodType: 'VEG',
        taxRuleId: ctxA.gst5.id,
        variants: [
          {
            name: 'Regular',
            pricePaise: 10000,
            channelPrices: [{ channelId: ctxB.online.id, pricePaise: 12000 }],
          },
        ],
      })
      .expect(400);
  });

  it('computes priceTable accurately for 5% tax both inclusive and exclusive and defaults to first outlet setting', async () => {
    const owner = await signupOwner('Pricing Kitchen', 'Owner Pricing');
    const token = owner.accessToken;
    const tenantId = owner.user.tenantId;
    const { cat, gst5, online, dineIn, takeaway, outlet } = await setupMenuContext(token, tenantId);

    // Item with 5% GST: Regular 21000 paise default, 23100 paise on ONLINE
    const item = (
      await request(app.getHttpServer())
        .post('/items?inclusive=false')
        .set('Authorization', `Bearer ${token}`)
        .send({
          categoryId: cat.id,
          name: 'Paneer Roll',
          foodType: 'VEG',
          taxRuleId: gst5.id,
          variants: [
            {
              name: 'Regular',
              pricePaise: 20000,
              channelPrices: [{ channelId: online.id, pricePaise: 22000 }],
            },
          ],
        })
        .expect(201)
    ).body as MenuItemResponse;

    // Exclusive: 20000 -> base 20000, tax 1000 (cgst 500, sgst 500), total 21000
    const exclDineIn = item.priceTable.find((p) => p.channelId === dineIn.id)!;
    const exclTakeaway = item.priceTable.find((p) => p.channelId === takeaway.id)!;
    const exclOnline = item.priceTable.find((p) => p.channelId === online.id)!;

    expect(exclDineIn).toMatchObject({
      pricePaise: 20000,
      isChannelOverride: false,
      inclusive: false,
      basePaise: 20000,
      taxPaise: 1000,
      cgstPaise: 500,
      sgstPaise: 500,
      totalPaise: 21000,
    });
    expect(exclTakeaway.pricePaise).toBe(20000);
    expect(exclTakeaway.isChannelOverride).toBe(false);
    expect(exclOnline).toMatchObject({
      pricePaise: 22000,
      isChannelOverride: true,
      inclusive: false,
      basePaise: 22000,
      taxPaise: 1100,
      cgstPaise: 550,
      sgstPaise: 550,
      totalPaise: 23100,
    });

    // Update price to 21000 so inclusive 5% gives exact 20000 + 1000
    await request(app.getHttpServer())
      .patch(`/items/${item.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        variants: [
          {
            id: item.variants[0].id,
            name: 'Regular',
            pricePaise: 21000,
          },
        ],
      })
      .expect(200);

    // Explicit ?inclusive=true
    const inclRes = (
      await request(app.getHttpServer())
        .get(`/items/${item.id}?inclusive=true`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as MenuItemResponse;

    const inclDineIn = inclRes.priceTable.find((p) => p.channelId === dineIn.id)!;
    expect(inclDineIn).toMatchObject({
      pricePaise: 21000,
      isChannelOverride: false,
      inclusive: true,
      basePaise: 20000,
      taxPaise: 1000,
      cgstPaise: 500,
      sgstPaise: 500,
      totalPaise: 21000,
    });

    // Set first active outlet settings.pricesIncludeGst = true and verify default when ?inclusive omitted
    await ownerPrisma.outlet.update({
      where: { id: outlet.id },
      data: { settings: { pricesIncludeGst: true } },
    });

    const defaultInclRes = (
      await request(app.getHttpServer())
        .get(`/items/${item.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as MenuItemResponse;
    expect(defaultInclRes.priceTable[0].inclusive).toBe(true);
    expect(defaultInclRes.priceTable[0].basePaise).toBe(20000);
    expect(defaultInclRes.priceTable[0].taxPaise).toBe(1000);
  });

  it('supports pagination, categoryId/search filtering, and item reordering', async () => {
    const owner = await signupOwner('Search Kitchen', 'Owner Search');
    const token = owner.accessToken;
    const tenantId = owner.user.tenantId;
    const { cat, gst5 } = await setupMenuContext(token, tenantId);

    const cat2 = (
      await request(app.getHttpServer())
        .post('/categories')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Beverages' })
        .expect(201)
    ).body as MenuCategory;

    const item1 = (
      await request(app.getHttpServer())
        .post('/items')
        .set('Authorization', `Bearer ${token}`)
        .send({
          categoryId: cat.id,
          name: 'Dal Makhani',
          foodType: 'VEG',
          taxRuleId: gst5.id,
          variants: [{ name: 'Standard', pricePaise: 18000 }],
        })
        .expect(201)
    ).body as MenuItemResponse;

    const item2 = (
      await request(app.getHttpServer())
        .post('/items')
        .set('Authorization', `Bearer ${token}`)
        .send({
          categoryId: cat.id,
          name: 'Dal Tadka',
          foodType: 'VEG',
          taxRuleId: gst5.id,
          variants: [{ name: 'Standard', pricePaise: 15000 }],
        })
        .expect(201)
    ).body as MenuItemResponse;

    await request(app.getHttpServer())
      .post('/items')
      .set('Authorization', `Bearer ${token}`)
      .send({
        categoryId: cat2.id,
        name: 'Masala Chai',
        foodType: 'VEG',
        taxRuleId: gst5.id,
        variants: [{ name: 'Cup', pricePaise: 3000 }],
      })
      .expect(201);

    // Search + categoryId
    const searchRes = (
      await request(app.getHttpServer())
        .get(`/items?categoryId=${cat.id}&search=dal&page=1&limit=1`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as PaginatedItemsResponse;
    expect(searchRes.total).toBe(2);
    expect(searchRes.totalPages).toBe(2);
    expect(searchRes.items).toHaveLength(1);
    expect(searchRes.items[0].id).toBe(item1.id);

    const page2Res = (
      await request(app.getHttpServer())
        .get(`/items?categoryId=${cat.id}&search=dal&page=2&limit=1`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as PaginatedItemsResponse;
    expect(page2Res.items).toHaveLength(1);
    expect(page2Res.items[0].id).toBe(item2.id);

    // Reorder items in cat
    const reordered = (
      await request(app.getHttpServer())
        .post('/items/reorder')
        .set('Authorization', `Bearer ${token}`)
        .send({ categoryId: cat.id, orderedIds: [item2.id, item1.id] })
        .expect(200)
    ).body as MenuItemResponse[];
    expect(reordered.map((i) => i.id)).toEqual([item2.id, item1.id]);
  });

  it('enforces permissions (Owner/Manager write, Cashier read-only, Kitchen denied) and tenant isolation', async () => {
    const tenantA = await signupOwner('Perm A', 'Owner A');
    const tenantB = await signupOwner('Perm B', 'Owner B');
    const ctxA = await setupMenuContext(tenantA.accessToken, tenantA.user.tenantId);

    const managerToken = await createStaffToken(tenantA.user.tenantId, 'Manager');
    const cashierToken = await createStaffToken(tenantA.user.tenantId, 'Cashier');
    const kitchenToken = await createStaffToken(tenantA.user.tenantId, 'Kitchen');

    // Manager can create
    const itemA = (
      await request(app.getHttpServer())
        .post('/items')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({
          categoryId: ctxA.cat.id,
          name: 'Manager Special',
          foodType: 'VEG',
          taxRuleId: ctxA.gst5.id,
          variants: [{ name: 'Regular', pricePaise: 12000 }],
        })
        .expect(201)
    ).body as MenuItemResponse;

    // Cashier can read
    await request(app.getHttpServer())
      .get('/items')
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get(`/items/${itemA.id}`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(200);

    // Cashier cannot write
    await request(app.getHttpServer())
      .post('/items')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        categoryId: ctxA.cat.id,
        name: 'Cashier Item',
        foodType: 'VEG',
        taxRuleId: ctxA.gst5.id,
        variants: [{ name: 'Regular', pricePaise: 10000 }],
      })
      .expect(403);
    await request(app.getHttpServer())
      .patch(`/items/${itemA.id}`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ name: 'Tampered' })
      .expect(403);
    await request(app.getHttpServer())
      .post(`/items/${itemA.id}/archive`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .post(`/items/${itemA.id}/restore`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .post('/items/reorder')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ categoryId: ctxA.cat.id, orderedIds: [itemA.id] })
      .expect(403);

    // Kitchen denied on both read and write
    await request(app.getHttpServer())
      .get('/items')
      .set('Authorization', `Bearer ${kitchenToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/items/${itemA.id}`)
      .set('Authorization', `Bearer ${kitchenToken}`)
      .expect(403);

    // Tenant B isolated from Tenant A
    const listB = (
      await request(app.getHttpServer())
        .get('/items')
        .set('Authorization', `Bearer ${tenantB.accessToken}`)
        .expect(200)
    ).body as PaginatedItemsResponse;
    expect(listB.total).toBe(0);

    await request(app.getHttpServer())
      .get(`/items/${itemA.id}`)
      .set('Authorization', `Bearer ${tenantB.accessToken}`)
      .expect(404);
    await request(app.getHttpServer())
      .patch(`/items/${itemA.id}`)
      .set('Authorization', `Bearer ${tenantB.accessToken}`)
      .send({ name: 'Cross Tenant' })
      .expect(404);
    await request(app.getHttpServer())
      .post(`/items/${itemA.id}/archive`)
      .set('Authorization', `Bearer ${tenantB.accessToken}`)
      .expect(404);
  });
});
