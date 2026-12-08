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
import { StockService } from '../src/inventory/stock.service.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';

describe('Inventory Part 2 Integration Tests', () => {
  let app: INestApplication<App>;
  let ownerPrisma: PrismaMigrateService;
  let jwtService: JwtService;
  let stockService: StockService;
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
      .send({ name: `${name} Outlet`, businessType: 'CLOUD_KITCHEN' })
      .expect(201);
    const outletId = (outletRes.body as { id: string }).id;

    return { tenantId: tenant.id, ownerId, outletId, accessToken };
  }

  async function createStaff(params: {
    tenantId: string;
    roleName: 'Manager' | 'Store';
    outletId: string;
  }) {
    const role = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: params.tenantId, name: params.roleName },
    });
    const userId = randomUUID();
    await ownerPrisma.appUser.create({
      data: {
        id: userId,
        tenantId: params.tenantId,
        name: `${params.roleName} Staff`,
        username: `${params.roleName.toLowerCase()}_${userId.slice(0, 8)}`,
        phone: nextPhone(),
        roleId: role.id,
        status: 'ACTIVE',
      },
    });
    await ownerPrisma.userOutlet.create({
      data: { tenantId: params.tenantId, userId, outletId: params.outletId },
    });
    const accessToken = jwtService.sign({
      userId,
      tenantId: params.tenantId,
      role: params.roleName,
      permissions: SYSTEM_ROLE_PERMISSIONS[params.roleName] ?? [],
    });
    return { userId, accessToken };
  }

  async function assertBalancesMatchMovements(tenantId: string) {
    const [balances, movements] = await Promise.all([
      ownerPrisma.stockBalance.findMany({ where: { tenantId } }),
      ownerPrisma.stockMovement.findMany({ where: { tenantId } }),
    ]);

    const agg = new Map<string, { qty: Decimal; val: number }>();
    for (const m of movements) {
      const k = `${m.outletId}::${m.ingredientId}`;
      const cur = agg.get(k) ?? { qty: new Decimal(0), val: 0 };
      cur.qty = cur.qty.plus(m.qtyBase.toString());
      cur.val += m.valuePaise;
      agg.set(k, cur);
    }

    for (const b of balances) {
      const k = `${b.outletId}::${b.ingredientId}`;
      const expected = agg.get(k) ?? { qty: new Decimal(0), val: 0 };
      expect(new Decimal(b.qtyBase.toString()).toFixed(3)).toBe(expected.qty.toFixed(3));
      expect(b.valuePaise).toBe(expected.val);
    }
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

    ownerPrisma = moduleRef.get(PrismaMigrateService);
    jwtService = moduleRef.get(JwtService);
    stockService = moduleRef.get(StockService);

    const trialPlan = await ownerPrisma.plan.upsert({
      where: { code: 'trial' },
      update: { name: 'Trial', maxOutlets: 5, maxUsers: 20, priceMonthlyPaise: 0 },
      create: {
        code: 'trial',
        name: 'Trial',
        maxOutlets: 5,
        maxUsers: 20,
        modules: {},
        priceMonthlyPaise: 0,
      },
    });
    trialPlanId = trialPlan.id;

    for (const perm of GLOBAL_PERMISSIONS) {
      await ownerPrisma.permission.upsert({
        where: { code: perm.code },
        update: { description: perm.description },
        create: perm,
      });
    }
  });

  afterAll(async () => {
    for (const tenantId of createdTenantIds) {
      await ownerPrisma.outboxEvent.deleteMany({ where: { tenantId } });
      await ownerPrisma.stockCountLine.deleteMany({ where: { tenantId } });
      await ownerPrisma.stockCount.deleteMany({ where: { tenantId } });
      await ownerPrisma.stockBalance.deleteMany({ where: { tenantId } });
      await ownerPrisma.stockMovement.deleteMany({ where: { tenantId } });
      await ownerPrisma.purchaseLine.deleteMany({ where: { tenantId } });
      await ownerPrisma.purchase.deleteMany({ where: { tenantId } });
      await ownerPrisma.supplier.deleteMany({ where: { tenantId } });
      await ownerPrisma.ingredientOutlet.deleteMany({ where: { tenantId } });
      await ownerPrisma.ingredientUnit.deleteMany({ where: { tenantId } });
      await ownerPrisma.ingredient.deleteMany({ where: { tenantId } });
      await ownerPrisma.userOutlet.deleteMany({ where: { tenantId } });
      await ownerPrisma.auditLog.deleteMany({ where: { tenantId } });
      await ownerPrisma.appUser.deleteMany({ where: { tenantId } });
      await ownerPrisma.role.deleteMany({ where: { tenantId } });
      await ownerPrisma.outlet.deleteMany({ where: { tenantId } });
      await ownerPrisma.tenant.deleteMany({ where: { id: tenantId } });
    }
    await app.close();
  });

  it('supports wastage at average cost, adjustments (Manager/Owner only), stock counts with post-time comparison, alerts, notifications, ledger running balance, and isolation', async () => {
    const tA = await createTenantWithOwner('Inv2 Tenant A');
    const tB = await createTenantWithOwner('Inv2 Tenant B');
    const store = await createStaff({
      tenantId: tA.tenantId,
      roleName: 'Store',
      outletId: tA.outletId,
    });
    const manager = await createStaff({
      tenantId: tA.tenantId,
      roleName: 'Manager',
      outletId: tA.outletId,
    });

    // Create Cheese (G) with reorder level 1500g
    const ingRes = await request(app.getHttpServer())
      .post('/ingredients')
      .set('Authorization', `Bearer ${store.accessToken}`)
      .send({ name: 'Cheese', baseUnit: 'G', category: 'Dairy' })
      .expect(201);
    const ing = ingRes.body as {
      id: string;
      units: Array<{ id: string; name: string }>;
    };
    const gUnit = ing.units.find((u) => u.name === 'g')!;
    const kgUnit = ing.units.find((u) => u.name === 'kg')!;

    await request(app.getHttpServer())
      .put(`/ingredients/${ing.id}/outlets/${tA.outletId}`)
      .set('Authorization', `Bearer ${store.accessToken}`)
      .send({ reorderLevel: '1500.000', isTracked: true })
      .expect(200);

    // Opening stock: 2 kg @ 50_000 paise/kg -> 2000g @ 50.0000 paise/g (100_000 paise)
    await request(app.getHttpServer())
      .post('/stock/opening')
      .set('Authorization', `Bearer ${store.accessToken}`)
      .send({
        outletId: tA.outletId,
        lines: [{ ingredientId: ing.id, unitId: kgUnit.id, qty: '2', unitCostPaise: 50_000 }],
      })
      .expect(201);

    // 1. Wastage (Store can do): 200g SPOILED -> valued at 50.0000 paise/g = -10_000 paise
    const wasteRes = await request(app.getHttpServer())
      .post('/stock/wastage')
      .set('Authorization', `Bearer ${store.accessToken}`)
      .send({
        outletId: tA.outletId,
        lines: [{ ingredientId: ing.id, unitId: gUnit.id, qty: '200', reason: 'SPOILED' }],
      })
      .expect(201);
    const wasteMov = (wasteRes.body as { movements: Array<{ valuePaise: number; qtyBase: string }> })
      .movements[0];
    expect(Number(wasteMov.qtyBase)).toBe(-200);
    expect(wasteMov.valuePaise).toBe(-10_000);

    // 2. Manual adjustment: Store -> 403; Manager -> 201 & audit-logged
    await request(app.getHttpServer())
      .post('/stock/adjustments')
      .set('Authorization', `Bearer ${store.accessToken}`)
      .send({
        outletId: tA.outletId,
        lines: [{ ingredientId: ing.id, unitId: gUnit.id, qtyDelta: '-100', reason: 'Audit trim' }],
      })
      .expect(403);

    await request(app.getHttpServer())
      .post('/stock/adjustments')
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .send({
        outletId: tA.outletId,
        lines: [{ ingredientId: ing.id, unitId: gUnit.id, qtyDelta: '-100', reason: 'Audit trim' }],
      })
      .expect(201);
    // Current system qty = 2000 - 200 - 100 = 1700g

    // 3. Stock count (Store creates DRAFT when systemQty = 1700g)
    const countDraftRes = await request(app.getHttpServer())
      .post('/stock-counts')
      .set('Authorization', `Bearer ${store.accessToken}`)
      .send({ outletId: tA.outletId, notes: 'Evening count' })
      .expect(201);
    const countId = (countDraftRes.body as { id: string }).id;

    // PATCH countedQty = 1.2 kg (= 1200g)
    await request(app.getHttpServer())
      .patch(`/stock-counts/${countId}`)
      .set('Authorization', `Bearer ${store.accessToken}`)
      .send({
        lines: [{ ingredientId: ing.id, countedQty: '1.2', unitId: kgUnit.id }],
      })
      .expect(200);

    // Simulate another wastage of 100g AFTER draft creation, BEFORE posting (systemQty becomes 1600g)
    await request(app.getHttpServer())
      .post('/stock/wastage')
      .set('Authorization', `Bearer ${store.accessToken}`)
      .send({
        outletId: tA.outletId,
        lines: [{ ingredientId: ing.id, unitId: gUnit.id, qty: '100', reason: 'SPILLED' }],
      })
      .expect(201);

    // Post stock count -> compares counted (1200g) against POST-TIME systemQty (1600g), NOT draft (1700g)!
    const postRes = await request(app.getHttpServer())
      .post(`/stock-counts/${countId}/post`)
      .set('Authorization', `Bearer ${store.accessToken}`)
      .expect(200);
    const comparison = (
      postRes.body as {
        comparisons: Array<{
          draftSystemQty: string;
          postedSystemQty: string;
          countedQty: string;
          differenceQty: string;
          systemQtyChanged: boolean;
        }>;
      }
    ).comparisons[0];
    expect(comparison.draftSystemQty).toBe('1700.000');
    expect(comparison.postedSystemQty).toBe('1600.000');
    expect(comparison.countedQty).toBe('1200.000');
    expect(comparison.differenceQty).toBe('-400.000');
    expect(comparison.systemQtyChanged).toBe(true);

    // 4. Low-stock alerts (1200g <= 1500g reorderLevel -> LOW) + negative stock test
    const alertsRes = await request(app.getHttpServer())
      .get(`/stock/alerts?outletId=${tA.outletId}`)
      .set('Authorization', `Bearer ${store.accessToken}`)
      .expect(200);
    expect((alertsRes.body as Array<{ status: string }>)[0].status).toBe('LOW');

    // Wastage 1500g -> balance becomes -300g -> NEGATIVE flagged
    await request(app.getHttpServer())
      .post('/stock/wastage')
      .set('Authorization', `Bearer ${store.accessToken}`)
      .send({
        outletId: tA.outletId,
        lines: [{ ingredientId: ing.id, unitId: gUnit.id, qty: '1500', reason: 'EXPIRED' }],
      })
      .expect(201);

    const negAlertsRes = await request(app.getHttpServer())
      .get(`/stock/alerts?outletId=${tA.outletId}`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .expect(200);
    expect((negAlertsRes.body as Array<{ status: string; qtyBase: string }>)[0].status).toBe('NEGATIVE');
    expect((negAlertsRes.body as Array<{ status: string; qtyBase: string }>)[0].qtyBase).toBe('-300.000');

    // Run daily 9:00 IST low-stock notifications job -> check in-app notifications
    const notifCreated = await stockService.runDailyLowStockNotifications('2026-12-07');
    expect(notifCreated).toBeGreaterThanOrEqual(1);
    const notifRes = await request(app.getHttpServer())
      .get(`/stock/notifications?outletId=${tA.outletId}`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .expect(200);
    expect((notifRes.body as Array<{ type: string }>).length).toBe(1);

    // 5. Ledger running balance: 2000 -> 1800 -> 1700 -> 1600 -> 1200 -> -300
    const ledgerRes = await request(app.getHttpServer())
      .get(`/stock/movements?outletId=${tA.outletId}&ingredientId=${ing.id}`)
      .set('Authorization', `Bearer ${store.accessToken}`)
      .expect(200);
    const ledger = ledgerRes.body as Array<{ runningQtyBase: string; runningValuePaise: number }>;
    expect(ledger.map((l) => l.runningQtyBase)).toEqual([
      '2000.000',
      '1800.000',
      '1700.000',
      '1600.000',
      '1200.000',
      '-300.000',
    ]);

    // 6. Cross-tenant isolation
    await request(app.getHttpServer())
      .get(`/stock/alerts?outletId=${tA.outletId}`)
      .set('Authorization', `Bearer ${tB.accessToken}`)
      .expect(404);

    await assertBalancesMatchMovements(tA.tenantId);
  });
});
