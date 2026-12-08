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
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';

describe('Inventory Part 1 Integration Tests', () => {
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
      .send({ name: `${name} Outlet`, businessType: 'CLOUD_KITCHEN' })
      .expect(201);
    const outletId = (outletRes.body as { id: string }).id;

    return { tenantId: tenant.id, ownerId, outletId, accessToken };
  }

  async function createStaff(params: {
    tenantId: string;
    roleName: 'Manager' | 'Cashier' | 'Store';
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
      await ownerPrisma.importJob.deleteMany({ where: { tenantId } });
      await ownerPrisma.userOutlet.deleteMany({ where: { tenantId } });
      await ownerPrisma.auditLog.deleteMany({ where: { tenantId } });
      await ownerPrisma.appUser.deleteMany({ where: { tenantId } });
      await ownerPrisma.role.deleteMany({ where: { tenantId } });
      await ownerPrisma.outlet.deleteMany({ where: { tenantId } });
      await ownerPrisma.tenant.deleteMany({ where: { id: tenantId } });
    }
    await app.close();
  });

  it('supports ingredient CRUD, default & extra units, import/export, and weighted average cost across 3 purchases', async () => {
    const t = await createTenantWithOwner('WAC Kitchen');
    const store = await createStaff({
      tenantId: t.tenantId,
      roleName: 'Store',
      outletId: t.outletId,
    });

    // Create ingredient (G -> auto-creates g and kg)
    const ingRes = await request(app.getHttpServer())
      .post('/ingredients')
      .set('Authorization', `Bearer ${store.accessToken}`)
      .send({ name: 'Paneer', sku: 'PAN-1', baseUnit: 'G', category: 'Dairy' })
      .expect(201);
    const ing = ingRes.body as {
      id: string;
      units: Array<{ id: string; name: string; factor: string }>;
    };
    const kgUnit = ing.units.find((u) => u.name === 'kg')!;
    expect(kgUnit).toBeDefined();

    // Add extra unit (5 kg box = 5000 g)
    const boxRes = await request(app.getHttpServer())
      .post(`/ingredients/${ing.id}/units`)
      .set('Authorization', `Bearer ${store.accessToken}`)
      .send({ name: 'box', factor: '5000' })
      .expect(201);
    const boxUnit = boxRes.body as { id: string };

    // Set reorder level = 3000 g (3 kg)
    await request(app.getHttpServer())
      .put(`/ingredients/${ing.id}/outlets/${t.outletId}`)
      .set('Authorization', `Bearer ${store.accessToken}`)
      .send({ reorderLevel: '3000.000', isTracked: true })
      .expect(200);

    // Supplier
    const supRes = await request(app.getHttpServer())
      .post('/suppliers')
      .set('Authorization', `Bearer ${store.accessToken}`)
      .send({ name: 'Amul Dairy', phone: '+919876543210' })
      .expect(201);
    const supplierId = (supRes.body as { id: string }).id;

    // Purchase 1 (DRAFT first -> verify stock does NOT change while DRAFT)
    // 1 kg @ 400.00 Rs (40_000 paise/kg -> 40.0000 paise/g), 5% GST (excluded from stock cost)
    const p1Res = await request(app.getHttpServer())
      .post('/purchases')
      .set('Authorization', `Bearer ${store.accessToken}`)
      .send({
        outletId: t.outletId,
        supplierId,
        invoiceNo: 'INV-P1',
        invoiceDate: '2026-12-07',
        lines: [{ ingredientId: ing.id, unitId: kgUnit.id, qty: '1', unitPricePaise: 40_000, taxRateBp: 500 }],
      })
      .expect(201);
    const p1Id = (p1Res.body as { id: string; taxPaise: number }).id;
    expect((p1Res.body as { taxPaise: number }).taxPaise).toBe(2000);

    // Verify DRAFT did not touch stock
    const preStock = await request(app.getHttpServer())
      .get(`/stock?outletId=${t.outletId}`)
      .set('Authorization', `Bearer ${store.accessToken}`)
      .expect(200);
    expect((preStock.body as Array<{ qtyBase: string }>)[0].qtyBase).toBe('0.000');
    await assertBalancesMatchMovements(t.tenantId);

    // Post Purchase 1 -> 1000g @ 40.0000 paise/g (40_000 paise)
    await request(app.getHttpServer())
      .post(`/purchases/${p1Id}/post`)
      .set('Authorization', `Bearer ${store.accessToken}`)
      .expect(200);

    // Posting twice is refused with 409
    await request(app.getHttpServer())
      .post(`/purchases/${p1Id}/post`)
      .set('Authorization', `Bearer ${store.accessToken}`)
      .expect(409);

    // Purchase 2: 1.5 kg @ 500.00 Rs/kg = 75_000 paise (1500g @ 50.0000 paise/g)
    // Total after P2: 2500g, value 115_000 paise, WAC = 115_000 / 2500 = 46.0000 paise/g
    const p2Res = await request(app.getHttpServer())
      .post('/purchases')
      .set('Authorization', `Bearer ${store.accessToken}`)
      .send({
        outletId: t.outletId,
        supplierId,
        invoiceNo: 'INV-P2',
        invoiceDate: '2026-12-07',
        lines: [{ ingredientId: ing.id, unitId: kgUnit.id, qty: '1.5', unitPricePaise: 50_000 }],
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/purchases/${(p2Res.body as { id: string }).id}/post`)
      .set('Authorization', `Bearer ${store.accessToken}`)
      .expect(200);

    // Check friendly unit (2500 g -> 2.5 kg) and LOW flag (2500 <= 3000 reorder)
    const midStockRes = await request(app.getHttpServer())
      .get(`/stock?outletId=${t.outletId}`)
      .set('Authorization', `Bearer ${store.accessToken}`)
      .expect(200);
    const midRow = (midStockRes.body as Array<Record<string, unknown>>)[0];
    expect(midRow.qtyBase).toBe('2500.000');
    expect(midRow.friendlyQty).toBe('2.5');
    expect(midRow.friendlyUnit).toBe('kg');
    expect(midRow.avgCostPaise).toBe('46.0000');
    expect(midRow.status).toBe('LOW');

    // Purchase 3: 0.5 box (= 2500g) @ 200_000 paise/box -> 100_000 paise
    // Total after P3: 5000g, value 215_000 paise, WAC = 215_000 / 5000 = 43.0000 paise/g
    const p3Res = await request(app.getHttpServer())
      .post('/purchases')
      .set('Authorization', `Bearer ${store.accessToken}`)
      .send({
        outletId: t.outletId,
        supplierId,
        invoiceNo: 'INV-P3',
        invoiceDate: '2026-12-07',
        lines: [{ ingredientId: ing.id, unitId: boxUnit.id, qty: '0.5', unitPricePaise: 200_000 }],
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/purchases/${(p3Res.body as { id: string }).id}/post`)
      .set('Authorization', `Bearer ${store.accessToken}`)
      .expect(200);

    const finalStockRes = await request(app.getHttpServer())
      .get(`/stock?outletId=${t.outletId}`)
      .set('Authorization', `Bearer ${store.accessToken}`)
      .expect(200);
    const finalRow = (finalStockRes.body as Array<Record<string, unknown>>)[0];
    expect(finalRow.qtyBase).toBe('5000.000');
    expect(finalRow.avgCostPaise).toBe('43.0000');
    expect(finalRow.valuePaise).toBe(215_000);
    expect(finalRow.status).toBe('OK');

    // CSV import preview & confirm
    const csvBuf = Buffer.from(
      'Name,SKU,Base Unit (G|ML|PC),Category,Extra Unit Name,Extra Unit Factor\nMilk,MLK-1,ML,Dairy,can,5000',
      'utf8',
    );
    const prevRes = await request(app.getHttpServer())
      .post('/ingredients/import/preview')
      .set('Authorization', `Bearer ${store.accessToken}`)
      .attach('file', csvBuf, 'ingredients.csv')
      .expect(200);
    const jobId = (prevRes.body as { jobId: string }).jobId;
    await request(app.getHttpServer())
      .post(`/ingredients/import/${jobId}/confirm`)
      .set('Authorization', `Bearer ${store.accessToken}`)
      .expect(200);

    const expRes = await request(app.getHttpServer())
      .get('/ingredients/export?format=csv')
      .set('Authorization', `Bearer ${store.accessToken}`)
      .expect(200);
    expect(expRes.text).toContain('Milk');

    await assertBalancesMatchMovements(t.tenantId);
  });

  it('splits otherCharges proportionally, cancels POSTED purchase (Owner/Manager only), handles opening stock, and enforces permissions & isolation', async () => {
    const tA = await createTenantWithOwner('Inv Tenant A');
    const tB = await createTenantWithOwner('Inv Tenant B');
    const cashier = await createStaff({
      tenantId: tA.tenantId,
      roleName: 'Cashier',
      outletId: tA.outletId,
    });
    const store = await createStaff({
      tenantId: tA.tenantId,
      roleName: 'Store',
      outletId: tA.outletId,
    });

    const ing1Res = await request(app.getHttpServer())
      .post('/ingredients')
      .set('Authorization', `Bearer ${tA.accessToken}`)
      .send({ name: 'Tomato', baseUnit: 'G', category: 'Veg' })
      .expect(201);
    const ing1 = ing1Res.body as { id: string; units: Array<{ id: string; name: string }> };
    const ing1Kg = ing1.units.find((u) => u.name === 'kg')!;

    const ing2Res = await request(app.getHttpServer())
      .post('/ingredients')
      .set('Authorization', `Bearer ${tA.accessToken}`)
      .send({ name: 'Onion', baseUnit: 'G', category: 'Veg' })
      .expect(201);
    const ing2 = ing2Res.body as { id: string; units: Array<{ id: string; name: string }> };
    const ing2Kg = ing2.units.find((u) => u.name === 'kg')!;

    const supRes = await request(app.getHttpServer())
      .post('/suppliers')
      .set('Authorization', `Bearer ${tA.accessToken}`)
      .send({ name: 'Fresh Farm' })
      .expect(201);
    const supplierId = (supRes.body as { id: string }).id;

    // Cashier lacks stock.view / stock.manage -> 403
    await request(app.getHttpServer())
      .get(`/stock?outletId=${tA.outletId}`)
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .expect(403);

    // Opening stock for Tomato: 1 kg @ 20_000 paise -> duplicate fails 409
    await request(app.getHttpServer())
      .post('/stock/opening')
      .set('Authorization', `Bearer ${store.accessToken}`)
      .send({
        outletId: tA.outletId,
        lines: [{ ingredientId: ing1.id, unitId: ing1Kg.id, qty: '1', unitCostPaise: 20_000 }],
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/stock/opening')
      .set('Authorization', `Bearer ${store.accessToken}`)
      .send({
        outletId: tA.outletId,
        lines: [{ ingredientId: ing1.id, unitId: ing1Kg.id, qty: '1', unitCostPaise: 20_000 }],
      })
      .expect(409);

    // Purchase with proportional otherCharges (3_000 paise):
    // Line 1 (Tomato): 1 kg @ 10_000 (1/3 of 30_000 subtotal -> +1_000 other = 11_000)
    // Line 2 (Onion):  2 kg @ 10_000 = 20_000 (2/3 of 30_000 subtotal -> +2_000 other = 22_000 -> 11.0000 paise/g)
    const pRes = await request(app.getHttpServer())
      .post('/purchases')
      .set('Authorization', `Bearer ${store.accessToken}`)
      .send({
        outletId: tA.outletId,
        supplierId,
        invoiceNo: 'INV-PROP',
        invoiceDate: '2026-12-07',
        otherChargesPaise: 3_000,
        lines: [
          { ingredientId: ing1.id, unitId: ing1Kg.id, qty: '1', unitPricePaise: 10_000 },
          { ingredientId: ing2.id, unitId: ing2Kg.id, qty: '2', unitPricePaise: 10_000 },
        ],
      })
      .expect(201);
    const purchaseId = (pRes.body as { id: string }).id;

    // PATCH while DRAFT
    await request(app.getHttpServer())
      .patch(`/purchases/${purchaseId}`)
      .set('Authorization', `Bearer ${store.accessToken}`)
      .send({ notes: 'Updated draft' })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/purchases/${purchaseId}/post`)
      .set('Authorization', `Bearer ${store.accessToken}`)
      .expect(200);

    const stockAfterPost = await request(app.getHttpServer())
      .get(`/stock?outletId=${tA.outletId}`)
      .set('Authorization', `Bearer ${store.accessToken}`)
      .expect(200);
    const onionRow = (stockAfterPost.body as Array<Record<string, unknown>>).find(
      (r) => r.ingredientId === ing2.id,
    )!;
    expect(onionRow.qtyBase).toBe('2000.000');
    expect(onionRow.valuePaise).toBe(22_000);
    expect(onionRow.avgCostPaise).toBe('11.0000');

    // Store cannot cancel posted purchase -> 403; Owner succeeds
    await request(app.getHttpServer())
      .post(`/purchases/${purchaseId}/cancel`)
      .set('Authorization', `Bearer ${store.accessToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post(`/purchases/${purchaseId}/cancel`)
      .set('Authorization', `Bearer ${tA.accessToken}`)
      .expect(200);

    const stockAfterCancel = await request(app.getHttpServer())
      .get(`/stock?outletId=${tA.outletId}`)
      .set('Authorization', `Bearer ${tA.accessToken}`)
      .expect(200);
    const onionAfter = (stockAfterCancel.body as Array<Record<string, unknown>>).find(
      (r) => r.ingredientId === ing2.id,
    )!;
    expect(onionAfter.qtyBase).toBe('0.000');
    expect(onionAfter.valuePaise).toBe(0);

    // Tenant B cannot view Tenant A's stock or purchase
    await request(app.getHttpServer())
      .get(`/stock?outletId=${tA.outletId}`)
      .set('Authorization', `Bearer ${tB.accessToken}`)
      .expect(404);
    await request(app.getHttpServer())
      .get(`/purchases/${purchaseId}`)
      .set('Authorization', `Bearer ${tB.accessToken}`)
      .expect(404);

    await assertBalancesMatchMovements(tA.tenantId);
    await assertBalancesMatchMovements(tB.tenantId);
  });
});
