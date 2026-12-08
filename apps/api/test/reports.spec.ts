import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { randomInt, randomUUID } from 'crypto';
import ExcelJS from 'exceljs';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { GLOBAL_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
import type { ReportResult } from '../src/reports/reports.types.js';

describe('Reports Module & 90-Day Timing Integration Tests', () => {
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

    for (const roleName of ['Owner', 'Manager', 'Cashier']) {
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

    return { tenantId: tenant.id, ownerId, accessToken };
  }

  async function createStaff(params: {
    tenantId: string;
    roleName: 'Manager' | 'Cashier';
    outletIds: string[];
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
    for (const outletId of params.outletIds) {
      await ownerPrisma.userOutlet.create({
        data: { tenantId: params.tenantId, userId, outletId },
      });
    }
    const accessToken = jwtService.sign({
      userId,
      tenantId: params.tenantId,
      role: params.roleName,
      permissions: SYSTEM_ROLE_PERMISSIONS[params.roleName] ?? [],
    });
    return { userId, accessToken };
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
      await ownerPrisma.cashMovement.deleteMany({ where: { tenantId } });
      await ownerPrisma.daySession.deleteMany({ where: { tenantId } });
      await ownerPrisma.creditNote.deleteMany({ where: { tenantId } });
      await ownerPrisma.invoice.deleteMany({ where: { tenantId } });
      await ownerPrisma.invoiceSequence.deleteMany({ where: { tenantId } });
      await ownerPrisma.orderSequence.deleteMany({ where: { tenantId } });
      await ownerPrisma.payment.deleteMany({ where: { tenantId } });
      await ownerPrisma.orderItem.deleteMany({ where: { tenantId } });
      await ownerPrisma.approval.deleteMany({ where: { tenantId } });
      await ownerPrisma.posOrder.deleteMany({ where: { tenantId } });
      await ownerPrisma.variant.deleteMany({ where: { tenantId } });
      await ownerPrisma.menuItem.deleteMany({ where: { tenantId } });
      await ownerPrisma.menuCategory.deleteMany({ where: { tenantId } });
      await ownerPrisma.taxRule.deleteMany({ where: { tenantId } });
      await ownerPrisma.salesChannel.deleteMany({ where: { tenantId } });
      await ownerPrisma.userOutlet.deleteMany({ where: { tenantId } });
      await ownerPrisma.auditLog.deleteMany({ where: { tenantId } });
      await ownerPrisma.appUser.deleteMany({ where: { tenantId } });
      await ownerPrisma.role.deleteMany({ where: { tenantId } });
      await ownerPrisma.outlet.deleteMany({ where: { tenantId } });
      await ownerPrisma.tenant.deleteMany({ where: { id: tenantId } });
    }
    await app.close();
  });

  it('enforces report.view, Manager outlet scoping, Rule 41 credit-note period reduction, and exports xlsx/pdf/csv with formula escaping', async () => {
    const tA = await createTenantWithOwner('Reports Bistro');
    const tB = await createTenantWithOwner('Other Tenant');

    const outletARes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${tA.accessToken}`)
      .send({ name: 'Indiranagar', businessType: 'CLOUD_KITCHEN' })
      .expect(201);
    const outletA = (outletARes.body as { id: string }).id;

    const outletBRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${tA.accessToken}`)
      .send({ name: 'HSR Layout', businessType: 'CLOUD_KITCHEN' })
      .expect(201);
    const outletB = (outletBRes.body as { id: string }).id;

    const managerA = await createStaff({
      tenantId: tA.tenantId,
      roleName: 'Manager',
      outletIds: [outletA],
    });
    const cashier = await createStaff({
      tenantId: tA.tenantId,
      roleName: 'Cashier',
      outletIds: [outletA],
    });

    const channel = await ownerPrisma.salesChannel.create({
      data: { tenantId: tA.tenantId, code: 'TAKEAWAY', name: 'Takeaway' },
    });
    const taxRule = await ownerPrisma.taxRule.create({
      data: { tenantId: tA.tenantId, name: 'GST 5%', rateBp: 500 },
    });
    const cat = await ownerPrisma.menuCategory.create({
      data: { tenantId: tA.tenantId, name: 'Mains', sortOrder: 1 },
    });
    const item = await ownerPrisma.menuItem.create({
      data: {
        tenantId: tA.tenantId,
        categoryId: cat.id,
        name: '=CMD("calc")',
        foodType: 'VEG',
        taxRuleId: taxRule.id,
        sortOrder: 1,
      },
    });
    const variant = await ownerPrisma.variant.create({
      data: { tenantId: tA.tenantId, itemId: item.id, name: 'Regular', pricePaise: 20_000 },
    });

    // Day 1: issued invoice of Rs 210 (200 net + 10 tax)
    const ord1 = await ownerPrisma.posOrder.create({
      data: {
        tenantId: tA.tenantId,
        outletId: outletA,
        clientId: randomUUID(),
        orderNumber: 1,
        businessDate: '2026-12-01',
        orderType: 'TAKEAWAY',
        channelId: channel.id,
        status: 'PAID',
        totals: { grossPaise: 20_000, discountPaise: 0, taxablePaise: 20_000, taxPaise: 1_000, grandTotalPaise: 21_000 },
        createdBy: tA.ownerId,
      },
    });
    await ownerPrisma.orderItem.create({
      data: {
        tenantId: tA.tenantId,
        outletId: outletA,
        orderId: ord1.id,
        businessDate: '2026-12-01',
        clientId: randomUUID(),
        menuItemId: item.id,
        variantId: variant.id,
        itemName: '=CMD("calc")',
        variantName: 'Regular',
        unitPricePaise: 20_000,
        qty: 1,
        taxRateBp: 500,
      },
    });
    const inv1 = await ownerPrisma.invoice.create({
      data: {
        tenantId: tA.tenantId,
        outletId: outletA,
        orderId: ord1.id,
        businessDate: '2026-12-01',
        documentType: 'TAX_INVOICE',
        series: 'IND',
        financialYear: '2026-27',
        sequenceNo: 1,
        invoiceNumber: 'IND/26-27/000001',
        totals: {
          grossPaise: 20_000,
          discountPaise: 0,
          taxablePaise: 20_000,
          cgstPaise: 500,
          sgstPaise: 500,
          taxPaise: 1_000,
          serviceChargePaise: 0,
          grandTotalPaise: 21_000,
        },
        sellerSnapshot: {},
      },
    });
    await ownerPrisma.payment.create({
      data: {
        tenantId: tA.tenantId,
        outletId: outletA,
        orderId: ord1.id,
        businessDate: '2026-12-01',
        clientId: randomUUID(),
        method: 'CASH',
        amountPaise: 21_000,
        receivedBy: tA.ownerId,
      },
    });

    // Day 2: Credit note issued on 2026-12-02 reduces 2026-12-02, not 2026-12-01 (Rule 41)
    await ownerPrisma.creditNote.create({
      data: {
        tenantId: tA.tenantId,
        outletId: outletA,
        invoiceId: inv1.id,
        businessDate: '2026-12-02',
        number: 'IND-CN/26-27/000001',
        financialYear: '2026-27',
        reason: 'Refund next day',
        lines: [],
        totals: {
          grossPaise: 10_000,
          discountPaise: 0,
          taxablePaise: 10_000,
          cgstPaise: 250,
          sgstPaise: 250,
          taxPaise: 500,
          serviceChargePaise: 0,
          grandTotalPaise: 10_500,
        },
        refundMethod: 'CASH',
        createdBy: tA.ownerId,
      },
    });

    // OPEN order without invoice should NOT be counted
    await ownerPrisma.posOrder.create({
      data: {
        tenantId: tA.tenantId,
        outletId: outletA,
        clientId: randomUUID(),
        orderNumber: 2,
        businessDate: '2026-12-01',
        orderType: 'TAKEAWAY',
        channelId: channel.id,
        status: 'OPEN',
        totals: { grandTotalPaise: 99_900 },
        createdBy: tA.ownerId,
      },
    });

    // Cashier lacks report.view -> 403
    await request(app.getHttpServer())
      .get('/reports/sales-summary?fromDate=2026-12-01&toDate=2026-12-02')
      .set('Authorization', `Bearer ${cashier.accessToken}`)
      .expect(403);

    // Manager assigned to outletA cannot query outletB -> 403
    await request(app.getHttpServer())
      .get(`/reports/sales-summary?outletIds=${outletB}&fromDate=2026-12-01&toDate=2026-12-02`)
      .set('Authorization', `Bearer ${managerA.accessToken}`)
      .expect(403);

    // Tenant B cannot query Tenant A's outletA -> 403
    await request(app.getHttpServer())
      .get(`/reports/sales-summary?outletIds=${outletA}&fromDate=2026-12-01&toDate=2026-12-02`)
      .set('Authorization', `Bearer ${tB.accessToken}`)
      .expect(403);

    // Manager without outletIds sees only outletA, with Asia/Kolkata meta & Rule 41 figures
    const salesRes = await request(app.getHttpServer())
      .get('/reports/sales-summary?fromDate=2026-12-01&toDate=2026-12-02')
      .set('Authorization', `Bearer ${managerA.accessToken}`)
      .expect(200);
    const sales = salesRes.body as ReportResult;
    expect(sales.meta.timezone).toBe('Asia/Kolkata');
    expect(sales.meta.outlets.map((o) => o.id)).toEqual([outletA]);
    expect(sales.rows).toHaveLength(2);
    expect(sales.rows[0].groupKey).toBe('2026-12-01');
    expect(sales.rows[0].grandTotalPaise).toBe(21_000);
    expect(sales.rows[1].groupKey).toBe('2026-12-02');
    expect(sales.rows[1].grandTotalPaise).toBe(-10_500);
    expect(sales.totals.grandTotalPaise).toBe(10_500);

    // CSV export escapes "=CMD"
    const csvRes = await request(app.getHttpServer())
      .get('/reports/item-sales/export?format=csv&fromDate=2026-12-01&toDate=2026-12-02')
      .set('Authorization', `Bearer ${managerA.accessToken}`)
      .expect(200);
    expect(csvRes.text).toContain("'=CMD");

    // XLSX export returns valid ExcelJS workbook
    const xlsxRes = await request(app.getHttpServer())
      .get('/reports/sales-summary/export?format=xlsx&fromDate=2026-12-01&toDate=2026-12-02')
      .set('Authorization', `Bearer ${managerA.accessToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxRes.body as Buffer);
    expect(wb.worksheets[0].name).toContain('Sales Summary');

    // PDF export returns valid %PDF-1.4 document
    const pdfRes = await request(app.getHttpServer())
      .get('/reports/sales-summary/export?format=pdf&fromDate=2026-12-01&toDate=2026-12-02')
      .set('Authorization', `Bearer ${managerA.accessToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect((pdfRes.body as Buffer).subarray(0, 8).toString('ascii')).toBe('%PDF-1.4');
  });

  it('runs each report over 90 days for 1 outlet (13,500 bills) in under 2 seconds', async () => {
    const t = await createTenantWithOwner('Perf Kitchen');
    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${t.accessToken}`)
      .send({ name: 'Main Perf Outlet', businessType: 'CLOUD_KITCHEN' })
      .expect(201);
    const outletId = (outletRes.body as { id: string }).id;

    const channel = await ownerPrisma.salesChannel.create({
      data: { tenantId: t.tenantId, code: 'TAKEAWAY', name: 'Takeaway' },
    });
    const taxRule = await ownerPrisma.taxRule.create({
      data: { tenantId: t.tenantId, name: 'GST 5%', rateBp: 500 },
    });
    const cat = await ownerPrisma.menuCategory.create({
      data: { tenantId: t.tenantId, name: 'Perf Mains', sortOrder: 1 },
    });
    const item = await ownerPrisma.menuItem.create({
      data: {
        tenantId: t.tenantId,
        categoryId: cat.id,
        name: 'Biryani',
        foodType: 'VEG',
        taxRuleId: taxRule.id,
        sortOrder: 1,
      },
    });
    const variant = await ownerPrisma.variant.create({
      data: { tenantId: t.tenantId, itemId: item.id, name: 'Full', pricePaise: 25_000 },
    });

    // Bulk-insert 90 days * 150 bills/day = 13,500 bills + order_items + invoices + payments via SQL
    await ownerPrisma.$executeRaw`
      WITH days AS (
        SELECT to_char((DATE '2026-12-07' - g), 'YYYY-MM-DD') AS bdate, g AS d_idx
        FROM generate_series(0, 89) AS g
      ),
      bills AS (
        SELECT
          d.bdate,
          d.d_idx,
          b AS b_idx,
          gen_random_uuid() AS order_id,
          (d.d_idx * 150 + b + 1) AS seq_no
        FROM days d
        CROSS JOIN generate_series(1, 150) AS b
      ),
      ins_orders AS (
        INSERT INTO pos_order (
          id, tenant_id, outlet_id, client_id, order_number, business_date,
          order_type, channel_id, status, totals, created_by, updated_at
        )
        SELECT
          order_id,
          ${t.tenantId}::uuid,
          ${outletId}::uuid,
          gen_random_uuid(),
          b_idx,
          bdate,
          'TAKEAWAY'::"OrderType",
          ${channel.id}::uuid,
          'PAID'::"OrderStatus",
          '{"grossPaise":25000,"discountPaise":0,"taxablePaise":25000,"taxPaise":1250,"grandTotalPaise":26250}'::jsonb,
          ${t.ownerId}::uuid,
          NOW()
        FROM bills
        RETURNING id, outlet_id, business_date
      ),
      ins_items AS (
        INSERT INTO order_item (
          id, tenant_id, outlet_id, order_id, business_date, client_id,
          menu_item_id, variant_id, item_name, variant_name,
          unit_price_paise, qty, tax_rate_bp, updated_at
        )
        SELECT
          gen_random_uuid(),
          ${t.tenantId}::uuid,
          outlet_id,
          id,
          business_date,
          gen_random_uuid(),
          ${item.id}::uuid,
          ${variant.id}::uuid,
          'Biryani',
          'Full',
          25000,
          1,
          500,
          NOW()
        FROM ins_orders
      ),
      ins_inv AS (
        INSERT INTO invoice (
          id, tenant_id, outlet_id, order_id, business_date,
          document_type, series, financial_year, sequence_no, invoice_number,
          totals, seller_snapshot, updated_at
        )
        SELECT
          gen_random_uuid(),
          ${t.tenantId}::uuid,
          b.outlet_id,
          b.id,
          b.business_date,
          'TAX_INVOICE'::"InvoiceDocumentType",
          'PRF',
          '2026-27',
          row_number() OVER (),
          'PRF/26-27/' || lpad((row_number() OVER ())::text, 6, '0'),
          '{"grossPaise":25000,"discountPaise":0,"taxablePaise":25000,"cgstPaise":625,"sgstPaise":625,"taxPaise":1250,"serviceChargePaise":0,"grandTotalPaise":26250}'::jsonb,
          '{}'::jsonb,
          NOW()
        FROM ins_orders b
      )
      INSERT INTO payment (
        id, tenant_id, outlet_id, order_id, business_date, client_id,
        method, amount_paise, received_by, updated_at
      )
      SELECT
        gen_random_uuid(),
        ${t.tenantId}::uuid,
        outlet_id,
        id,
        business_date,
        gen_random_uuid(),
        'UPI'::"PaymentMethod",
        26250,
        ${t.ownerId}::uuid,
        NOW()
      FROM ins_orders;
    `;

    await ownerPrisma.$executeRaw`ANALYZE invoice, order_item, payment, pos_order;`;

    const fromDate = '2026-09-09';
    const toDate = '2026-12-07';

    for (const reportName of ['sales-summary', 'payment-methods', 'item-sales', 'tax-summary']) {
      const t0 = performance.now();
      const res = await request(app.getHttpServer())
        .get(`/reports/${reportName}?outletIds=${outletId}&fromDate=${fromDate}&toDate=${toDate}`)
        .set('Authorization', `Bearer ${t.accessToken}`)
        .expect(200);
      const elapsedMs = performance.now() - t0;
      const body = res.body as ReportResult;
      expect(body.rows.length).toBeGreaterThan(0);
      expect(elapsedMs).toBeLessThan(2000);
      console.log(`Report ${reportName} (90 days, 13,500 bills): ${elapsedMs.toFixed(1)} ms`);
    }
  }, 120_000);

  it('matches hand-calculated totals across all 5 P0 reports for 10 bills, 1 cancellation, and 1 partial credit note', async () => {
    const t = await createTenantWithOwner('P0 HandCalc Bistro');
    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${t.accessToken}`)
      .send({ name: 'P0 Main', businessType: 'RESTAURANT' })
      .expect(201);
    const outletId = (outletRes.body as { id: string }).id;

    const otherOutletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${t.accessToken}`)
      .send({ name: 'P0 Unassigned', businessType: 'RESTAURANT' })
      .expect(201);
    const otherOutletId = (otherOutletRes.body as { id: string }).id;

    const manager = await createStaff({
      tenantId: t.tenantId,
      roleName: 'Manager',
      outletIds: [outletId],
    });

    const dineInCh = await ownerPrisma.salesChannel.create({
      data: { tenantId: t.tenantId, code: 'DINE_IN', name: 'Dine In' },
    });
    const takeawayCh = await ownerPrisma.salesChannel.create({
      data: { tenantId: t.tenantId, code: 'TAKEAWAY', name: 'Takeaway' },
    });

    const gst5 = await ownerPrisma.taxRule.create({
      data: { tenantId: t.tenantId, name: 'GST 5%', rateBp: 500 },
    });
    const gst18 = await ownerPrisma.taxRule.create({
      data: { tenantId: t.tenantId, name: 'GST 18%', rateBp: 1800 },
    });

    const catFood = await ownerPrisma.menuCategory.create({
      data: { tenantId: t.tenantId, name: 'Starters', sortOrder: 1 },
    });
    const catBev = await ownerPrisma.menuCategory.create({
      data: { tenantId: t.tenantId, name: 'Beverages', sortOrder: 2 },
    });

    const paneer = await ownerPrisma.menuItem.create({
      data: {
        tenantId: t.tenantId,
        categoryId: catFood.id,
        name: 'Paneer Tikka',
        foodType: 'VEG',
        taxRuleId: gst5.id,
        sortOrder: 1,
      },
    });
    const paneerFull = await ownerPrisma.variant.create({
      data: { tenantId: t.tenantId, itemId: paneer.id, name: 'Full', pricePaise: 20_000 },
    });

    const coffee = await ownerPrisma.menuItem.create({
      data: {
        tenantId: t.tenantId,
        categoryId: catBev.id,
        name: 'Cold Coffee',
        foodType: 'VEG',
        taxRuleId: gst18.id,
        sortOrder: 2,
      },
    });
    const coffeeTall = await ownerPrisma.variant.create({
      data: { tenantId: t.tenantId, itemId: coffee.id, name: 'Tall', pricePaise: 10_000 },
    });

    // Helper to insert a deterministic bill
    async function seedBill(opts: {
      seq: number;
      businessDate: string;
      orderType: 'DINE_IN' | 'TAKEAWAY';
      item: 'paneer' | 'coffee';
      qty: number;
      discountPaise?: number;
      method: 'CASH' | 'UPI' | 'CARD';
      status?: 'ISSUED' | 'CANCELLED';
    }) {
      const unitPrice = opts.item === 'paneer' ? 20_000 : 10_000;
      const rateBp = opts.item === 'paneer' ? 500 : 1800;
      const hsn = opts.item === 'paneer' ? '2106' : '2202';
      const gross = unitPrice * opts.qty;
      const disc = opts.discountPaise ?? 0;
      const taxable = gross - disc;
      const tax = Math.round((taxable * rateBp) / 10_000);
      const cgst = Math.floor(tax / 2);
      const sgst = tax - cgst;
      const grand = taxable + tax;

      const ord = await ownerPrisma.posOrder.create({
        data: {
          tenantId: t.tenantId,
          outletId,
          clientId: randomUUID(),
          orderNumber: opts.seq,
          businessDate: opts.businessDate,
          orderType: opts.orderType,
          channelId: opts.orderType === 'DINE_IN' ? dineInCh.id : takeawayCh.id,
          status: opts.status === 'CANCELLED' ? 'CANCELLED' : 'PAID',
          orderDiscount: disc > 0 ? { type: 'AMOUNT', value: disc } : undefined,
          totals: {
            grossPaise: gross,
            discountPaise: disc,
            taxablePaise: taxable,
            cgstPaise: cgst,
            sgstPaise: sgst,
            taxPaise: tax,
            serviceChargePaise: 0,
            roundOffPaise: 0,
            grandTotalPaise: grand,
          },
          createdBy: t.ownerId,
        },
      });

      const oi = await ownerPrisma.orderItem.create({
        data: {
          tenantId: t.tenantId,
          outletId,
          orderId: ord.id,
          businessDate: opts.businessDate,
          clientId: randomUUID(),
          menuItemId: opts.item === 'paneer' ? paneer.id : coffee.id,
          variantId: opts.item === 'paneer' ? paneerFull.id : coffeeTall.id,
          itemName: opts.item === 'paneer' ? 'Paneer Tikka' : 'Cold Coffee',
          variantName: opts.item === 'paneer' ? 'Full' : 'Tall',
          unitPricePaise: unitPrice,
          qty: opts.qty,
          taxRateBp: rateBp,
          hsnCode: hsn,
        },
      });

      const inv = await ownerPrisma.invoice.create({
        data: {
          tenantId: t.tenantId,
          outletId,
          orderId: ord.id,
          businessDate: opts.businessDate,
          documentType: 'TAX_INVOICE',
          series: 'P0',
          financialYear: '2026-27',
          sequenceNo: opts.seq,
          invoiceNumber: `P0/26-27/${String(opts.seq).padStart(6, '0')}`,
          status: opts.status ?? 'ISSUED',
          totals: {
            grossPaise: gross,
            discountPaise: disc,
            taxablePaise: taxable,
            cgstPaise: cgst,
            sgstPaise: sgst,
            taxPaise: tax,
            serviceChargePaise: 0,
            roundOffPaise: 0,
            grandTotalPaise: grand,
            documentType: 'TAX_INVOICE',
            taxSummary: [
              { rateBp, taxablePaise: taxable, cgstPaise: cgst, sgstPaise: sgst, taxPaise: tax },
            ],
          },
          sellerSnapshot: {},
        },
      });

      await ownerPrisma.payment.create({
        data: {
          tenantId: t.tenantId,
          outletId,
          orderId: ord.id,
          businessDate: opts.businessDate,
          clientId: randomUUID(),
          method: opts.method,
          amountPaise: grand,
          receivedBy: t.ownerId,
        },
      });

      return { ord, oi, inv, grand, taxable, cgst, sgst, tax, gross, disc };
    }

    // Day 1 (2026-12-01): 6 bills
    // 1..4: Paneer x1 (20_000 + 1_000 = 21_000 each, DINE_IN, CASH)
    const b1 = await seedBill({ seq: 1, businessDate: '2026-12-01', orderType: 'DINE_IN', item: 'paneer', qty: 1, method: 'CASH' });
    await seedBill({ seq: 2, businessDate: '2026-12-01', orderType: 'DINE_IN', item: 'paneer', qty: 1, method: 'CASH' });
    await seedBill({ seq: 3, businessDate: '2026-12-01', orderType: 'DINE_IN', item: 'paneer', qty: 1, method: 'UPI' });
    // 4: Cancelled bill (20_000 + 1_000 = 21_000) + full credit note on Day 1
    const b4 = await seedBill({ seq: 4, businessDate: '2026-12-01', orderType: 'DINE_IN', item: 'paneer', qty: 1, method: 'CASH', status: 'CANCELLED' });
    await ownerPrisma.creditNote.create({
      data: {
        tenantId: t.tenantId,
        outletId,
        invoiceId: b4.inv.id,
        businessDate: '2026-12-01',
        number: 'P0-CN/26-27/000001',
        financialYear: '2026-27',
        reason: 'Full cancellation',
        lines: [{ orderItemId: b4.oi.id, itemName: 'Paneer Tikka', variantName: 'Full', qty: 1, unitPricePaise: 20_000, addons: [], taxRateBp: 500 }],
        totals: {
          grossPaise: 20_000,
          discountPaise: 0,
          taxablePaise: 20_000,
          cgstPaise: 500,
          sgstPaise: 500,
          taxPaise: 1_000,
          grandTotalPaise: 21_000,
          documentType: 'TAX_INVOICE',
          taxSummary: [{ rateBp: 500, taxablePaise: 20_000, cgstPaise: 500, sgstPaise: 500, taxPaise: 1_000 }],
        },
        refundMethod: 'CASH',
        createdBy: t.ownerId,
      },
    });
    // 5..6: Coffee x2 (20_000 + 3_600 = 23_600 each, TAKEAWAY, UPI & CARD)
    await seedBill({ seq: 5, businessDate: '2026-12-01', orderType: 'TAKEAWAY', item: 'coffee', qty: 2, method: 'UPI' });
    await seedBill({ seq: 6, businessDate: '2026-12-01', orderType: 'TAKEAWAY', item: 'coffee', qty: 2, method: 'CARD' });

    // Day 2 (2026-12-02): 4 bills
    // 7: Paneer x2 with 2_000 discount -> gross 40_000, disc 2_000, net 38_000, tax 1_900 (950+950), grand 39_900
    await seedBill({ seq: 7, businessDate: '2026-12-02', orderType: 'DINE_IN', item: 'paneer', qty: 2, discountPaise: 2_000, method: 'UPI' });
    // 8..10: Coffee x1 (10_000 + 1_800 = 11_800 each, TAKEAWAY, CASH/UPI/CARD)
    await seedBill({ seq: 8, businessDate: '2026-12-02', orderType: 'TAKEAWAY', item: 'coffee', qty: 1, method: 'CASH' });
    await seedBill({ seq: 9, businessDate: '2026-12-02', orderType: 'TAKEAWAY', item: 'coffee', qty: 1, method: 'UPI' });
    await seedBill({ seq: 10, businessDate: '2026-12-02', orderType: 'TAKEAWAY', item: 'coffee', qty: 1, method: 'CARD' });

    // Partial credit note on Day 2 against b1 (10_000 + 500 = 10_500 via CASH)
    await ownerPrisma.creditNote.create({
      data: {
        tenantId: t.tenantId,
        outletId,
        invoiceId: b1.inv.id,
        businessDate: '2026-12-02',
        number: 'P0-CN/26-27/000002',
        financialYear: '2026-27',
        reason: 'Partial refund',
        lines: [{ orderItemId: b1.oi.id, itemName: 'Paneer Tikka', variantName: 'Full', qty: 0, unitPricePaise: 10_000, addons: [], taxRateBp: 500 }],
        totals: {
          grossPaise: 0,
          discountPaise: 0,
          taxablePaise: 10_000,
          cgstPaise: 250,
          sgstPaise: 250,
          taxPaise: 500,
          grandTotalPaise: 10_500,
          documentType: 'TAX_INVOICE',
          taxSummary: [{ rateBp: 500, taxablePaise: 10_000, cgstPaise: 250, sgstPaise: 250, taxPaise: 500 }],
        },
        refundMethod: 'CASH',
        createdBy: t.ownerId,
      },
    });

    const fromDate = '2026-12-01';
    const toDate = '2026-12-02';

    // Manager cannot access unassigned outlet
    await request(app.getHttpServer())
      .get(`/reports/daily-sales?outletIds=${otherOutletId}&fromDate=${fromDate}&toDate=${toDate}`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .expect(403);

    // 1. daily-sales verification
    // Day 1 invoices: 4*21_000 + 2*23_600 = 131_200; CN: 21_000 -> netAfterCN = 110_200
    // Day 2 invoices: 39_900 + 3*11_800 = 75_300; CN: 10_500 -> netAfterCN = 64_800
    // Totals: 10 bills, gross = 190_000, disc = 2_000, net = 188_000, tax = 18_500 (cgst 9_250, sgst 9_250), grand = 206_500, cn = 31_500, netAfterCN = 175_000
    const dailyRes = await request(app.getHttpServer())
      .get(`/reports/daily-sales?fromDate=${fromDate}&toDate=${toDate}`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .expect(200);
    const daily = dailyRes.body as ReportResult;
    expect(daily.rows).toHaveLength(2);
    expect(daily.rows[0].bills).toBe(6);
    expect(daily.rows[0].grandTotalPaise).toBe(131_200);
    expect(daily.rows[0].creditNotesPaise).toBe(21_000);
    expect(daily.rows[0].netAfterCreditNotesPaise).toBe(110_200);
    expect(daily.rows[1].bills).toBe(4);
    expect(daily.rows[1].grandTotalPaise).toBe(75_300);
    expect(daily.rows[1].creditNotesPaise).toBe(10_500);
    expect(daily.rows[1].netAfterCreditNotesPaise).toBe(64_800);
    expect(daily.totals.bills).toBe(10);
    expect(daily.totals.grossPaise).toBe(190_000);
    expect(daily.totals.discountsPaise).toBe(2_000);
    expect(daily.totals.netSalesPaise).toBe(188_000);
    expect(daily.totals.cgstPaise).toBe(9_250);
    expect(daily.totals.sgstPaise).toBe(9_250);
    expect(daily.totals.grandTotalPaise).toBe(206_500);
    expect(daily.totals.creditNotesPaise).toBe(31_500);
    expect(daily.totals.netAfterCreditNotesPaise).toBe(175_000);

    // 2. item-sales + categoryId & orderType filters
    // Paneer: qty 6 - 1 (b4 CN) = 5, gross 120_000 - 20_000 = 100_000, disc 2_000, net 98_000
    // Coffee: qty 7, gross 70_000, disc 0, net 70_000
    const itemRes = await request(app.getHttpServer())
      .get(`/reports/item-sales?fromDate=${fromDate}&toDate=${toDate}`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .expect(200);
    const items = itemRes.body as ReportResult;
    expect(items.rows[0].itemName).toBe('Paneer Tikka');
    expect(items.rows[0].qtySold).toBe(5);
    expect(items.rows[0].netPaise).toBe(98_000);
    expect(items.rows[1].itemName).toBe('Cold Coffee');
    expect(items.rows[1].qtySold).toBe(7);
    expect(items.rows[1].netPaise).toBe(70_000);
    expect(items.totals.netPaise).toBe(168_000);

    const filteredItemsRes = await request(app.getHttpServer())
      .get(`/reports/item-sales?fromDate=${fromDate}&toDate=${toDate}&categoryId=${catBev.id}&orderType=TAKEAWAY`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .expect(200);
    const filteredItems = filteredItemsRes.body as ReportResult;
    expect(filteredItems.rows).toHaveLength(1);
    expect(filteredItems.rows[0].itemName).toBe('Cold Coffee');
    expect(filteredItems.rows[0].qtySold).toBe(7);

    // 3. category-sales
    const catRes = await request(app.getHttpServer())
      .get(`/reports/category-sales?fromDate=${fromDate}&toDate=${toDate}`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .expect(200);
    const cats = catRes.body as ReportResult;
    expect(cats.rows[0].categoryName).toBe('Starters');
    expect(cats.rows[0].netPaise).toBe(98_000);
    expect(cats.rows[1].categoryName).toBe('Beverages');
    expect(cats.rows[1].netPaise).toBe(70_000);

    // 4. payment-modes (refunds shown separately)
    // Total collected = 206_500, total refunded = 31_500, net = 175_000
    const payRes = await request(app.getHttpServer())
      .get(`/reports/payment-modes?fromDate=${fromDate}&toDate=${toDate}`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .expect(200);
    const pay = payRes.body as ReportResult;
    expect(pay.totals.collectedPaise).toBe(206_500);
    expect(pay.totals.refundedPaise).toBe(31_500);
    expect(pay.totals.netPaise).toBe(175_000);

    // 5. gst-summary: accountant label/disclaimer, rate-wise, HSN-wise, document summary
    // 5% GST net of CN: taxable 118_000 - 20_000 - 10_000 = 88_000, tax = 5_900 - 1_000 - 500 = 4_400
    // 18% GST: taxable 70_000, tax = 12_600
    const gstRes = await request(app.getHttpServer())
      .get(`/reports/gst-summary?fromDate=${fromDate}&toDate=${toDate}`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .expect(200);
    const gst = gstRes.body as ReportResult & {
      sections: {
        hsnSummary: Array<{ hsnCode: string; taxablePaise: number; taxPaise: number }>;
        documentSummary: {
          firstInvoiceNumber: string;
          lastInvoiceNumber: string;
          totalIssued: number;
          cancelledCount: number;
          firstCreditNoteNumber: string;
          lastCreditNoteNumber: string;
          totalCreditNotes: number;
        };
      };
    };
    expect(gst.meta.subtitle).toBe('For your accountant');
    expect(gst.meta.disclaimer).toContain('CA should confirm');
    expect(gst.totals.taxablePaise).toBe(158_000);
    expect(gst.totals.taxPaise).toBe(17_000);
    expect(gst.sections.documentSummary).toEqual({
      firstInvoiceNumber: 'P0/26-27/000001',
      lastInvoiceNumber: 'P0/26-27/000010',
      totalIssued: 10,
      cancelledCount: 1,
      firstCreditNoteNumber: 'P0-CN/26-27/000001',
      lastCreditNoteNumber: 'P0-CN/26-27/000002',
      totalCreditNotes: 2,
    });
    expect(gst.sections.hsnSummary.find((h) => h.hsnCode === '2202')?.taxablePaise).toBe(70_000);
  });

  it('matches hand-calculated totals across all 6 P1 reports (hourly, discounts/voids, cancellations, staff, order types, day close history)', async () => {
    const t = await createTenantWithOwner('P1 Bistro');
    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${t.accessToken}`)
      .send({ name: 'P1 Outlet', businessType: 'RESTAURANT' })
      .expect(201);
    const outletId = (outletRes.body as { id: string }).id;

    const manager = await createStaff({
      tenantId: t.tenantId,
      roleName: 'Manager',
      outletIds: [outletId],
    });
    const cashier = await createStaff({
      tenantId: t.tenantId,
      roleName: 'Cashier',
      outletIds: [outletId],
    });

    const dineInCh = await ownerPrisma.salesChannel.create({
      data: { tenantId: t.tenantId, code: 'DINE_IN', name: 'Dine In' },
    });
    const onlineCh = await ownerPrisma.salesChannel.create({
      data: { tenantId: t.tenantId, code: 'ONLINE', name: 'Online' },
    });
    const gst5 = await ownerPrisma.taxRule.create({
      data: { tenantId: t.tenantId, name: 'GST 5%', rateBp: 500 },
    });
    const cat = await ownerPrisma.menuCategory.create({
      data: { tenantId: t.tenantId, name: 'Mains', sortOrder: 1 },
    });
    const item = await ownerPrisma.menuItem.create({
      data: {
        tenantId: t.tenantId,
        categoryId: cat.id,
        name: 'Butter Chicken',
        foodType: 'NON_VEG',
        taxRuleId: gst5.id,
      },
    });
    const variant = await ownerPrisma.variant.create({
      data: { tenantId: t.tenantId, itemId: item.id, name: 'Full', pricePaise: 30_000 },
    });

    // Order 1 (by Cashier, DINE_IN, 13:00 IST on 2026-12-01 = 07:30 UTC):
    // 1 active item (30_000) with 3_000 discount + 1 voided item (30_000)
    const ord1 = await ownerPrisma.posOrder.create({
      data: {
        tenantId: t.tenantId,
        outletId,
        clientId: randomUUID(),
        orderNumber: 1,
        businessDate: '2026-12-01',
        orderType: 'DINE_IN',
        channelId: dineInCh.id,
        status: 'PAID',
        orderDiscount: { type: 'AMOUNT', value: 3_000 },
        totals: { grossPaise: 30_000, discountPaise: 3_000, taxablePaise: 27_000, taxPaise: 1_350, grandTotalPaise: 28_350 },
        createdBy: cashier.userId,
      },
    });
    const discApproval = await ownerPrisma.approval.create({
      data: {
        tenantId: t.tenantId,
        outletId,
        action: 'DISCOUNT',
        orderId: ord1.id,
        approvedBy: manager.userId,
        requestedBy: cashier.userId,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await ownerPrisma.auditLog.create({
      data: {
        tenantId: t.tenantId,
        userId: cashier.userId,
        action: 'ORDER_DISCOUNT_APPLIED',
        entityType: 'pos_order',
        entityId: ord1.id,
        metadata: {
          approvedBy: manager.userId,
          approvalId: discApproval.id,
          discountPaise: 3_000,
          reason: 'VIP guest',
        },
      },
    });
    const voidApproval = await ownerPrisma.approval.create({
      data: {
        tenantId: t.tenantId,
        outletId,
        action: 'VOID_ITEM',
        orderId: ord1.id,
        approvedBy: manager.userId,
        requestedBy: cashier.userId,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await ownerPrisma.orderItem.create({
      data: {
        tenantId: t.tenantId,
        outletId,
        orderId: ord1.id,
        businessDate: '2026-12-01',
        clientId: randomUUID(),
        menuItemId: item.id,
        variantId: variant.id,
        itemName: 'Butter Chicken',
        variantName: 'Full',
        unitPricePaise: 30_000,
        qty: 1,
        taxRateBp: 500,
        status: 'ACTIVE',
      },
    });
    await ownerPrisma.orderItem.create({
      data: {
        tenantId: t.tenantId,
        outletId,
        orderId: ord1.id,
        businessDate: '2026-12-01',
        clientId: randomUUID(),
        menuItemId: item.id,
        variantId: variant.id,
        itemName: 'Butter Chicken',
        variantName: 'Full',
        unitPricePaise: 30_000,
        qty: 1,
        taxRateBp: 500,
        status: 'VOIDED',
        voidReason: 'Wrong punch',
        voidedBy: cashier.userId,
        approvalId: voidApproval.id,
      },
    });
    await ownerPrisma.invoice.create({
      data: {
        tenantId: t.tenantId,
        outletId,
        orderId: ord1.id,
        businessDate: '2026-12-01',
        documentType: 'TAX_INVOICE',
        series: 'P1',
        financialYear: '2026-27',
        sequenceNo: 1,
        invoiceNumber: 'P1/26-27/000001',
        issuedAt: new Date('2026-12-01T07:30:00.000Z'), // 13:00 IST
        totals: { grossPaise: 30_000, discountPaise: 3_000, taxablePaise: 27_000, taxPaise: 1_350, grandTotalPaise: 28_350 },
        sellerSnapshot: {},
      },
    });

    // Order 2 (by Manager, DELIVERY ZOMATO, 20:00 IST on 2026-12-02 = 14:30 UTC):
    // 2 qty (60_000), cancelled with credit note approved by Owner
    const ord2 = await ownerPrisma.posOrder.create({
      data: {
        tenantId: t.tenantId,
        outletId,
        clientId: randomUUID(),
        orderNumber: 2,
        businessDate: '2026-12-02',
        orderType: 'DELIVERY',
        aggregator: 'ZOMATO',
        aggregatorOrderRef: 'ZOM-2',
        channelId: onlineCh.id,
        status: 'CANCELLED',
        totals: { grossPaise: 60_000, discountPaise: 0, taxablePaise: 60_000, taxPaise: 3_000, grandTotalPaise: 63_000 },
        createdBy: manager.userId,
      },
    });
    const inv2 = await ownerPrisma.invoice.create({
      data: {
        tenantId: t.tenantId,
        outletId,
        orderId: ord2.id,
        businessDate: '2026-12-02',
        documentType: 'TAX_INVOICE',
        series: 'P1',
        financialYear: '2026-27',
        sequenceNo: 2,
        invoiceNumber: 'P1/26-27/000002',
        status: 'CANCELLED',
        issuedAt: new Date('2026-12-02T14:30:00.000Z'), // 20:00 IST
        totals: { grossPaise: 60_000, discountPaise: 0, taxablePaise: 60_000, taxPaise: 3_000, grandTotalPaise: 63_000 },
        sellerSnapshot: {},
      },
    });
    const cancelApproval = await ownerPrisma.approval.create({
      data: {
        tenantId: t.tenantId,
        outletId,
        action: 'CANCEL_BILL',
        orderId: ord2.id,
        approvedBy: t.ownerId,
        requestedBy: manager.userId,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await ownerPrisma.creditNote.create({
      data: {
        tenantId: t.tenantId,
        outletId,
        invoiceId: inv2.id,
        businessDate: '2026-12-02',
        number: 'P1-CN/26-27/000001',
        financialYear: '2026-27',
        reason: 'Zomato order cancelled',
        lines: [],
        totals: { grossPaise: 60_000, discountPaise: 0, taxablePaise: 60_000, taxPaise: 3_000, grandTotalPaise: 63_000 },
        refundMethod: 'UPI',
        approvalId: cancelApproval.id,
        createdBy: manager.userId,
        createdAt: new Date('2026-12-02T14:45:00.000Z'), // 20:15 IST
      },
    });

    // Closed day session on 2026-12-01
    await ownerPrisma.daySession.create({
      data: {
        tenantId: t.tenantId,
        outletId,
        businessDate: '2026-12-01',
        status: 'CLOSED',
        openedBy: cashier.userId,
        openingCashPaise: 50_000,
        closedBy: manager.userId,
        closedAt: new Date('2026-12-01T17:30:00.000Z'),
        expectedCashPaise: 78_350,
        countedCashPaise: 73_350,
        differencePaise: -5_000,
        differenceReason: 'Short by Rs 50',
      },
    });

    const fromDate = '2026-12-01';
    const toDate = '2026-12-02';

    // 1. hourly-sales (2 days: 13:00 IST has 1 bill / 27_000 net; 20:00 IST has 1 bill / 60_000 - 60_000 = 0 net)
    const hourlyRes = await request(app.getHttpServer())
      .get(`/reports/hourly-sales?fromDate=${fromDate}&toDate=${toDate}`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .expect(200);
    const hourly = hourlyRes.body as ReportResult;
    expect(hourly.rows).toHaveLength(24);
    expect(hourly.rows[13].bills).toBe(1);
    expect(hourly.rows[13].netSalesPaise).toBe(27_000);
    expect(hourly.rows[13].avgBills).toBe(0.5);
    expect(hourly.rows[13].avgNetSalesPaise).toBe(13_500);
    expect(hourly.rows[20].bills).toBe(1);
    expect(hourly.rows[20].netSalesPaise).toBe(0);
    expect(hourly.totals.netSalesPaise).toBe(27_000);

    // 2. discounts-and-voids
    const dvRes = await request(app.getHttpServer())
      .get(`/reports/discounts-and-voids?fromDate=${fromDate}&toDate=${toDate}`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .expect(200);
    const dv = dvRes.body as ReportResult;
    expect(dv.rows).toHaveLength(2);
    expect(dv.rows[0].kind).toBe('DISCOUNT');
    expect(dv.rows[0].amountPaise).toBe(3_000);
    expect(dv.rows[0].reason).toBe('VIP guest');
    expect(dv.rows[0].performedBy).toBe('Cashier Staff');
    expect(dv.rows[0].approvedBy).toBe('Manager Staff');
    expect(dv.rows[1].kind).toBe('VOID');
    expect(dv.rows[1].amountPaise).toBe(30_000);
    expect(dv.rows[1].reason).toBe('Wrong punch');
    expect(dv.totals.amountPaise).toBe(33_000);

    // 3. cancellations
    const cancelRes = await request(app.getHttpServer())
      .get(`/reports/cancellations?fromDate=${fromDate}&toDate=${toDate}`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .expect(200);
    const cancels = cancelRes.body as ReportResult;
    expect(cancels.rows).toHaveLength(1);
    expect(cancels.rows[0].type).toBe('CANCELLED_BILL');
    expect(cancels.rows[0].amountPaise).toBe(63_000);
    expect(cancels.rows[0].reason).toBe('Zomato order cancelled');
    expect(cancels.rows[0].createdBy).toBe('Manager Staff');
    expect(cancels.rows[0].approvedBy).toBe('P1 Bistro Owner');

    // 4. staff-sales
    const staffRes = await request(app.getHttpServer())
      .get(`/reports/staff-sales?fromDate=${fromDate}&toDate=${toDate}`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .expect(200);
    const staff = staffRes.body as ReportResult;
    expect(staff.rows).toHaveLength(2);
    expect(staff.rows[0].staffName).toBe('Cashier Staff');
    expect(staff.rows[0].netSalesPaise).toBe(27_000);
    expect(staff.rows[0].discountsGivenPaise).toBe(3_000);
    expect(staff.rows[1].staffName).toBe('Manager Staff');
    expect(staff.rows[1].netSalesPaise).toBe(0);
    expect(staff.totals.netSalesPaise).toBe(27_000);

    // 5. order-types
    const otRes = await request(app.getHttpServer())
      .get(`/reports/order-types?fromDate=${fromDate}&toDate=${toDate}`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .expect(200);
    const ot = otRes.body as ReportResult;
    expect(ot.rows).toHaveLength(2);
    expect(ot.rows[0].channelLabel).toBe('DINE_IN');
    expect(ot.rows[0].netSalesPaise).toBe(27_000);
    expect(ot.rows[1].channelLabel).toBe('ONLINE (ZOMATO)');
    expect(ot.rows[1].netSalesPaise).toBe(0);
    expect(ot.totals.netSalesPaise).toBe(27_000);

    // 6. day-close-history
    const dcRes = await request(app.getHttpServer())
      .get(`/reports/day-close-history?fromDate=${fromDate}&toDate=${toDate}`)
      .set('Authorization', `Bearer ${manager.accessToken}`)
      .expect(200);
    const dc = dcRes.body as ReportResult;
    expect(dc.rows).toHaveLength(1);
    expect(dc.rows[0].businessDate).toBe('2026-12-01');
    expect(dc.rows[0].expectedCashPaise).toBe(78_350);
    expect(dc.rows[0].countedCashPaise).toBe(73_350);
    expect(dc.rows[0].differencePaise).toBe(-5_000);
    expect(dc.totals.differencePaise).toBe(-5_000);
  });
});
