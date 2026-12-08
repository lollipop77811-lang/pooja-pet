import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { randomInt, randomUUID } from 'crypto';
import { Decimal } from 'decimal.js';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { GLOBAL_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { StockOutboxService } from '../src/inventory/stock-outbox.service.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';

describe('Stock Reports Integration Tests', () => {
  let app: INestApplication<App>;
  let ownerPrisma: PrismaMigrateService;
  let jwtService: JwtService;
  let stockOutboxService: StockOutboxService;
  let trialPlanId: string;

  const createdTenantIds: string[] = [];

  function nextPhone(): string {
    return `+919${randomInt(100_000_000, 999_999_999)}`;
  }

  beforeAll(async () => {
    process.env.DISABLE_OUTBOX_WORKER = 'true';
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
    stockOutboxService = app.get(StockOutboxService);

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
    await stockOutboxService.stopWorker();
    for (const tenantId of createdTenantIds) {
      await ownerPrisma.tenant.delete({ where: { id: tenantId } }).catch(() => undefined);
    }
    await app.close();
  });

  it('computes all 6 stock reports accurately with opening+movements==closing, permissions, and exports', async () => {
    const tenant = await ownerPrisma.tenant.create({
      data: { name: 'Stock Reports Kitchen', planId: trialPlanId },
    });
    createdTenantIds.push(tenant.id);

    for (const roleName of ['Owner', 'Store', 'Cashier']) {
      const role = await ownerPrisma.role.create({
        data: { tenantId: tenant.id, name: roleName, isSystem: true },
      });
      for (const code of SYSTEM_ROLE_PERMISSIONS[roleName] ?? []) {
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
        name: 'Owner',
        username: `owner_${ownerId.slice(0, 8)}`,
        phone: nextPhone(),
        roleId: ownerRole.id,
        status: 'ACTIVE',
      },
    });
    const ownerToken = jwtService.sign({
      userId: ownerId,
      tenantId: tenant.id,
      role: 'Owner',
      permissions: SYSTEM_ROLE_PERMISSIONS.Owner ?? [],
    });

    const storeRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: tenant.id, name: 'Store' },
    });
    const storeId = randomUUID();
    await ownerPrisma.appUser.create({
      data: {
        id: storeId,
        tenantId: tenant.id,
        name: 'Store Staff',
        username: `store_${storeId.slice(0, 8)}`,
        phone: nextPhone(),
        roleId: storeRole.id,
        status: 'ACTIVE',
      },
    });

    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Main Outlet', businessType: 'RESTAURANT' })
      .expect(201);
    const outletId = (outletRes.body as { id: string }).id;

    await ownerPrisma.userOutlet.create({
      data: { tenantId: tenant.id, userId: storeId, outletId },
    });
    const storeToken = jwtService.sign({
      userId: storeId,
      tenantId: tenant.id,
      role: 'Store',
      permissions: SYSTEM_ROLE_PERMISSIONS.Store ?? [],
    });

    // Seed ingredient, supplier, purchase, wastage, adjustment, stock count, and menu sale
    const ingRes = await request(app.getHttpServer())
      .post('/ingredients')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Paneer', baseUnit: 'G', category: 'Dairy' })
      .expect(201);
    const paneer = ingRes.body as { id: string; units: Array<{ id: string; name: string }> };
    const gUnit = paneer.units.find((u) => u.name === 'g')!;
    const kgUnit = paneer.units.find((u) => u.name === 'kg')!;

    await request(app.getHttpServer())
      .post('/stock/opening')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        outletId,
        lines: [{ ingredientId: paneer.id, qty: '1000', unitId: gUnit.id, unitCostPaise: 50 }],
      })
      .expect(201);

    const supRes = await request(app.getHttpServer())
      .post('/suppliers')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Fresh Dairy' })
      .expect(201);
    const supplierId = (supRes.body as { id: string }).id;

    const todayIst = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

    const purRes = await request(app.getHttpServer())
      .post('/purchases')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        outletId,
        supplierId,
        invoiceNo: 'PUR-001',
        invoiceDate: todayIst,
        lines: [{ ingredientId: paneer.id, unitId: kgUnit.id, qty: '2', unitPricePaise: 50_000 }],
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/purchases/${(purRes.body as { id: string }).id}/post`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    // Wastage 100g
    await request(app.getHttpServer())
      .post('/stock/wastage')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        outletId,
        lines: [{ ingredientId: paneer.id, unitId: gUnit.id, qty: '100', reason: 'SPOILED' }],
      })
      .expect(201);

    // Adjustment -50g
    await request(app.getHttpServer())
      .post('/stock/adjustments')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        outletId,
        lines: [{ ingredientId: paneer.id, unitId: gUnit.id, qtyDelta: '-50', reason: 'Trimming loss' }],
      })
      .expect(201);

    // Menu + recipe + sale of 2 portions (200g each = 400g) + uncosted Water
    const taxRule = await ownerPrisma.taxRule.create({
      data: { tenantId: tenant.id, name: 'GST 5%', rateBp: 500, isDefault: true },
    });
    const channel = await ownerPrisma.salesChannel.create({
      data: { tenantId: tenant.id, code: 'DINE_IN', name: 'Dine In' },
    });
    const cat = await ownerPrisma.menuCategory.create({
      data: { tenantId: tenant.id, name: 'Mains' },
    });
    const tikkaItem = await ownerPrisma.menuItem.create({
      data: { tenantId: tenant.id, categoryId: cat.id, name: 'Paneer Tikka', taxRuleId: taxRule.id },
    });
    const tikkaVar = await ownerPrisma.variant.create({
      data: { tenantId: tenant.id, itemId: tikkaItem.id, name: 'Half', pricePaise: 20_000 },
    });
    const waterItem = await ownerPrisma.menuItem.create({
      data: { tenantId: tenant.id, categoryId: cat.id, name: 'Water', taxRuleId: taxRule.id },
    });
    const waterVar = await ownerPrisma.variant.create({
      data: { tenantId: tenant.id, itemId: waterItem.id, name: 'Bottle', pricePaise: 2_000 },
    });

    await request(app.getHttpServer())
      .put(`/recipes/variant/${tikkaVar.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ lines: [{ ingredientId: paneer.id, unitId: gUnit.id, qty: '200' }] })
      .expect(200);

    const ordRes = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        clientId: randomUUID(),
        outletId,
        orderType: 'TAKEAWAY',
        channelCode: channel.code,
        items: [
          { clientId: randomUUID(), variantId: tikkaVar.id, qty: 2 },
          { clientId: randomUUID(), variantId: waterVar.id, qty: 1 },
        ],
      })
      .expect(201);
    const ord = ordRes.body as {
      id: string;
      version: number;
      totals: { grandTotalPaise: number };
    };
    await request(app.getHttpServer())
      .post(`/orders/${ord.id}/settle`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        version: ord.version,
        payments: [{ clientId: randomUUID(), method: 'CASH', amountPaise: ord.totals.grandTotalPaise }],
      })
      .expect(200);

    await stockOutboxService.processPendingOutboxEvents(tenant.id);

    // Physical count: system has 1000 + 2000 - 100 - 50 - 400 = 2450g; counted = 2400g (-50g variance)
    const countRes = await request(app.getHttpServer())
      .post('/stock-counts')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ outletId })
      .expect(201);
    const countId = (countRes.body as { id: string }).id;
    await request(app.getHttpServer())
      .patch(`/stock-counts/${countId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ lines: [{ ingredientId: paneer.id, unitId: gUnit.id, countedQty: '2400' }] })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/stock-counts/${countId}/post`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    const qs = `outletIds=${outletId}&fromDate=${todayIst}&toDate=${todayIst}`;

    // 1. stock-summary: opening + movements === closing
    const summaryRes = await request(app.getHttpServer())
      .get(`/reports/stock-summary?${qs}`)
      .set('Authorization', `Bearer ${storeToken}`)
      .expect(200);
    const sumRow = (
      summaryRes.body as { rows: Array<Record<string, string | number>> }
    ).rows[0];
    const openPlusMovs = new Decimal(String(sumRow.openingQty))
      .plus(String(sumRow.purchasesQty))
      .plus(String(sumRow.salesQty))
      .plus(String(sumRow.wastageQty))
      .plus(String(sumRow.adjustmentsAndCountsQty));
    expect(openPlusMovs.toFixed(3)).toBe(sumRow.closingQty);
    expect(sumRow.closingQty).toBe('2400.000');

    const openValPlusMovs =
      Number(sumRow.openingValuePaise) +
      Number(sumRow.purchasesValuePaise) +
      Number(sumRow.salesValuePaise) +
      Number(sumRow.wastageValuePaise) +
      Number(sumRow.adjustmentsAndCountsValuePaise);
    expect(openValPlusMovs).toBe(sumRow.closingValuePaise);

    // Store role (stock.view without report.view) CANNOT access daily-sales
    await request(app.getHttpServer())
      .get(`/reports/daily-sales?${qs}`)
      .set('Authorization', `Bearer ${storeToken}`)
      .expect(403);

    // 2. consumption
    const consRes = await request(app.getHttpServer())
      .get(`/reports/consumption?${qs}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const consRow = (consRes.body as { rows: Array<{ qtyUsed: string; topItems: string }> }).rows[0];
    expect(consRow.qtyUsed).toBe('400.000');
    expect(consRow.topItems).toContain('Paneer Tikka');

    // 3. wastage
    const wasteRes = await request(app.getHttpServer())
      .get(`/reports/wastage?${qs}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect((wasteRes.body as { rows: Array<{ qty: string }> }).rows[0].qty).toBe('100.000');

    // 4. purchases
    const purRepRes = await request(app.getHttpServer())
      .get(`/reports/purchases?${qs}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect((purRepRes.body as { rows: Array<{ qtyBase: string }> }).rows[0].qtyBase).toBe('2000.000');

    // 5. food-cost + itemsWithoutRecipes
    const fcRes = await request(app.getHttpServer())
      .get(`/reports/food-cost?${qs}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const fcBody = fcRes.body as {
      rows: Array<{ itemName: string; theoreticalCostPaise: number }>;
      sections: { itemsWithoutRecipes: Array<{ itemName: string }> };
    };
    const tikkaFc = fcBody.rows.find((r) => r.itemName === 'Paneer Tikka');
    expect(tikkaFc?.theoreticalCostPaise).toBe(20_000);
    expect(fcBody.sections.itemsWithoutRecipes.map((i) => i.itemName)).toContain('Water');

    // 6. variance
    const varRes = await request(app.getHttpServer())
      .get(`/reports/variance?${qs}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const varRow = (
      varRes.body as { rows: Array<{ theoreticalQty: string; countedQty: string; varianceQty: string }> }
    ).rows[0];
    expect(varRow.theoreticalQty).toBe('2450.000');
    expect(varRow.countedQty).toBe('2400.000');
    expect(varRow.varianceQty).toBe('-50.000');

    // Export check (CSV)
    await request(app.getHttpServer())
      .get(`/reports/stock-summary/export?${qs}&format=csv`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
  }, 60_000);
});
