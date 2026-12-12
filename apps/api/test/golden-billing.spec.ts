import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import {
  buildReceiptDocument,
  formatCurrencyEscPos,
  formatCurrencyHtml,
  type ReceiptInvoiceInput,
  toEscPos,
  toHtml,
} from '@restaurant-saas/receipt';
import * as argon2 from 'argon2';
import { parse } from 'csv-parse/sync';
import { randomInt, randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { AuthTokensResponse } from '../src/auth/auth.service.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import { GLOBAL_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { RedisService } from '../src/redis/redis.service.js';

interface GoldenOrderRow {
  order_ref: string;
  line_no: string;
  order_type: string;
  channel: string;
  item: string;
  variant: string;
  unit_price_paise: string;
  addons_paise: string;
  qty: string;
  tax_rate_bp: string;
  line_discount: string;
  order_discount: string;
  prices_include_gst: string;
  gst_scheme: string;
  service_charge_bp: string;
  round_off: string;
}

interface GoldenExpectedRow {
  order_ref: string;
  expected_taxable_paise: string;
  expected_cgst_paise: string;
  expected_sgst_paise: string;
  expected_service_charge_paise: string;
  expected_round_off_paise: string;
  expected_grand_total_paise: string;
}

interface ParsedDiscount {
  type: 'PERCENT' | 'AMOUNT';
  value: number;
}

function parseDiscountSpec(raw: string): ParsedDiscount | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '0') {
    return null;
  }
  if (trimmed.endsWith('%')) {
    const pct = Number(trimmed.slice(0, -1));
    return { type: 'PERCENT', value: Math.round(pct * 100) };
  }
  return { type: 'AMOUNT', value: Number.parseInt(trimmed, 10) };
}

function mapOrderType(raw: string): 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY' {
  switch (raw.trim().toLowerCase()) {
    case 'dine-in':
      return 'DINE_IN';
    case 'takeaway':
      return 'TAKEAWAY';
    case 'delivery':
    case 'online':
      return 'DELIVERY';
    default:
      throw new Error(`Unsupported order_type in golden CSV: ${raw}`);
  }
}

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

