import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { GLOBAL_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { StockOutboxService } from '../src/inventory/stock-outbox.service.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';

describe('Stock Outbox Deduction Integration Tests', () => {
  let app: INestApplication<App>;
  let ownerPrisma: PrismaMigrateService;
  let jwtService: JwtService;
  let stockOutboxService: StockOutboxService;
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
      .send({ name: `${name} Outlet`, businessType: 'RESTAURANT' })
      .expect(201);
    const outletId = (outletRes.body as { id: string }).id;

    return { tenantId: tenant.id, ownerId, outletId, accessToken };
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

  it('deducts 10x recipe + wastage + add-ons, skips voided, reverses on credit note, is idempotent, catches up after worker stop, reconciles, and isolates tenants', async () => {
    const t1 = await createTenantWithOwner('Outbox Kitchen 1');
    const t2 = await createTenantWithOwner('Outbox Kitchen 2');

    // Seed TaxRule, SalesChannel, Category, MenuItems (Paneer Dish with recipe, Plain Water without recipe), Addon (Extra Cheese with recipe)
    const taxRule = await ownerPrisma.taxRule.create({
      data: { tenantId: t1.tenantId, name: 'GST 5%', rateBp: 500, isDefault: true },
    });
    const channel = await ownerPrisma.salesChannel.create({
      data: { tenantId: t1.tenantId, code: 'TAKEAWAY', name: 'Takeaway' },
    });
    const category = await ownerPrisma.menuCategory.create({
      data: { tenantId: t1.tenantId, name: 'Mains' },
    });

    const dishItem = await ownerPrisma.menuItem.create({
      data: {
        tenantId: t1.tenantId,
        categoryId: category.id,
        name: 'Paneer Bowl',
        taxRuleId: taxRule.id,
      },
    });
    const dishVariant = await ownerPrisma.variant.create({
      data: { tenantId: t1.tenantId, itemId: dishItem.id, name: 'Regular', pricePaise: 20_000 },
    });

    const uncostedItem = await ownerPrisma.menuItem.create({
      data: {
        tenantId: t1.tenantId,
        categoryId: category.id,
        name: 'Bottled Water',
        taxRuleId: taxRule.id,
      },
    });
    const uncostedVariant = await ownerPrisma.variant.create({
      data: { tenantId: t1.tenantId, itemId: uncostedItem.id, name: '500ml', pricePaise: 2_000 },
    });

    const addonGroup = await ownerPrisma.addonGroup.create({
      data: { tenantId: t1.tenantId, name: 'Toppings' },
    });
    await ownerPrisma.itemAddonGroup.create({
      data: { tenantId: t1.tenantId, itemId: dishItem.id, groupId: addonGroup.id },
    });
    const cheeseAddon = await ownerPrisma.addon.create({
      data: { tenantId: t1.tenantId, groupId: addonGroup.id, name: 'Extra Cheese', pricePaise: 3_000 },
    });

    // Ingredients: Paneer (G, 0% wastage), Oil (ML, 10% wastage = 1000 bp), Cheese (G, 0% wastage)
    const paneerRes = await request(app.getHttpServer())
      .post('/ingredients')
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .send({ name: 'Paneer', baseUnit: 'G', category: 'Dairy' })
      .expect(201);
    const paneer = paneerRes.body as { id: string; units: Array<{ id: string; name: string }> };
    const paneerG = paneer.units.find((u) => u.name === 'g')!;

    const oilRes = await request(app.getHttpServer())
      .post('/ingredients')
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .send({ name: 'Cooking Oil', baseUnit: 'ML', category: 'Oils' })
      .expect(201);
    const oil = oilRes.body as { id: string; units: Array<{ id: string; name: string }> };
    const oilMl = oil.units.find((u) => u.name === 'ml')!;

    const cheeseRes = await request(app.getHttpServer())
      .post('/ingredients')
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .send({ name: 'Cheese', baseUnit: 'G', category: 'Dairy' })
      .expect(201);
    const cheese = cheeseRes.body as { id: string; units: Array<{ id: string; name: string }> };
    const cheeseG = cheese.units.find((u) => u.name === 'g')!;

    // Seed opening stock via /stock/opening so stock_movement + stock_balance match
    await request(app.getHttpServer())
      .post('/stock/opening')
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .send({
        outletId: t1.outletId,
        lines: [
          { ingredientId: paneer.id, qty: '5000', unitId: paneerG.id, unitCostPaise: 50 },
          { ingredientId: oil.id, qty: '2000', unitId: oilMl.id, unitCostPaise: 20 },
          { ingredientId: cheese.id, qty: '1000', unitId: cheeseG.id, unitCostPaise: 80 },
        ],
      })
      .expect(201);

    // Recipes:
    // Paneer Bowl: 100g Paneer (0% wastage) + 10ml Oil (10% wastage = 1000 bp -> 11ml/portion)
    await request(app.getHttpServer())
      .put(`/recipes/variant/${dishVariant.id}`)
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .send({
        lines: [
          { ingredientId: paneer.id, qty: '100', unitId: paneerG.id, wastageBp: 0 },
          { ingredientId: oil.id, qty: '10', unitId: oilMl.id, wastageBp: 1000 },
        ],
      })
      .expect(200);

    // Extra Cheese addon: 25g Cheese
    await request(app.getHttpServer())
      .put(`/recipes/addon/${cheeseAddon.id}`)
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .send({
        lines: [{ ingredientId: cheese.id, qty: '25', unitId: cheeseG.id, wastageBp: 0 }],
      })
      .expect(200);

    // Worker is stopped! Billing MUST still succeed cleanly.
    expect(stockOutboxService.isWorkerRunning()).toBe(false);

    const orderRes = await request(app.getHttpServer())
      .post('/orders')
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .send({
        clientId: randomUUID(),
        outletId: t1.outletId,
        orderType: 'TAKEAWAY',
        channelCode: channel.code,
        items: [
          {
            clientId: randomUUID(),
            variantId: dishVariant.id,
            qty: 10,
            addonIds: [cheeseAddon.id],
          },
          {
            clientId: randomUUID(),
            variantId: uncostedVariant.id,
            qty: 1,
          },
          {
            clientId: randomUUID(),
            variantId: dishVariant.id,
            qty: 5,
          },
        ],
      })
      .expect(201);
    const createdOrder = orderRes.body as {
      id: string;
      version: number;
      items: Array<{ id: string; variantId: string; qty: number }>;
    };
    const orderId = createdOrder.id;
    const voidTargetId = createdOrder.items.find(
      (i) => i.variantId === dishVariant.id && i.qty === 5,
    )!.id;

    const voidRes = await request(app.getHttpServer())
      .post(`/orders/${orderId}/items/${voidTargetId}/void`)
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .send({ version: createdOrder.version, reason: 'Customer changed mind' })
      .expect(200);
    const voidedOrder = voidRes.body as {
      version: number;
      totals: { grandTotalPaise: number };
    };

    // Settle order (issues invoice & inserts INVOICE_ISSUED outbox_event in same tx)
    const settleRes = await request(app.getHttpServer())
      .post(`/orders/${orderId}/settle`)
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .send({
        version: voidedOrder.version,
        payments: [
          {
            clientId: randomUUID(),
            method: 'CASH',
            amountPaise: voidedOrder.totals.grandTotalPaise,
          },
        ],
      })
      .expect(200);
    const invoiceId = (settleRes.body as { invoice: { id: string } }).invoice.id;

    // While worker is stopped, outbox_event is PENDING and stock is still untouched
    const pendingBefore = await ownerPrisma.outboxEvent.findFirstOrThrow({
      where: { tenantId: t1.tenantId, type: 'INVOICE_ISSUED' },
    });
    expect(pendingBefore.status).toBe('PENDING');

    const paneerBefore = await ownerPrisma.stockBalance.findUniqueOrThrow({
      where: { outletId_ingredientId: { outletId: t1.outletId, ingredientId: paneer.id } },
    });
    expect(Number(paneerBefore.qtyBase)).toBe(5000);

    // Start worker & drain pending events -> stock catches up!
    await stockOutboxService.startWorker();
    await stockOutboxService.processPendingOutboxEvents(t1.tenantId);

    const doneInvoiceEvent = await ownerPrisma.outboxEvent.findUniqueOrThrow({
      where: { id: pendingBefore.id },
    });
    expect(doneInvoiceEvent.status).toBe('DONE');
    const notCosted = (doneInvoiceEvent.payload as { notCosted: Array<{ targetId: string }> })
      .notCosted;
    expect(notCosted).toHaveLength(1);
    expect(notCosted[0].targetId).toBe(uncostedVariant.id);

    // Verify exact deductions:
    // Paneer: 5000 - (10 * 100) = 4000
    // Oil: 2000 - (10 * 11) = 1890
    // Cheese: 1000 - (10 * 25) = 750
    const [paneerAfter, oilAfter, cheeseAfter] = await Promise.all([
      ownerPrisma.stockBalance.findUniqueOrThrow({
        where: { outletId_ingredientId: { outletId: t1.outletId, ingredientId: paneer.id } },
      }),
      ownerPrisma.stockBalance.findUniqueOrThrow({
        where: { outletId_ingredientId: { outletId: t1.outletId, ingredientId: oil.id } },
      }),
      ownerPrisma.stockBalance.findUniqueOrThrow({
        where: { outletId_ingredientId: { outletId: t1.outletId, ingredientId: cheese.id } },
      }),
    ]);
    expect(Number(paneerAfter.qtyBase)).toBe(4000);
    expect(Number(oilAfter.qtyBase)).toBe(1890);
    expect(Number(cheeseAfter.qtyBase)).toBe(750);

    // Idempotency: processing the same event twice creates nothing new
    await ownerPrisma.outboxEvent.update({
      where: { id: pendingBefore.id },
      data: { status: 'PENDING' },
    });
    await stockOutboxService.processSingleOutboxEvent(pendingBefore.id, t1.tenantId);

    const paneerAfterTwice = await ownerPrisma.stockBalance.findUniqueOrThrow({
      where: { outletId_ingredientId: { outletId: t1.outletId, ingredientId: paneer.id } },
    });
    expect(Number(paneerAfterTwice.qtyBase)).toBe(4000);

    // Issue a credit note (cancel invoice) -> restores all deducted stock at original unit cost
    const cancelApproval = await ownerPrisma.approval.create({
      data: {
        tenantId: t1.tenantId,
        outletId: t1.outletId,
        action: 'CANCEL_BILL',
        orderId,
        approvedBy: t1.ownerId,
        requestedBy: t1.ownerId,
        expiresAt: new Date(Date.now() + 10 * 60_000),
      },
    });
    await request(app.getHttpServer())
      .post(`/invoices/${invoiceId}/cancel`)
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .send({ reason: 'Wrong order', approvalId: cancelApproval.id })
      .expect(200);

    await stockOutboxService.processPendingOutboxEvents(t1.tenantId);

    const [paneerRestored, oilRestored, cheeseRestored] = await Promise.all([
      ownerPrisma.stockBalance.findUniqueOrThrow({
        where: { outletId_ingredientId: { outletId: t1.outletId, ingredientId: paneer.id } },
      }),
      ownerPrisma.stockBalance.findUniqueOrThrow({
        where: { outletId_ingredientId: { outletId: t1.outletId, ingredientId: oil.id } },
      }),
      ownerPrisma.stockBalance.findUniqueOrThrow({
        where: { outletId_ingredientId: { outletId: t1.outletId, ingredientId: cheese.id } },
      }),
    ]);
    expect(Number(paneerRestored.qtyBase)).toBe(5000);
    expect(Number(oilRestored.qtyBase)).toBe(2000);
    expect(Number(cheeseRestored.qtyBase)).toBe(1000);

    // Nightly reconciliation should find 0 mismatches
    const reconcileClean = await stockOutboxService.runNightlyReconciliation();
    expect(reconcileClean.mismatches).toHaveLength(0);

    // Failure after 5 attempts -> FAILED -> visible on admin endpoint -> retry
    const badEvent = await ownerPrisma.outboxEvent.create({
      data: {
        tenantId: t1.tenantId,
        type: 'INVOICE_ISSUED',
        payload: { invoiceId: randomUUID() },
        status: 'PENDING',
        attempts: 4,
      },
    });
    await expect(
      stockOutboxService.processSingleOutboxEvent(badEvent.id, t1.tenantId),
    ).rejects.toThrow();

    const failedListRes = await request(app.getHttpServer())
      .get('/stock/outbox?status=FAILED')
      .set('Authorization', `Bearer ${t1.accessToken}`)
      .expect(200);
    const failedEvents = failedListRes.body as Array<{ id: string; status: string }>;
    expect(failedEvents.some((e) => e.id === badEvent.id && e.status === 'FAILED')).toBe(true);

    // Cross-tenant isolation: Tenant 2 cannot see or retry Tenant 1's outbox events
    const t2OutboxRes = await request(app.getHttpServer())
      .get('/stock/outbox?status=FAILED')
      .set('Authorization', `Bearer ${t2.accessToken}`)
      .expect(200);
    expect(t2OutboxRes.body).toHaveLength(0);

    await request(app.getHttpServer())
      .post(`/stock/outbox/${badEvent.id}/retry`)
      .set('Authorization', `Bearer ${t2.accessToken}`)
      .expect(404);
  }, 60_000);
});
