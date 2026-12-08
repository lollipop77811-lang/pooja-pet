import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { parse } from 'csv-parse/sync';
import { randomInt, randomUUID } from 'crypto';
import { Decimal } from 'decimal.js';
import fs from 'fs';
import path from 'path';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { GLOBAL_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { StockOutboxService } from '../src/inventory/stock-outbox.service.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';

interface IngredientCsvRow {
  ingredient: string;
  base_unit: 'G' | 'ML' | 'PC';
  opening_qty: string;
  opening_unit_cost_paise: string;
}

interface RecipeCsvRow {
  item: string;
  variant_or_addon: string;
  ingredient: string;
  qty_base: string;
  wastage_bp: string;
}

interface EventCsvRow {
  step: string;
  type: 'PURCHASE' | 'SALE' | 'CREDIT_NOTE' | 'WASTAGE' | 'COUNT';
  ref: string;
  item_or_ingredient: string;
  variant_or_unit: string;
  qty: string;
  price_paise: string;
  reason: string;
}

interface ClosingStockCsvRow {
  ingredient: string;
  base_unit: string;
  expected_closing_qty: string;
  avg_cost_paise: string;
  closing_value_paise: string;
  counted_qty: string;
  count_variance_qty: string;
}

interface FoodCostCsvRow {
  item: string;
  variant_or_addon: string;
  food_cost_paise: string;
}

function readCsv<T>(fileName: string): T[] {
  const filePath = path.resolve(process.cwd(), 'test/golden', fileName);
  const raw = fs.readFileSync(filePath, 'utf8');
  return parse(raw, { columns: true, skip_empty_lines: true, trim: true }) as T[];
}

describe('Golden Inventory Tests', () => {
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
    await stockOutboxService?.stopWorker();
    for (const tenantId of createdTenantIds) {
      await ownerPrisma?.tenant.delete({ where: { id: tenantId } }).catch(() => undefined);
    }
    await app?.close();
  });

  it('replays golden inventory scenario and compares closing stock, avg cost, value, and food cost', async () => {
    const ingredientsCsv = readCsv<IngredientCsvRow>('ingredients.csv');
    const recipesCsv = readCsv<RecipeCsvRow>('recipes.csv');
    const eventsCsv = readCsv<EventCsvRow>('events.csv');
    const expectedClosingCsv = readCsv<ClosingStockCsvRow>('closing_stock.csv');
    const expectedFoodCostCsv = readCsv<FoodCostCsvRow>('food_cost.csv');

    // Setup tenant, owner, outlet
    const tenant = await ownerPrisma.tenant.create({
      data: { name: 'Golden Inventory Kitchen', planId: trialPlanId },
    });
    createdTenantIds.push(tenant.id);

    for (const roleName of ['Owner', 'Manager']) {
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
        name: 'Golden Owner',
        username: `owner_${ownerId.slice(0, 8)}`,
        phone: nextPhone(),
        roleId: ownerRole.id,
        status: 'ACTIVE',
      },
    });
    const token = jwtService.sign({
      userId: ownerId,
      tenantId: tenant.id,
      role: 'Owner',
      permissions: SYSTEM_ROLE_PERMISSIONS.Owner ?? [],
    });

    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Golden Outlet', businessType: 'RESTAURANT' })
      .expect(201);
    const outletId = (outletRes.body as { id: string }).id;

    // 1. Create ingredients + opening stock via real API
    const ingMap = new Map<string, { id: string; baseUnitId: string }>();
    const openingLines: Array<{
      ingredientId: string;
      unitId: string;
      qty: string;
      unitCostPaise: number;
    }> = [];

    for (const row of ingredientsCsv) {
      const res = await request(app.getHttpServer())
        .post('/ingredients')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: row.ingredient, baseUnit: row.base_unit, category: 'General' })
        .expect(201);
      const ing = res.body as { id: string; units: Array<{ id: string; name: string }> };
      const baseUnitObj = ing.units.find(
        (u) => u.name.toUpperCase() === row.base_unit.toUpperCase(),
      )!;
      ingMap.set(row.ingredient, { id: ing.id, baseUnitId: baseUnitObj.id });
      openingLines.push({
        ingredientId: ing.id,
        unitId: baseUnitObj.id,
        qty: row.opening_qty,
        unitCostPaise: Number(row.opening_unit_cost_paise),
      });
    }

    await request(app.getHttpServer())
      .post('/stock/opening')
      .set('Authorization', `Bearer ${token}`)
      .send({ outletId, lines: openingLines })
      .expect(201);

    // 2. Create menu items, variants, and add-ons, then set recipes via real API
    const taxRule = await ownerPrisma.taxRule.create({
      data: { tenantId: tenant.id, name: 'GST 5%', rateBp: 500, isDefault: true },
    });
    const channel = await ownerPrisma.salesChannel.create({
      data: { tenantId: tenant.id, code: 'DINE_IN', name: 'Dine In' },
    });
    const category = await ownerPrisma.menuCategory.create({
      data: { tenantId: tenant.id, name: 'Mains' },
    });

    const addonGroup = await ownerPrisma.addonGroup.create({
      data: { tenantId: tenant.id, name: 'Addons' },
    });

    const variantMap = new Map<string, string>(); // "item|variant" -> variantId
    const addonMap = new Map<string, string>(); // addonName -> addonId

    // Create distinct items & variants from recipes.csv
    const itemsNeeded = new Set(
      recipesCsv.filter((r) => r.variant_or_addon !== 'ADDON').map((r) => r.item),
    );
    for (const itemName of itemsNeeded) {
      const mItem = await ownerPrisma.menuItem.create({
        data: {
          tenantId: tenant.id,
          categoryId: category.id,
          name: itemName,
          taxRuleId: taxRule.id,
        },
      });
      await ownerPrisma.itemAddonGroup.create({
        data: { tenantId: tenant.id, itemId: mItem.id, groupId: addonGroup.id },
      });
      const variantsForItem = Array.from(
        new Set(
          recipesCsv
            .filter((r) => r.item === itemName && r.variant_or_addon !== 'ADDON')
            .map((r) => r.variant_or_addon),
        ),
      );
      for (const vName of variantsForItem) {
        const v = await ownerPrisma.variant.create({
          data: {
            tenantId: tenant.id,
            itemId: mItem.id,
            name: vName,
            pricePaise: 20_000,
          },
        });
        variantMap.set(`${itemName}|${vName}`, v.id);
      }
    }

    // Create a wrapper item with no recipe for standalone add-on sales (S7)
    const addonWrapperItem = await ownerPrisma.menuItem.create({
      data: {
        tenantId: tenant.id,
        categoryId: category.id,
        name: 'Addon Wrapper',
        taxRuleId: taxRule.id,
      },
    });
    await ownerPrisma.itemAddonGroup.create({
      data: { tenantId: tenant.id, itemId: addonWrapperItem.id, groupId: addonGroup.id },
    });
    const addonWrapperVariant = await ownerPrisma.variant.create({
      data: {
        tenantId: tenant.id,
        itemId: addonWrapperItem.id,
        name: 'STD',
        pricePaise: 0,
      },
    });

    const addonsNeeded = Array.from(
      new Set(recipesCsv.filter((r) => r.variant_or_addon === 'ADDON').map((r) => r.item)),
    );
    for (const aName of addonsNeeded) {
      const a = await ownerPrisma.addon.create({
        data: {
          tenantId: tenant.id,
          groupId: addonGroup.id,
          name: aName,
          pricePaise: 3_000,
        },
      });
      addonMap.set(aName, a.id);
    }

    // Upsert recipes via PUT /recipes/variant/:id and PUT /recipes/addon/:id
    for (const [key, variantId] of variantMap.entries()) {
      const [itemName, vName] = key.split('|');
      const lines = recipesCsv
        .filter((r) => r.item === itemName && r.variant_or_addon === vName)
        .map((r) => {
          const ing = ingMap.get(r.ingredient)!;
          return {
            ingredientId: ing.id,
            unitId: ing.baseUnitId,
            qty: r.qty_base,
            wastageBp: Number(r.wastage_bp || 0),
          };
        });
      await request(app.getHttpServer())
        .put(`/recipes/variant/${variantId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ lines })
        .expect(200);
    }

    for (const [aName, addonId] of addonMap.entries()) {
      const lines = recipesCsv
        .filter((r) => r.item === aName && r.variant_or_addon === 'ADDON')
        .map((r) => {
          const ing = ingMap.get(r.ingredient)!;
          return {
            ingredientId: ing.id,
            unitId: ing.baseUnitId,
            qty: r.qty_base,
            wastageBp: Number(r.wastage_bp || 0),
          };
        });
      await request(app.getHttpServer())
        .put(`/recipes/addon/${addonId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ lines })
        .expect(200);
    }

    // Create supplier for purchases
    const supRes = await request(app.getHttpServer())
      .post('/suppliers')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Golden Supplier' })
      .expect(201);
    const supplierId = (supRes.body as { id: string }).id;

    const todayIst = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

    // Group consecutive SALE rows sharing the same `ref` into one order/invoice
    const saleRefs = new Map<
      string,
      {
        orderId: string;
        invoiceId: string;
        items: Array<{ id: string; variantId: string; itemName: string; variantName: string; qty: number }>;
      }
    >();

    let idx = 0;
    while (idx < eventsCsv.length) {
      const ev = eventsCsv[idx];

      if (ev.type === 'PURCHASE') {
        const ing = ingMap.get(ev.item_or_ingredient)!;
        const pRes = await request(app.getHttpServer())
          .post('/purchases')
          .set('Authorization', `Bearer ${token}`)
          .send({
            outletId,
            supplierId,
            invoiceNo: ev.ref,
            invoiceDate: todayIst,
            lines: [
              {
                ingredientId: ing.id,
                unitId: ing.baseUnitId,
                qty: ev.qty,
                unitPricePaise: Number(ev.price_paise),
              },
            ],
          })
          .expect(201);
        await request(app.getHttpServer())
          .post(`/purchases/${(pRes.body as { id: string }).id}/post`)
          .set('Authorization', `Bearer ${token}`)
          .expect(200);
        idx += 1;
        continue;
      }

      if (ev.type === 'SALE') {
        const ref = ev.ref;
        const saleGroup: EventCsvRow[] = [];
        while (idx < eventsCsv.length && eventsCsv[idx].type === 'SALE' && eventsCsv[idx].ref === ref) {
          saleGroup.push(eventsCsv[idx]);
          idx += 1;
        }

        const dishRows = saleGroup.filter((r) => r.variant_or_unit !== 'ADDON');
        const addonRows = saleGroup.filter((r) => r.variant_or_unit === 'ADDON');

        const orderItems: Array<{
          clientId: string;
          variantId: string;
          qty: number;
          addonIds?: string[];
        }> = [];

        if (dishRows.length === 0 && addonRows.length > 0) {
          // Standalone add-on sale (e.g. S7)
          for (const ar of addonRows) {
            const addonId = addonMap.get(ar.item_or_ingredient)!;
            orderItems.push({
              clientId: randomUUID(),
              variantId: addonWrapperVariant.id,
              qty: Number(ar.qty),
              addonIds: [addonId],
            });
          }
        } else {
          let remainingAddonIds = addonRows.flatMap((ar) => {
            const aId = addonMap.get(ar.item_or_ingredient)!;
            return Array.from({ length: Number(ar.qty) }, () => aId);
          });

          for (const dr of dishRows) {
            const vId = variantMap.get(`${dr.item_or_ingredient}|${dr.variant_or_unit}`)!;
            const qty = Number(dr.qty);
            if (remainingAddonIds.length > 0 && qty > 1) {
              // Attach 1st addon to 1 portion, rest without addon
              orderItems.push({
                clientId: randomUUID(),
                variantId: vId,
                qty: 1,
                addonIds: [remainingAddonIds[0]],
              });
              remainingAddonIds = remainingAddonIds.slice(1);
              orderItems.push({
                clientId: randomUUID(),
                variantId: vId,
                qty: qty - 1,
              });
            } else if (remainingAddonIds.length > 0) {
              orderItems.push({
                clientId: randomUUID(),
                variantId: vId,
                qty,
                addonIds: [remainingAddonIds[0]],
              });
              remainingAddonIds = remainingAddonIds.slice(1);
            } else {
              orderItems.push({
                clientId: randomUUID(),
                variantId: vId,
                qty,
              });
            }
          }
        }

        const ordRes = await request(app.getHttpServer())
          .post('/orders')
          .set('Authorization', `Bearer ${token}`)
          .send({
            clientId: randomUUID(),
            outletId,
            orderType: 'TAKEAWAY',
            channelCode: channel.code,
            items: orderItems,
          });
        if (ordRes.status !== 201) {
          throw new Error(
            `Order ${ref} failed (${ordRes.status}): ${JSON.stringify(ordRes.body)}`,
          );
        }
        const ord = ordRes.body as {
          id: string;
          version: number;
          totals: { grandTotalPaise: number };
          items: Array<{ id: string; variantId: string; itemName: string; variantName: string; qty: number }>;
        };

        const settleRes = await request(app.getHttpServer())
          .post(`/orders/${ord.id}/settle`)
          .set('Authorization', `Bearer ${token}`)
          .send({
            version: ord.version,
            payments: [
              {
                clientId: randomUUID(),
                method: 'CASH',
                amountPaise: ord.totals.grandTotalPaise,
              },
            ],
          })
          .expect(200);
        const invoiceId = (settleRes.body as { invoice: { id: string } }).invoice.id;
        saleRefs.set(ref, { orderId: ord.id, invoiceId, items: ord.items });
        await stockOutboxService.processPendingOutboxEvents(tenant.id);
        continue;
      }

      if (ev.type === 'CREDIT_NOTE') {
        const origSale = saleRefs.get(ev.ref)!;
        const targetItem = origSale.items.find(
          (i) => i.itemName === ev.item_or_ingredient && i.variantName === ev.variant_or_unit,
        )!;
        const approval = await ownerPrisma.approval.create({
          data: {
            tenantId: tenant.id,
            outletId,
            orderId: origSale.orderId,
            action: 'REFUND',
            approvedBy: ownerId,
            requestedBy: ownerId,
            expiresAt: new Date(Date.now() + 10 * 60_000),
          },
        });
        await request(app.getHttpServer())
          .post(`/invoices/${origSale.invoiceId}/credit-notes`)
          .set('Authorization', `Bearer ${token}`)
          .send({
            reason: 'Customer return',
            approvalId: approval.id,
            refundMethod: 'CASH',
            lines: [{ orderItemId: targetItem.id, qty: Number(ev.qty) }],
          })
          .expect(201);
        await stockOutboxService.processPendingOutboxEvents(tenant.id);
        idx += 1;
        continue;
      }

      if (ev.type === 'WASTAGE') {
        const ing = ingMap.get(ev.item_or_ingredient)!;
        await request(app.getHttpServer())
          .post('/stock/wastage')
          .set('Authorization', `Bearer ${token}`)
          .send({
            outletId,
            lines: [
              {
                ingredientId: ing.id,
                unitId: ing.baseUnitId,
                qty: ev.qty,
                reason: ev.reason || 'SPOILED',
              },
            ],
          })
          .expect(201);
        idx += 1;
        continue;
      }

      if (ev.type === 'COUNT') {
        const ing = ingMap.get(ev.item_or_ingredient)!;
        const countRes = await request(app.getHttpServer())
          .post('/stock-counts')
          .set('Authorization', `Bearer ${token}`)
          .send({ outletId })
          .expect(201);
        const countId = (countRes.body as { id: string }).id;
        await request(app.getHttpServer())
          .patch(`/stock-counts/${countId}`)
          .set('Authorization', `Bearer ${token}`)
          .send({
            lines: [{ ingredientId: ing.id, unitId: ing.baseUnitId, countedQty: ev.qty }],
          })
          .expect(200);
        await request(app.getHttpServer())
          .post(`/stock-counts/${countId}/post`)
          .set('Authorization', `Bearer ${token}`)
          .expect(200);
        idx += 1;
        continue;
      }

      idx += 1;
    }

    // 3. Assert stock_balance equals SUM(stock_movement) for every ingredient
    const [balances, movementSums] = await Promise.all([
      ownerPrisma.stockBalance.findMany({ where: { tenantId: tenant.id, outletId } }),
      ownerPrisma.stockMovement.groupBy({
        by: ['ingredientId'],
        where: { tenantId: tenant.id, outletId },
        _sum: { qtyBase: true },
      }),
    ]);
    const sumByIng = new Map(
      movementSums.map((m) => [m.ingredientId, Number(m._sum.qtyBase ?? 0)]),
    );
    for (const b of balances) {
      expect(Number(b.qtyBase)).toBe(sumByIng.get(b.ingredientId) ?? 0);
    }

    // 4. Print results table & compare against closing_stock.csv and food_cost.csv
    const stockRes = await request(app.getHttpServer())
      .get(`/stock?outletId=${outletId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const actualStock = stockRes.body as Array<{
      name: string;
      qtyBase: string;
      avgCostPaise: string;
      valuePaise: number;
    }>;

    const recipesRes = await request(app.getHttpServer())
      .get(`/recipes?outletId=${outletId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const actualRecipes = (
      recipesRes.body as {
        items: Array<{ itemName: string; name: string; targetType: string; theoreticalCostPaise: number }>;
      }
    ).items;

    const stockTable = expectedClosingCsv.map((exp) => {
      const act = actualStock.find((s) => s.name === exp.ingredient);
      const expectedQty = exp.counted_qty ? Number(exp.counted_qty) : Number(exp.expected_closing_qty);
      return {
        ingredient: exp.ingredient,
        expectedQty,
        actualQty: Number(act?.qtyBase ?? 0),
        expectedAvgCost: Number(exp.avg_cost_paise),
        actualAvgCost: Number(act?.avgCostPaise ?? 0),
        expectedValuePaise: Number(exp.closing_value_paise),
        actualValuePaise: act?.valuePaise ?? 0,
      };
    });
    console.log('\n=== GOLDEN INVENTORY CLOSING STOCK ===');
    console.table(stockTable);

    const foodCostTable = expectedFoodCostCsv.map((exp) => {
      const act = actualRecipes.find((r) =>
        exp.variant_or_addon === 'ADDON'
          ? r.targetType === 'ADDON' && r.name === exp.item
          : r.itemName === exp.item && r.name === exp.variant_or_addon,
      );
      return {
        item: exp.item,
        variantOrAddon: exp.variant_or_addon,
        expectedCostPaise: Number(exp.food_cost_paise),
        actualCostPaise: act?.theoreticalCostPaise ?? 0,
      };
    });
    console.log('\n=== GOLDEN INVENTORY FOOD COST ===');
    console.table(foodCostTable);

    for (const row of stockTable) {
      expect(row.actualQty).toBe(row.expectedQty);
      expect(new Decimal(row.actualAvgCost).toFixed(4)).toBe(
        new Decimal(row.expectedAvgCost).toFixed(4),
      );
      expect(row.actualValuePaise).toBe(row.expectedValuePaise);
    }

    for (const row of foodCostTable) {
      expect(row.actualCostPaise).toBe(row.expectedCostPaise);
    }
  }, 60_000);
});