describe('Golden Billing Tests (apps/api/test/golden/*.csv)', () => {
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

  async function createStaffUser(params: {
    tenantId: string;
    roleName: string;
    pin: string;
  }): Promise<{ userId: string; username: string; accessToken: string }> {
    const role = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: params.tenantId, name: params.roleName },
    });
    const permCodes = SYSTEM_ROLE_PERMISSIONS[params.roleName] ?? [];
    for (const code of permCodes) {
      const perm = await ownerPrisma.permission.findUniqueOrThrow({ where: { code } });
      await ownerPrisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
        update: {},
        create: { roleId: role.id, permissionId: perm.id },
      });
    }

    const userId = randomUUID();
    const username = `${params.roleName.toLowerCase()}_${userId.slice(0, 8)}`;
    const pinHash = await argon2.hash(params.pin);

    await ownerPrisma.appUser.create({
      data: {
        id: userId,
        tenantId: params.tenantId,
        name: `${params.roleName} Golden`,
        username,
        phone: nextPhone(),
        pinHash,
        roleId: role.id,
        status: 'ACTIVE',
      },
    });

    const accessToken = await jwtService.signAsync({
      userId,
      tenantId: params.tenantId,
      role: params.roleName,
      permissions: [...permCodes],
    });

    return { userId, username, accessToken };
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

    appPrisma = app.get(PrismaService);
    ownerPrisma = app.get(PrismaMigrateService);
    redis = app.get(RedisService);
    jwtService = app.get(JwtService);

    for (const perm of GLOBAL_PERMISSIONS) {
      await ownerPrisma.permission.upsert({
        where: { code: perm.code },
        update: { description: perm.description },
        create: { code: perm.code, description: perm.description },
      });
    }

    await redis.del(
      'ratelimit:pin:ip:127.0.0.1',
      'ratelimit:pin:ip:::ffff:127.0.0.1',
      'ratelimit:pin:ip:::1',
      'ratelimit:pin:ip:unknown',
    );
  }, 60_000);

  afterAll(async () => {
    for (const tenantId of createdTenantIds) {
      await ownerPrisma.tenant.deleteMany({ where: { id: tenantId } });
    }
    for (const phone of usedPhones) {
      await ownerPrisma.otpCode.deleteMany({ where: { target: phone } });
      await redis.del(`otp:cooldown:${phone}`, `otp:attempts:${phone}`);
    }
    await appPrisma.$disconnect();
    await ownerPrisma.$disconnect();
    await app.close();
  });

  it('replays all 20 golden orders via real API endpoints and matches expected.csv to the paisa plus ESC/POS & HTML totals', async () => {
    const goldenDir = path.resolve(process.cwd(), 'test/golden');
    const ordersRaw = fs.readFileSync(path.join(goldenDir, 'orders.csv'), 'utf8');
    const expectedRaw = fs.readFileSync(path.join(goldenDir, 'expected.csv'), 'utf8');

    const orderRows = parse(ordersRaw, {
      columns: true,
      skip_empty_lines: true,
      trim: true,
    }) as GoldenOrderRow[];

    const expectedRows = parse(expectedRaw, {
      columns: true,
      skip_empty_lines: true,
      trim: true,
    }) as GoldenExpectedRow[];

    const expectedByRef = new Map(expectedRows.map((row) => [row.order_ref, row]));
    const linesByRef = new Map<string, GoldenOrderRow[]>();
    for (const row of orderRows) {
      const existing = linesByRef.get(row.order_ref) ?? [];
      existing.push(row);
      linesByRef.set(row.order_ref, existing);
    }

    const owner = await signupOwner('Golden Kitchen', 'Golden Owner');
    const tenantId = owner.user.tenantId;
    const ownerToken = owner.accessToken;

    const cashier = await createStaffUser({
      tenantId,
      roleName: 'Cashier',
      pin: '1122',
    });
    const managerPin = '9988';
    const manager = await createStaffUser({
      tenantId,
      roleName: 'Manager',
      pin: managerPin,
    });

    const catRes = await request(app.getHttpServer())
      .post('/categories')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Golden Menu' })
      .expect(201);
    const categoryId = (catRes.body as { id: string }).id;

    // Cache channels, tax rules, and addon options per rate/price
    const existingChannelsRes = await request(app.getHttpServer())
      .get('/sales-channels')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const channelByCode = new Map<string, string>();
    for (const ch of existingChannelsRes.body as Array<{ id: string; code: string }>) {
      channelByCode.set(ch.code.toUpperCase(), ch.id);
    }

    const ensureChannel = async (rawCode: string): Promise<string> => {
      const upper = rawCode.trim().toUpperCase();
      if (channelByCode.has(upper)) {
        return upper;
      }
      await request(app.getHttpServer())
        .post('/sales-channels')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ code: upper, name: rawCode.trim() })
        .expect(201);
      channelByCode.set(upper, upper);
      return upper;
    };

    const existingTaxRes = await request(app.getHttpServer())
      .get('/tax-rules')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const taxRuleByRate = new Map<number, string>();
    for (const rule of existingTaxRes.body as Array<{ id: string; rateBp: number }>) {
      taxRuleByRate.set(rule.rateBp, rule.id);
    }

    const ensureTaxRule = async (rateBp: number): Promise<string> => {
      const existing = taxRuleByRate.get(rateBp);
      if (existing) return existing;
      const created = await request(app.getHttpServer())
        .post('/tax-rules')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ name: `GST ${rateBp / 100}%`, rateBp })
        .expect(201);
      const id = (created.body as { id: string }).id;
      taxRuleByRate.set(rateBp, id);
      return id;
    };

    const resultsTable: Array<{
      order_ref: string;
      taxable: string;
      cgst: string;
      sgst: string;
      service_charge: string;
      round_off: string;
      grand_total: string;
      escpos: string;
      html: string;
      status: string;
    }> = [];

    const failures: string[] = [];
    const cashierToken = cashier.accessToken;

    let outletIdx = 0;
    for (const [orderRef, lines] of linesByRef.entries()) {
      outletIdx += 1;
      lines.sort((a, b) => Number(a.line_no) - Number(b.line_no));
      const first = lines[0];
      const expected = expectedByRef.get(orderRef);
      if (!expected) {
        throw new Error(`Missing expected.csv row for ${orderRef}`);
      }

      const pricesIncludeGst = first.prices_include_gst.toUpperCase() === 'TRUE';
      const gstScheme = first.gst_scheme.toUpperCase() === 'COMPOSITION' ? 'COMPOSITION' : 'REGULAR';
      const serviceChargeBp = Number.parseInt(first.service_charge_bp, 10);
      const roundOff = first.round_off.toLowerCase() === 'nearest';
      const prefix = outletIdx.toString(36).toUpperCase().padStart(2, '0').slice(-2);

      // 1. Create fresh outlet and configure its exact settings
      const outletRes = await request(app.getHttpServer())
        .post('/outlets')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          name: `Golden ${orderRef}`,
          businessType: 'HYBRID',
        })
        .expect(201);
      const outletBody = outletRes.body as { id: string; code: string };
      const outletId = outletBody.id;

      await request(app.getHttpServer())
        .patch(`/outlets/${outletId}`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          modules: {
            dineIn: true,
            takeaway: true,
            delivery: true,
            tables: true,
            online: true,
          },
          settings: {
            legalName: `Golden ${orderRef} Kitchen`,
            invoicePrefix: prefix,
            gstScheme,
            pricesIncludeGst,
            roundOff,
            maxDiscountBpWithoutApproval: 1000,
            serviceCharge: {
              enabled: serviceChargeBp > 0,
              rateBp: serviceChargeBp,
              taxRateBp: 0,
            },
          },
        })
        .expect(200);

      // Assign cashier and manager to this fresh outlet
      await ownerPrisma.userOutlet.createMany({
        data: [
          { tenantId, userId: cashier.userId, outletId },
          { tenantId, userId: manager.userId, outletId },
        ],
        skipDuplicates: true,
      });

      const orderType = mapOrderType(first.order_type);
      let tableId: string | undefined;
      if (orderType === 'DINE_IN') {
        const areaRes = await request(app.getHttpServer())
          .post(`/outlets/${outletId}/areas`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({ name: 'Main Hall' })
          .expect(201);
        const areaId = (areaRes.body as { id: string }).id;
        const tableRes = await request(app.getHttpServer())
          .post(`/outlets/${outletId}/tables`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({ areaId, name: 'T1', seats: 4 })
          .expect(201);
        tableId = (tableRes.body as { id: string }).id;
      }

      const channelCode = await ensureChannel(first.channel);

      // Create menu items (and addon group/option if addons_paise > 0) for each line
      const lineItemsPrepared: Array<{
        line: GoldenOrderRow;
        variantId: string;
        addonIds: string[];
      }> = [];

      for (const line of lines) {
        const taxRuleId = await ensureTaxRule(Number.parseInt(line.tax_rate_bp, 10));
        const unitPricePaise = Number.parseInt(line.unit_price_paise, 10);
        const addonsPaise = Number.parseInt(line.addons_paise, 10);

        const addonIds: string[] = [];
        let addonGroupIds: string[] = [];
        if (addonsPaise > 0) {
          const agRes = await request(app.getHttpServer())
            .post('/addon-groups')
            .set('Authorization', `Bearer ${ownerToken}`)
            .send({
              name: `${orderRef} L${line.line_no} Addon`,
              minSelect: 0,
              maxSelect: 1,
              addons: [{ name: 'Extra', pricePaise: addonsPaise, foodType: 'VEG' }],
            })
            .expect(201);
          const agBody = agRes.body as { id: string; addons: Array<{ id: string }> };
          addonGroupIds = [agBody.id];
          addonIds.push(agBody.addons[0].id);
        }

        const itemRes = await request(app.getHttpServer())
          .post('/items')
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({
            categoryId,
            taxRuleId,
            name: `${orderRef} ${line.item}`,
            foodType: 'VEG',
            variants: [{ name: line.variant, pricePaise: unitPricePaise }],
          })
          .expect(201);
        const itemBody = itemRes.body as { id: string; variants: Array<{ id: string }> };

        if (addonGroupIds.length > 0) {
          await request(app.getHttpServer())
            .put(`/items/${itemBody.id}/addon-groups`)
            .set('Authorization', `Bearer ${ownerToken}`)
            .send({ groupIds: addonGroupIds })
            .expect(200);
        }

        lineItemsPrepared.push({
          line,
          variantId: itemBody.variants[0].id,
          addonIds,
        });
      }

      // 2. Create order through real API endpoints using cashier token
      const isOnlineLike =
        channelCode === 'ONLINE' || first.order_type.trim().toLowerCase() === 'online';
      const firstLine = lineItemsPrepared[0];
      const createOrderRes = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send({
          clientId: randomUUID(),
          outletId,
          orderType,
          channelCode,
          ...(tableId ? { tableId } : {}),
          ...(isOnlineLike
            ? { aggregator: 'OTHER', aggregatorOrderRef: orderRef }
            : {}),
          items: [
            {
              clientId: randomUUID(),
              variantId: firstLine.variantId,
              qty: Number.parseInt(firstLine.line.qty, 10),
              ...(firstLine.addonIds.length > 0 ? { addonIds: firstLine.addonIds } : {}),
            },
          ],
        })
        .expect(201);

      let currentOrder = createOrderRes.body as {
        id: string;
        version: number;
        items: Array<{ id: string }>;
        totals: { grandTotalPaise: number };
      };
      const orderItemIds: string[] = [currentOrder.items[0].id];

      for (let i = 1; i < lineItemsPrepared.length; i += 1) {
        const nextLine = lineItemsPrepared[i];
        const addRes = await request(app.getHttpServer())
          .post(`/orders/${currentOrder.id}/items`)
          .set('Authorization', `Bearer ${cashierToken}`)
          .send({
            version: currentOrder.version,
            items: [
              {
                clientId: randomUUID(),
                variantId: nextLine.variantId,
                qty: Number.parseInt(nextLine.line.qty, 10),
                ...(nextLine.addonIds.length > 0 ? { addonIds: nextLine.addonIds } : {}),
              },
            ],
          })
          .expect(201);
        currentOrder = addRes.body as typeof currentOrder;
        orderItemIds.push(currentOrder.items[currentOrder.items.length - 1].id);
      }

      // Apply discounts if present
      const orderDiscount = parseDiscountSpec(first.order_discount);
      const lineDiscounts = lineItemsPrepared
        .map((prep, idx) => {
          const parsed = parseDiscountSpec(prep.line.line_discount);
          return parsed ? { itemId: orderItemIds[idx], discount: parsed } : null;
        })
        .filter((d): d is { itemId: string; discount: ParsedDiscount } => d !== null);

      if (orderDiscount || lineDiscounts.length > 0) {
        const discountBody = {
          version: currentOrder.version,
          ...(orderDiscount ? { orderDiscount } : {}),
          ...(lineDiscounts.length > 0 ? { lineDiscounts } : {}),
          reason: `Golden test discount for ${orderRef}`,
        };

        const firstTry = await request(app.getHttpServer())
          .put(`/orders/${currentOrder.id}/discount`)
          .set('Authorization', `Bearer ${cashierToken}`)
          .send(discountBody);

        if (firstTry.status === 200) {
          currentOrder = firstTry.body as typeof currentOrder;
        } else {
          // Request manager approval and retry
          const approvalRes = await request(app.getHttpServer())
            .post('/approvals')
            .set('Authorization', `Bearer ${cashierToken}`)
            .send({
              outletId,
              action: 'DISCOUNT',
              orderId: currentOrder.id,
              username: manager.username,
              pin: managerPin,
            })
            .expect(201);
          const { approvalId } = approvalRes.body as { approvalId: string };

          const retryRes = await request(app.getHttpServer())
            .put(`/orders/${currentOrder.id}/discount`)
            .set('Authorization', `Bearer ${cashierToken}`)
            .send({ ...discountBody, approvalId })
            .expect(200);
          currentOrder = retryRes.body as typeof currentOrder;
        }
      }

      // Service charge endpoint if enabled
      if (serviceChargeBp > 0) {
        const scRes = await request(app.getHttpServer())
          .put(`/orders/${currentOrder.id}/service-charge`)
          .set('Authorization', `Bearer ${cashierToken}`)
          .send({
            version: currentOrder.version,
            enabled: true,
          })
          .expect(200);
        currentOrder = scRes.body as typeof currentOrder;
      }

      // Settle order
      const settleRes = await request(app.getHttpServer())
        .post(`/orders/${currentOrder.id}/settle`)
        .set('Authorization', `Bearer ${cashierToken}`)
        .send({
          version: currentOrder.version,
          payments: [
            {
              clientId: randomUUID(),
              method: 'CASH',
              amountPaise: currentOrder.totals.grandTotalPaise,
              tenderedPaise: currentOrder.totals.grandTotalPaise,
            },
          ],
        })
        .expect(200);

      const { invoice } = settleRes.body as {
        invoice: {
          id: string;
          invoiceNumber: string;
          documentType: 'TAX_INVOICE' | 'BILL_OF_SUPPLY';
          status: 'ISSUED' | 'CANCELLED';
          issuedAt: string;
          sellerSnapshot: ReceiptInvoiceInput['sellerSnapshot'];
          totals: {
            grossPaise: number;
            discountPaise: number;
            taxablePaise: number;
            cgstPaise: number;
            sgstPaise: number;
            serviceChargePaise: number;
            serviceChargeTaxPaise: number;
            roundOffPaise: number;
            grandTotalPaise: number;
            taxSummary?: ReceiptInvoiceInput['totals']['taxSummary'];
          };
        };
      };

      // 3. Compare issued invoice totals to the paisa
      const expTaxable = Number.parseInt(expected.expected_taxable_paise, 10);
      const expCgst = Number.parseInt(expected.expected_cgst_paise, 10);
      const expSgst = Number.parseInt(expected.expected_sgst_paise, 10);
      const expSc = Number.parseInt(expected.expected_service_charge_paise, 10);
      const expRoundOff = Number.parseInt(expected.expected_round_off_paise, 10);
      const expGrandTotal = Number.parseInt(expected.expected_grand_total_paise, 10);

      const act = invoice.totals;
      const matchesTotals =
        act.taxablePaise === expTaxable &&
        act.cgstPaise === expCgst &&
        act.sgstPaise === expSgst &&
        act.serviceChargePaise === expSc &&
        act.roundOffPaise === expRoundOff &&
        act.grandTotalPaise === expGrandTotal;

      // 4. Print through toEscPos and toHtml and assert grand total equals invoice total
      const detailRes = await request(app.getHttpServer())
        .get(`/invoices/${invoice.id}`)
        .set('Authorization', `Bearer ${cashierToken}`)
        .expect(200);
      const detail = detailRes.body as {
        order: {
          orderNumber: number;
          orderType: string;
          table?: { name: string } | null;
          items: Array<{
            itemName: string;
            variantName: string | null;
            addons: Array<{ name: string; pricePaise: number }>;
            qty: number;
            unitPricePaise: number;
            status: string;
          }>;
          payments: Array<{
            method: string;
            amountPaise: number;
            tenderedPaise: number | null;
            changePaise: number | null;
            reference: string | null;
            status: string;
          }>;
        };
      };

      const receiptInput: ReceiptInvoiceInput = {
        invoiceNumber: invoice.invoiceNumber,
        documentType: invoice.documentType,
        status: invoice.status,
        issuedAt: invoice.issuedAt,
        sellerSnapshot: invoice.sellerSnapshot,
        orderNumber: detail.order.orderNumber,
        orderType: detail.order.orderType,
        tableName: detail.order.table?.name ?? null,
        cashierName: 'Cashier Golden',
        items: detail.order.items
          .filter((i) => i.status === 'ACTIVE')
          .map((i) => {
            const addons = Array.isArray(i.addons) ? i.addons : [];
            const addonsUnit = addons.reduce((s, a) => s + a.pricePaise, 0);
            return {
              itemName: i.itemName,
              variantName: i.variantName,
              addons,
              qty: i.qty,
              unitPricePaise: i.unitPricePaise,
              lineTotalPaise: (i.unitPricePaise + addonsUnit) * i.qty,
            };
          }),
        totals: act,
        payments: detail.order.payments
          .filter((p) => p.status === 'COMPLETED')
          .map((p) => ({
            method: p.method,
            amountPaise: p.amountPaise,
            tenderedPaise: p.tenderedPaise,
            changePaise: p.changePaise,
            reference: p.reference,
          })),
      };

      const receiptDoc = buildReceiptDocument(receiptInput);
      const escPosBuffer = toEscPos(receiptDoc, { paperWidth: 80 });
      const htmlOutput = toHtml(receiptDoc, { paperWidth: 80 });

      const expectedEscPosTotal = formatCurrencyEscPos(act.grandTotalPaise);
      const expectedHtmlTotal = formatCurrencyHtml(act.grandTotalPaise);
      const escPosOk = escPosBuffer.toString('utf8').includes(expectedEscPosTotal);
      const htmlOk = htmlOutput.includes(expectedHtmlTotal);

      resultsTable.push({
        order_ref: orderRef,
        taxable: `${act.taxablePaise} / ${expTaxable}`,
        cgst: `${act.cgstPaise} / ${expCgst}`,
        sgst: `${act.sgstPaise} / ${expSgst}`,
        service_charge: `${act.serviceChargePaise} / ${expSc}`,
        round_off: `${act.roundOffPaise} / ${expRoundOff}`,
        grand_total: `${act.grandTotalPaise} / ${expGrandTotal}`,
        escpos: escPosOk ? 'OK' : `MISSING ${expectedEscPosTotal}`,
        html: htmlOk ? 'OK' : `MISSING ${expectedHtmlTotal}`,
        status: matchesTotals && escPosOk && htmlOk ? 'PASS' : 'FAIL',
      });

        if (!matchesTotals || !escPosOk || !htmlOk) {
          failures.push(
            `${orderRef}: expected=${JSON.stringify({
              taxable: expTaxable,
              cgst: expCgst,
              sgst: expSgst,
              serviceCharge: expSc,
              roundOff: expRoundOff,
              grandTotal: expGrandTotal,
            })}, actual=${JSON.stringify({
              taxable: act.taxablePaise,
              cgst: act.cgstPaise,
              sgst: act.sgstPaise,
              serviceCharge: act.serviceChargePaise,
              roundOff: act.roundOffPaise,
              grandTotal: act.grandTotalPaise,
            })}, escPosOk=${escPosOk}, htmlOk=${htmlOk}`,
          );
        }

      await request(app.getHttpServer())
        .post(`/outlets/${outletId}/archive`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
    }

    console.table(resultsTable);
    expect(failures).toEqual([]);
  }, 120_000);
});
