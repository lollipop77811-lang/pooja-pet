import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { GLOBAL_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';

describe('Recipes Integration Tests', () => {
  let app: INestApplication<App>;
  let ownerPrisma: PrismaMigrateService;
  let jwtService: JwtService;
  let trialPlanId: string;

  const createdTenantIds: string[] = [];

  function nextPhone(): string {
    return `+919${randomInt(100_000_000, 999_999_999)}`;
  }

  async function createTenantWithOwner(name: string) {
    const tenant = await ownerPrisma.tenant.create({
      data: { name, planId: trialPlanId },
    });
    createdTenantIds.push(tenant.id);

    for (const roleName of ['Owner', 'Manager', 'Cashier', 'Store']) {
      const role = await ownerPrisma.role.create({
        data: { tenantId: tenant.id, name: roleName, isSystem: true },
      });
      const perms = SYSTEM_ROLE_PERMISSIONS[roleName] ?? [];
      for (const code of perms) {
        const perm = await ownerPrisma.permission.findUniqueOrThrow({ where: { code } });
        await ownerPrisma.rolePermission.create({
          data: { roleId: role.id, permissionId: perm.id },
        });
      }
    }

    const ownerRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: tenant.id, name: 'Owner' },
    });
    const ownerId = randomUUID();
    await ownerPrisma.appUser.create({
      data: {
        id: ownerId,
        tenantId: tenant.id,
        name: `${name} Owner`,
        username: `owner_${ownerId.slice(0, 8)}`,
        phone: nextPhone(),
        roleId: ownerRole.id,
        status: 'ACTIVE',
      },
    });

    const accessToken = jwtService.sign({
      userId: ownerId,
      tenantId: tenant.id,
      role: 'Owner',
      permissions: SYSTEM_ROLE_PERMISSIONS.Owner ?? [],
    });

    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: `${name} Outlet`,
        businessType: 'RESTAURANT',
      })
      .expect(201);
    const outletId = (outletRes.body as { id: string }).id;
    await ownerPrisma.outlet.update({
      where: { id: outletId },
      data: { settings: { pricesIncludeGst: true, gstScheme: 'REGULAR' } },
    });

    return { tenantId: tenant.id, ownerId, outletId, accessToken };
  }

  beforeAll(async () => {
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

    ownerPrisma = app.get(PrismaMigrateService);
    jwtService = app.get(JwtService);

    for (const perm of GLOBAL_PERMISSIONS) {
      await ownerPrisma.permission.upsert({
        where: { code: perm.code },
        update: { description: perm.description },
        create: { code: perm.code, description: perm.description },
      });
    }

    const trialPlan = await ownerPrisma.plan.upsert({
      where: { code: 'TRIAL' },
      update: {},
      create: {
        code: 'TRIAL',
        name: 'Trial',
        maxOutlets: 5,
        maxUsers: 20,
        modules: { pos: true, inventory: true },
        priceMonthlyPaise: 0,
      },
    });
    trialPlanId = trialPlan.id;
  }, 60_000);

  afterAll(async () => {
    for (const tenantId of createdTenantIds) {
      await ownerPrisma.tenant.delete({ where: { id: tenantId } }).catch(() => undefined);
    }
    await app.close();
  });

  it('supports unit conversion, replace-by-ingredient, copy with multiplier, cost & food cost %, missing list, import errors, and isolation', async () => {
    const t1 = await createTenantWithOwner('Recipe Kitchen 1');
    const t2 = await createTenantWithOwner('Recipe Kitchen 2');

    // Seed TaxRule (5% GST = 500 bp), SalesChannel (ZOMATO), Category, MenuItem with 2 Variants (Half, Full), and AddonGroup + Addon
    const taxRule = await ownerPrisma.taxRule.create({
      data: {
        tenantId: t1.tenantId,
        name: 'GST 5%',
        rateBp: 500,
        isDefault: true,
      },
    });

    const zomatoChannel = await ownerPrisma.salesChannel.create({
      data: {
        tenantId: t1.tenantId,
        code: 'ZOMATO',
        name: 'Zomato',
        sortOrder: 1,
      },
    });

    const catMain = await ownerPrisma.menuCategory.create({
      data: { tenantId: t1.tenantId, name: 'Main Course', sortOrder: 1 },
    });
    const catBeverages = await ownerPrisma.menuCategory.create({
      data: { tenantId: t1.tenantId, name: 'Beverages', sortOrder: 2 },
    });

    const paneerItem = await ownerPrisma.menuItem.create({
      data: {
        tenantId: t1.tenantId,
        categoryId: catMain.id,
        name: 'Paneer Tikka',
        taxRuleId: taxRule.id,
      },
    });

    // Half = ₹210.00 (21000 paise) GST inclusive at 5% -> net = roundHalfUp(21000 * 10000 / 10500) = 20000 paise
    const halfVariant = await ownerPrisma.variant.create({
      data: {
        tenantId: t1.tenantId,
        itemId: paneerItem.id,
        name: 'Half',
        pricePaise: 21_000,
      },
    });

    // Full = ₹420.00 (42000 paise) default, Zomato = ₹525.00 (52500 paise -> net 50000 paise)
    const fullVariant = await ownerPrisma.variant.create({
      data: {
        tenantId: t1.tenantId,
        itemId: paneerItem.id,
        name: 'Full',
        pricePaise: 42_000,
      },
    });
    await ownerPrisma.channelPrice.create({
      data: {
        tenantId: t1.tenantId,
        variantId: fullVariant.id,
        channelId: zomatoChannel.id,
        pricePaise: 52_500,
      },
    });

    const lassiItem = await ownerPrisma.menuItem.create({
      data: {
        tenantId: t1.tenantId,
        categoryId: catBeverages.id,
        name: 'Sweet Lassi',
        taxRuleId: taxRule.id,
      },
    });
    await ownerPrisma.variant.create({
      data: {
        tenantId: t1.tenantId,
        itemId: lassiItem.id,
        name: 'Regular',
        pricePaise: 10_500,
      },
    });

    const addonGroup = await ownerPrisma.addonGroup.create({
      data: { tenantId: t1.tenantId, name: 'Extras' },
    });
    await ownerPrisma.itemAddonGroup.create({
      data: { tenantId: t1.tenantId, itemId: paneerItem.id, groupId: addonGroup.id },
    });
    const extraCheeseAddon = await ownerPrisma.addon.create({
      data: {
        tenantId: t1.tenantId,
        groupId: addonGroup.id,
        name: 'Extra Cheese',
        pricePaise: 5_000,
      },
    });

    // Create Ingredients: Paneer (G, default g & kg) and Cream (ML, default ml & litre)
    const paneerIngRes = await request(app.getHttpServer())
      .post('/ingredients')
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .send({ name: 'Paneer', baseUnit: 'G', category: 'Dairy' })
      .expect(201);
    const paneerIng = paneerIngRes.body as {
      id: string;
      units: Array<{ id: string; name: string }>;
    };
    const gUnit = paneerIng.units.find((u) => u.name === 'g')!;
    const kgUnit = paneerIng.units.find((u) => u.name === 'kg')!;

    const creamIngRes = await request(app.getHttpServer())
      .post('/ingredients')
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .send({ name: 'Fresh Cream', baseUnit: 'ML', category: 'Dairy' })
      .expect(201);
    const creamIng = creamIngRes.body as {
      id: string;
      units: Array<{ id: string; name: string }>;
    };
    const mlUnit = creamIng.units.find((u) => u.name === 'ml')!;

    // Seed stock balances with avgCostPaise:
    // Paneer: 50 paise per g (₹500/kg), Fresh Cream: 30 paise per ml (₹300/L)
    await ownerPrisma.stockBalance.createMany({
      data: [
        {
          tenantId: t1.tenantId,
          outletId: t1.outletId,
          ingredientId: paneerIng.id,
          qtyBase: '5000.000',
          avgCostPaise: '50.0000',
          valuePaise: 250_000,
        },
        {
          tenantId: t1.tenantId,
          outletId: t1.outletId,
          ingredientId: creamIng.id,
          qtyBase: '2000.000',
          avgCostPaise: '30.0000',
          valuePaise: 60_000,
        },
      ],
    });

    // 1. PUT /recipes/variant/:variantId with unit conversion (0.2 kg -> 200.000 g) + wastage (5% = 500 bp)
    // and duplicate ingredientId to verify replace-by-ingredient behaviour
    const putHalfRes = await request(app.getHttpServer())
      .put(`/recipes/variant/${halfVariant.id}?outletId=${t1.outletId}`)
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .send({
        notes: 'Marinate 30 mins',
        lines: [
          { ingredientId: paneerIng.id, qty: '0.1', unitId: kgUnit.id, wastageBp: 0 },
          { ingredientId: paneerIng.id, qty: '0.2', unitId: kgUnit.id, wastageBp: 500 },
        ],
      })
      .expect(200);

    const halfRecipe = putHalfRes.body as {
      hasRecipe: boolean;
      theoreticalCostPaise: number;
      defaultNetSellingPricePaise: number;
      defaultFoodCostPercent: number;
      lines: Array<{ qtyBase: string; effectiveQtyBase: string; lineCostPaise: number }>;
    };
    expect(halfRecipe.hasRecipe).toBe(true);
    expect(halfRecipe.lines).toHaveLength(1);
    // 0.2 kg = 200.000 g; +5% wastage = 210.000 g; cost = 210 * 50 = 10500 paise
    expect(halfRecipe.lines[0].qtyBase).toBe('200.000');
    expect(halfRecipe.lines[0].effectiveQtyBase).toBe('210.000');
    expect(halfRecipe.theoreticalCostPaise).toBe(10_500);
    // Net selling price = 20000 paise (21000 inclusive of 5% GST) -> food cost % = 10500 / 20000 * 100 = 52.5%
    expect(halfRecipe.defaultNetSellingPricePaise).toBe(20_000);
    expect(halfRecipe.defaultFoodCostPercent).toBe(52.5);

    // Verify audit log written for RECIPE_UPSERTED
    const upsertAudit = await ownerPrisma.auditLog.findFirst({
      where: { tenantId: t1.tenantId, action: 'RECIPE_UPSERTED' },
    });
    expect(upsertAudit).not.toBeNull();

    // 2. POST /recipes/copy { fromVariantId, toVariantId, multiplier: "2" } -> Full = Half x 2
    const copyRes = await request(app.getHttpServer())
      .post(`/recipes/copy?outletId=${t1.outletId}`)
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .send({
        fromVariantId: halfVariant.id,
        toVariantId: fullVariant.id,
        multiplier: '2',
      })
      .expect(200);

    const fullRecipe = copyRes.body as {
      theoreticalCostPaise: number;
      defaultNetSellingPricePaise: number;
      defaultFoodCostPercent: number;
      channelPrices: Array<{
        channelCode: string;
        sellingPricePaise: number;
        netSellingPricePaise: number;
        foodCostPercent: number;
      }>;
      lines: Array<{ qtyBase: string; effectiveQtyBase: string }>;
    };
    expect(fullRecipe.lines[0].qtyBase).toBe('400.000');
    expect(fullRecipe.lines[0].effectiveQtyBase).toBe('420.000');
    // 420 * 50 = 21000 paise
    expect(fullRecipe.theoreticalCostPaise).toBe(21_000);
    expect(fullRecipe.defaultNetSellingPricePaise).toBe(40_000);
    expect(fullRecipe.defaultFoodCostPercent).toBe(52.5);

    const zomatoPricing = fullRecipe.channelPrices.find((c) => c.channelCode === 'ZOMATO');
    expect(zomatoPricing).toBeDefined();
    expect(zomatoPricing?.sellingPricePaise).toBe(52_500);
    expect(zomatoPricing?.netSellingPricePaise).toBe(50_000);
    // 21000 / 50000 * 100 = 42%
    expect(zomatoPricing?.foodCostPercent).toBe(42);

    // 3. PUT /recipes/addon/:addonId
    const addonRes = await request(app.getHttpServer())
      .put(`/recipes/addon/${extraCheeseAddon.id}?outletId=${t1.outletId}`)
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .send({
        lines: [{ ingredientId: creamIng.id, qty: '50', unitId: mlUnit.id }],
      })
      .expect(200);
    const addonRecipe = addonRes.body as {
      targetType: string;
      theoreticalCostPaise: number;
      defaultFoodCostPercent: number;
    };
    expect(addonRecipe.targetType).toBe('ADDON');
    // 50 ml * 30 paise = 1500 paise; selling = 5000 paise -> 30%
    expect(addonRecipe.theoreticalCostPaise).toBe(1_500);
    expect(addonRecipe.defaultFoodCostPercent).toBe(30);

    // 4. GET /recipes?categoryId&missing=true
    const missingAllRes = await request(app.getHttpServer())
      .get('/recipes?missing=true')
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .expect(200);
    const missingBody = missingAllRes.body as {
      items: Array<{ targetType: string; itemName: string; name: string; hasRecipe: boolean }>;
      summary: { total: number; withRecipe: number; missingRecipe: number };
    };
    expect(missingBody.summary.total).toBe(4); // Half, Full, Regular, Extra Cheese
    expect(missingBody.summary.withRecipe).toBe(3);
    expect(missingBody.summary.missingRecipe).toBe(1);
    expect(missingBody.items).toHaveLength(1);
    expect(missingBody.items[0].itemName).toBe('Sweet Lassi');
    expect(missingBody.items[0].hasRecipe).toBe(false);

    // Filter by Main Course category with missing=false
    const mainWithRecipeRes = await request(app.getHttpServer())
      .get(`/recipes?categoryId=${catMain.id}&missing=false`)
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .expect(200);
    const mainBody = mainWithRecipeRes.body as {
      items: Array<{ targetType: string; name: string }>;
    };
    expect(mainBody.items.length).toBe(3); // Half, Full, and Extra Cheese addon linked to Paneer Tikka

    // 5. Recipe import from CSV: first with invalid rows -> errors returned, confirm blocked; then valid CSV -> preview & confirm
    const badCsv = [
      'Category,Item,Variant (or Add-on),Ingredient,Quantity,Unit,Wastage %',
      'Beverages,Sweet Lassi,Regular,UnknownIng,100,g,0',
      'Beverages,Sweet Lassi,Regular,Fresh Cream,-5,ml,0',
      'Beverages,Sweet Lassi,Regular,Fresh Cream,200,box,0',
    ].join('\n');

    const badPreviewRes = await request(app.getHttpServer())
      .post('/recipes/import/preview')
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .attach('file', Buffer.from(badCsv, 'utf8'), {
        filename: 'bad-recipes.csv',
        contentType: 'text/csv',
      })
      .expect(200);

    const badPreview = badPreviewRes.body as {
      jobId: string;
      summary: { totalRows: number; validRows: number; errorCount: number };
      errors: Array<{ row: number; message: string }>;
    };
    expect(badPreview.summary.errorCount).toBe(3);
    expect(badPreview.errors).toHaveLength(3);

    await request(app.getHttpServer())
      .post(`/recipes/import/${badPreview.jobId}/confirm`)
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .expect(400);

    const validCsv = [
      'Category,Item,Variant (or Add-on),Ingredient,Quantity,Unit,Wastage %',
      'Beverages,Sweet Lassi,Regular,Fresh Cream,100,ml,10',
    ].join('\n');

    const goodPreviewRes = await request(app.getHttpServer())
      .post('/recipes/import/preview')
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .attach('file', Buffer.from(validCsv, 'utf8'), {
        filename: 'good-recipes.csv',
        contentType: 'text/csv',
      })
      .expect(200);

    const goodPreview = goodPreviewRes.body as {
      jobId: string;
      summary: { totalRows: number; validRows: number; errorCount: number };
    };
    expect(goodPreview.summary.validRows).toBe(1);
    expect(goodPreview.summary.errorCount).toBe(0);

    const confirmRes = await request(app.getHttpServer())
      .post(`/recipes/import/${goodPreview.jobId}/confirm`)
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .expect(200);
    expect((confirmRes.body as { summary: { recipesUpdated: number } }).summary.recipesUpdated).toBe(
      1,
    );

    // Now missing=true should have 0 items
    const missingAfterImport = await request(app.getHttpServer())
      .get('/recipes?missing=true')
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .expect(200);
    expect((missingAfterImport.body as { items: unknown[] }).items).toHaveLength(0);

    // 6. Cross-tenant isolation: Tenant 2 cannot read or overwrite Tenant 1's recipes or use Tenant 1's ingredient
    await request(app.getHttpServer())
      .get(`/recipes/variant/${halfVariant.id}`)
      .set('Authorization', `Bearer ${t2.accessToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .put(`/recipes/variant/${halfVariant.id}`)
      .set('Authorization', `Bearer ${t2.accessToken}`)
      .send({
        lines: [{ ingredientId: paneerIng.id, qty: '100', unitId: gUnit.id }],
      })
      .expect(404);
  }, 60_000);
});
