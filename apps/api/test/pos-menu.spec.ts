import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { MenuCategory, SalesChannel, TaxRule } from '@prisma/client';
import type {
  MenuVersionResponse,
  PosMenuResponse,
} from '@restaurant-saas/shared-types';
import * as argon2 from 'argon2';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { AuthTokensResponse } from '../src/auth/auth.service.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import { GLOBAL_PERMISSIONS } from '../src/auth/rbac.constants.js';
import type { AddonGroupWithAddons } from '../src/menu/addon-groups.service.js';
import type { MenuItemResponse } from '../src/menu/items.service.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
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

describe('POS Menu Contract Integration Tests', () => {
  let app: INestApplication<App>;
  let ownerPrisma: PrismaMigrateService;
  let redis: RedisService;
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

    await ownerPrisma.plan.upsert({
      where: { code: 'trial' },
      update: { name: 'Trial', maxOutlets: 2, maxUsers: 10, priceMonthlyPaise: 0 },
      create: {
        code: 'trial',
        name: 'Trial',
        maxOutlets: 2,
        maxUsers: 10,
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
    const keys = await redis.keys('ratelimit:*');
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
      await ownerPrisma.importJob.deleteMany({ where: { tenantId } });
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

  it('returns effective channel prices, outlet availability, hides archived rows, supports ETag 304, and allows Cashier PIN token', async () => {
    const owner = await signupOwner('POS Contract Bistro', 'POS Owner');
    const otherTenant = await signupOwner('Other Tenant Bistro', 'Other Owner');
    const tenantId = owner.user.tenantId;

    const outlet1 = await ownerPrisma.outlet.create({
      data: {
        tenantId,
        name: 'Outlet One',
        code: `O1${randomInt(1000, 9999)}`,
        businessType: 'RESTAURANT',
        modules: {},
        settings: { pricesIncludeGst: true },
      },
    });
    const outlet2 = await ownerPrisma.outlet.create({
      data: {
        tenantId,
        name: 'Outlet Two',
        code: `O2${randomInt(1000, 9999)}`,
        businessType: 'RESTAURANT',
        modules: {},
        settings: { pricesIncludeGst: false },
      },
    });

    const channels = (
      await request(app.getHttpServer())
        .get('/sales-channels')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .expect(200)
    ).body as SalesChannel[];
    const online = channels.find((c) => c.code === 'ONLINE')!;

    const taxes = (
      await request(app.getHttpServer())
        .get('/tax-rules')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .expect(200)
    ).body as TaxRule[];
    const gst5 = taxes.find((t) => t.rateBp === 500)!;

    const activeCat = (
      await request(app.getHttpServer())
        .post('/categories')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ name: 'Starters' })
        .expect(201)
    ).body as MenuCategory;

    const archivedCat = (
      await request(app.getHttpServer())
        .post('/categories')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ name: 'Old Category' })
        .expect(201)
    ).body as MenuCategory;

    const addonGroup = (
      await request(app.getHttpServer())
        .post('/addon-groups')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          name: 'Dips',
          minSelect: 0,
          maxSelect: 2,
          addons: [
            { name: 'Mint Dip', pricePaise: 2000, foodType: 'VEG' },
            { name: 'Archived Dip', pricePaise: 1500, foodType: 'VEG' },
          ],
        })
        .expect(201)
    ).body as AddonGroupWithAddons;

    // Archive second addon via replace-by-id
    await request(app.getHttpServer())
      .patch(`/addon-groups/${addonGroup.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        addons: [
          {
            id: addonGroup.addons[0].id,
            name: 'Mint Dip',
            pricePaise: 2000,
            foodType: 'VEG',
          },
        ],
      })
      .expect(200);

    const activeItem = (
      await request(app.getHttpServer())
        .post('/items')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          categoryId: activeCat.id,
          name: 'Paneer Tikka',
          foodType: 'VEG',
          taxRuleId: gst5.id,
          variants: [
            {
              name: 'Regular',
              pricePaise: 20000,
              channelPrices: [{ channelId: online.id, pricePaise: 23000 }],
            },
            { name: 'To Archive', pricePaise: 30000 },
          ],
          addonGroupIds: [addonGroup.id],
        })
        .expect(201)
    ).body as MenuItemResponse;

    // Archive second variant via replace-by-id
    await request(app.getHttpServer())
      .patch(`/items/${activeItem.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        variants: [
          {
            id: activeItem.variants[0].id,
            name: 'Regular',
            pricePaise: 20000,
            channelPrices: [{ channelId: online.id, pricePaise: 23000 }],
          },
        ],
      })
      .expect(200);

    // Create an archived item and an item in an archived category
    const archivedItem = (
      await request(app.getHttpServer())
        .post('/items')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          categoryId: activeCat.id,
          name: 'Hidden Dish',
          foodType: 'VEG',
          taxRuleId: gst5.id,
          variants: [{ name: 'Regular', pricePaise: 10000 }],
        })
        .expect(201)
    ).body as MenuItemResponse;
    await request(app.getHttpServer())
      .post(`/items/${archivedItem.id}/archive`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post(`/items`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        categoryId: archivedCat.id,
        name: 'Orphaned Dish',
        foodType: 'VEG',
        taxRuleId: gst5.id,
        variants: [{ name: 'Regular', pricePaise: 10000 }],
      })
      .expect(201);
    await ownerPrisma.menuCategory.update({
      where: { id: archivedCat.id },
      data: { archivedAt: new Date() },
    });

    // Mark activeItem unavailable on outlet1 only
    await request(app.getHttpServer())
      .put(`/items/${activeItem.id}/availability`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ outletId: outlet1.id, isAvailable: false })
      .expect(200);

    // Create Cashier assigned ONLY to outlet1, and sign in with PIN
    const cashierRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId, name: 'Cashier' },
    });
    const cashierUsername = `cashier_${randomUUID().slice(0, 6)}`;
    const cashierPinHash = await argon2.hash('2468');
    const cashierUser = await ownerPrisma.appUser.create({
      data: {
        tenantId,
        name: 'PIN Cashier',
        username: cashierUsername,
        phone: nextPhone(),
        roleId: cashierRole.id,
        pinHash: cashierPinHash,
        status: 'ACTIVE',
      },
    });
    await ownerPrisma.userOutlet.create({
      data: { tenantId, userId: cashierUser.id, outletId: outlet1.id },
    });

    const pinLoginRes = (
      await request(app.getHttpServer())
        .post('/auth/pin-login')
        .send({ outletCode: outlet1.code, username: cashierUsername, pin: '2468' })
        .expect(200)
    ).body as AuthTokensResponse;
    const cashierToken = pinLoginRes.accessToken;

    // Cashier allowed on assigned outlet1 (DINE_IN -> default price 20000)
    const dineInRes = await request(app.getHttpServer())
      .get(`/menu/pos?outletId=${outlet1.id}&channel=DINE_IN`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(200);

    const dineInBody = dineInRes.body as PosMenuResponse;
    const etag1 = dineInRes.headers['etag'];
    expect(etag1).toBe(`"menu-v${dineInBody.menuVersion}-${outlet1.id}-DINE_IN"`);
    expect(dineInBody.settings.pricesIncludeGst).toBe(true);
    expect(dineInBody.categories.map((c) => c.name)).toEqual(['Starters']);
    expect(dineInBody.items).toHaveLength(1);
    expect(dineInBody.items[0].isAvailable).toBe(false);
    expect(dineInBody.items[0].taxRateBp).toBe(500);
    expect(dineInBody.items[0].variants).toHaveLength(1);
    expect(dineInBody.items[0].variants[0].pricePaise).toBe(20000);
    expect(dineInBody.addonGroups[0].addons).toHaveLength(1);
    expect(dineInBody.addonGroups[0].addons[0].name).toBe('Mint Dip');

    // If-None-Match returns 304
    await request(app.getHttpServer())
      .get(`/menu/pos?outletId=${outlet1.id}&channel=DINE_IN`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .set('If-None-Match', etag1)
      .expect(304);

    // Polling /menu/version returns same menuVersion
    const version1 = (
      await request(app.getHttpServer())
        .get(`/menu/version?outletId=${outlet1.id}`)
        .set('Authorization', `Bearer ${cashierToken}`)
        .expect(200)
    ).body as MenuVersionResponse;
    expect(version1.menuVersion).toBe(dineInBody.menuVersion);

    // Cashier denied on unassigned outlet2 (403)
    await request(app.getHttpServer())
      .get(`/menu/pos?outletId=${outlet2.id}&channel=DINE_IN`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(403);

    // Owner checks outlet2 ONLINE -> effective price 23000, available true, pricesIncludeGst false
    const onlineRes = await request(app.getHttpServer())
      .get(`/menu/pos?outletId=${outlet2.id}&channel=ONLINE`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const onlineBody = onlineRes.body as PosMenuResponse;
    expect(onlineBody.settings.pricesIncludeGst).toBe(false);
    expect(onlineBody.items[0].isAvailable).toBe(true);
    expect(onlineBody.items[0].variants[0].pricePaise).toBe(23000);

    // Other tenant denied (404)
    await request(app.getHttpServer())
      .get(`/menu/pos?outletId=${outlet1.id}&channel=DINE_IN`)
      .set('Authorization', `Bearer ${otherTenant.accessToken}`)
      .expect(404);
    await request(app.getHttpServer())
      .get(`/menu/version?outletId=${outlet1.id}`)
      .set('Authorization', `Bearer ${otherTenant.accessToken}`)
      .expect(404);

    // After a menu write (toggle back to available), menuVersion increments and old ETag returns 200
    await request(app.getHttpServer())
      .put(`/items/${activeItem.id}/availability`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ outletId: outlet1.id, isAvailable: true })
      .expect(200);

    const afterWriteRes = await request(app.getHttpServer())
      .get(`/menu/pos?outletId=${outlet1.id}&channel=DINE_IN`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .set('If-None-Match', etag1)
      .expect(200);
    const afterBody = afterWriteRes.body as PosMenuResponse;
    expect(afterBody.menuVersion).toBe(dineInBody.menuVersion + 1);
    expect(afterBody.items[0].isAvailable).toBe(true);
  });

  it('logs response time for a 500-item menu (non-failing timing check)', async () => {
    const owner = await signupOwner('500 Item Bistro', 'Scale Owner');
    const tenantId = owner.user.tenantId;

    const outlet = await ownerPrisma.outlet.create({
      data: {
        tenantId,
        name: 'Scale Outlet',
        code: `SC${randomInt(1000, 9999)}`,
        businessType: 'RESTAURANT',
        modules: {},
        settings: {},
      },
    });

    const taxRule = await ownerPrisma.taxRule.findFirstOrThrow({
      where: { tenantId, rateBp: 500 },
    });
    const category = await ownerPrisma.menuCategory.create({
      data: { tenantId, name: 'Scale Category', sortOrder: 0 },
    });

    const itemRows = Array.from({ length: 500 }, (_, i) => ({
      id: randomUUID(),
      tenantId,
      categoryId: category.id,
      name: `Scale Item ${i + 1}`,
      foodType: 'VEG' as const,
      taxRuleId: taxRule.id,
      sortOrder: i,
    }));
    await ownerPrisma.menuItem.createMany({ data: itemRows });
    await ownerPrisma.variant.createMany({
      data: itemRows.map((item, i) => ({
        tenantId,
        itemId: item.id,
        name: 'Regular',
        pricePaise: 10000 + i * 100,
        sortOrder: 0,
      })),
    });

    const startMs = performance.now();
    const res = await request(app.getHttpServer())
      .get(`/menu/pos?outletId=${outlet.id}&channel=DINE_IN`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .expect(200);
    const elapsedMs = Math.round(performance.now() - startMs);

    const body = res.body as PosMenuResponse;
    expect(body.items).toHaveLength(500);
    console.log(`[POS Menu 500-item timing] GET /menu/pos responded in ${elapsedMs}ms`);
  });
});
