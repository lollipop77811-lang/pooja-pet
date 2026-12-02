import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { randomInt, randomUUID } from 'crypto';
import ExcelJS from 'exceljs';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { AuthTokensResponse } from '../src/auth/auth.service.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import { GLOBAL_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import type {
  ConfirmImportResponse,
  PreviewImportResponse,
} from '../src/menu/menu-import-export.service.js';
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

async function buildXlsxBuffer(rows: string[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Menu Template');
  for (const r of rows) {
    ws.addRow(r);
  }
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

function buildCsvBuffer(rows: string[][]): Buffer {
  const csv = rows
    .map((row) =>
      row
        .map((c) => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c))
        .join(','),
    )
    .join('\n');
  return Buffer.from(csv, 'utf8');
}

describe('Menu Import & Export Integration Tests', () => {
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
    roleName: 'Cashier' | 'Kitchen',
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

  it('downloads xlsx and csv templates with 3 example rows and instructions sheet', async () => {
    const owner = await signupOwner('Template Kitchen', 'Owner Template');
    const token = owner.accessToken;

    const xlsxRes = await request(app.getHttpServer())
      .get('/menu/import/template?format=xlsx')
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxRes.body as ExcelJS.Buffer);
    expect(wb.getWorksheet('Menu Template')?.rowCount).toBe(4); // 1 header + 3 examples
    expect(wb.getWorksheet('Instructions')).toBeDefined();

    const csvRes = await request(app.getHttpServer())
      .get('/menu/import/template?format=csv')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const lines = csvRes.text.trim().split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain('Price - Dine-in');
  });

  it('imports a clean 100-row xlsx file in one transaction, bumps menu_version once, and blocks double-confirm', async () => {
    const owner = await signupOwner('Bulk 100 Kitchen', 'Owner Bulk');
    const token = owner.accessToken;
    const tenantId = owner.user.tenantId;

    const rows: string[][] = [
      ['Category', 'Item Name', 'Description', 'Food Type', 'GST %', 'Variant Name', 'Price (Rs)', 'Price - Dine-in', 'Add-on Groups'],
    ];
    for (let i = 1; i <= 100; i++) {
      rows.push([
        `Category ${Math.ceil(i / 20)}`,
        `Dish ${i}`,
        `Tasty dish ${i}`,
        i % 2 === 0 ? 'VEG' : 'NON_VEG',
        '5',
        '',
        `${100 + i}.50`,
        `${110 + i}.00`,
        '',
      ]);
    }
    const buffer = await buildXlsxBuffer(rows);

    const vBefore = (
      await ownerPrisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { menuVersion: true } })
    ).menuVersion;

    // Preview does NOT mutate menu data
    const previewRes = (
      await request(app.getHttpServer())
        .post('/menu/import/preview')
        .set('Authorization', `Bearer ${token}`)
        .attach('file', buffer, 'menu-100.xlsx')
        .expect(200)
    ).body as PreviewImportResponse;

    expect(previewRes.summary).toEqual({
      categoriesToCreate: 5,
      itemsToCreate: 100,
      itemsToUpdate: 0,
      variantsToCreate: 100,
      errors: 0,
      warnings: 0,
    });
    expect(previewRes.rows).toHaveLength(100);
    expect(await ownerPrisma.menuItem.count({ where: { tenantId } })).toBe(0);

    // Confirm applies all 100 items
    const confirmRes = (
      await request(app.getHttpServer())
        .post(`/menu/import/${previewRes.jobId}/confirm`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as ConfirmImportResponse;

    expect(confirmRes.status).toBe('CONFIRMED');
    expect(await ownerPrisma.menuItem.count({ where: { tenantId } })).toBe(100);
    expect(await ownerPrisma.variant.count({ where: { tenantId } })).toBe(100);

    const vAfter = (
      await ownerPrisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { menuVersion: true } })
    ).menuVersion;
    expect(vAfter).toBe(vBefore + 1);

    const audits = await appPrisma.withTenant(tenantId, (tx) =>
      tx.auditLog.findMany({ where: { tenantId, action: 'MENU_IMPORT_CONFIRMED' } }),
    );
    expect(audits).toHaveLength(1);

    // Second confirm rejected (409)
    await request(app.getHttpServer())
      .post(`/menu/import/${previewRes.jobId}/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .expect(409);
  });

  it('reports every kind of error and warning, refuses confirm unless ?skipErrors=true', async () => {
    const owner = await signupOwner('Error Matrix Kitchen', 'Owner Err');
    const token = owner.accessToken;
    const tenantId = owner.user.tenantId;

    const csvBuf = buildCsvBuffer([
      ['Category', 'Item Name', 'Description', 'Food Type', 'GST %', 'Variant Name', 'Price (Rs)', 'Price - UnknownChan', 'Add-on Groups'],
      // Row 2: unknown channel column + missing item name
      ['Starters', '', 'No name', 'VEG', '5', 'Regular', '100', '', ''],
      // Row 3: invalid food type
      ['Starters', 'Bad FoodType', '', 'ALIEN', '5', 'Regular', '100', '', ''],
      // Row 4: non-matching GST %
      ['Starters', 'Bad GST', '', 'VEG', '99', 'Regular', '100', '', ''],
      // Row 5: invalid price
      ['Starters', 'Bad Price', '', 'VEG', '5', 'Regular', '12.345', '', ''],
      // Row 6: valid row for duplicate check
      ['Starters', 'Dup Dish', '', 'VEG', '5', 'Regular', '150', '', ''],
      // Row 7: duplicate row
      ['starters', 'dup dish', '', 'VEG', '5', 'regular', '150', '', ''],
    ]);

    const previewWithBadCol = (
      await request(app.getHttpServer())
        .post('/menu/import/preview')
        .set('Authorization', `Bearer ${token}`)
        .attach('file', csvBuf, 'errors.csv')
        .expect(200)
    ).body as PreviewImportResponse;

    expect(previewWithBadCol.summary.errors).toBe(6);
    expect(previewWithBadCol.rows[0].messages.join(' ')).toContain('Unknown sales channel');
    expect(previewWithBadCol.rows[0].messages.join(' ')).toContain('Item Name is required');
    expect(previewWithBadCol.rows[1].messages.join(' ')).toContain('Invalid Food Type');
    expect(previewWithBadCol.rows[2].messages.join(' ')).toContain('No active tax rule matches GST 99');
    expect(previewWithBadCol.rows[3].messages.join(' ')).toContain('Invalid Price (Rs)');
    expect(previewWithBadCol.rows[5].messages.join(' ')).toContain('Duplicate row');

    // Now test without unknown channel column, with 1 ERROR row + 1 WARNING row (unknown add-on group)
    const mixedBuf = buildCsvBuffer([
      ['Category', 'Item Name', 'Description', 'Food Type', 'GST %', 'Variant Name', 'Price (Rs)', 'Add-on Groups'],
      ['Starters', 'Good With Warning', '', 'VEG', '5', 'Regular', '200.00', 'NonExistent Group'],
      ['Starters', 'Bad Price Row', '', 'VEG', '5', 'Regular', 'abc', ''],
    ]);

    const mixedPreview = (
      await request(app.getHttpServer())
        .post('/menu/import/preview')
        .set('Authorization', `Bearer ${token}`)
        .attach('file', mixedBuf, 'mixed.csv')
        .expect(200)
    ).body as PreviewImportResponse;

    expect(mixedPreview.summary.errors).toBe(1);
    expect(mixedPreview.summary.warnings).toBe(1);
    expect(mixedPreview.rows[0].status).toBe('WARNING');
    expect(mixedPreview.rows[1].status).toBe('ERROR');

    // Confirm without skipErrors refused (400)
    await request(app.getHttpServer())
      .post(`/menu/import/${mixedPreview.jobId}/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .expect(400);

    // Confirm with ?skipErrors=true applies the valid/warning row and skips error row
    const confirmSkipped = (
      await request(app.getHttpServer())
        .post(`/menu/import/${mixedPreview.jobId}/confirm?skipErrors=true`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ).body as ConfirmImportResponse;

    expect(confirmSkipped.skippedErrorRows).toHaveLength(1);
    expect(confirmSkipped.skippedErrorRows[0].rowNumber).toBe(3);
    expect(await ownerPrisma.menuItem.count({ where: { tenantId } })).toBe(1);
  });

  it('re-importing a fresh export changes nothing (no duplicate categories, items, or variants)', async () => {
    const owner = await signupOwner('Roundtrip Kitchen', 'Owner Roundtrip');
    const token = owner.accessToken;
    const tenantId = owner.user.tenantId;

    const initialCsv = buildCsvBuffer([
      ['Category', 'Item Name', 'Description', 'Food Type', 'GST %', 'Variant Name', 'Price (Rs)'],
      ['Mains', 'Dal Makhani', 'Creamy lentils', 'VEG', '5', 'Half', '180.00'],
      ['Mains', 'Dal Makhani', 'Creamy lentils', 'VEG', '5', 'Full', '320.00'],
    ]);

    const p1 = (
      await request(app.getHttpServer())
        .post('/menu/import/preview')
        .set('Authorization', `Bearer ${token}`)
        .attach('file', initialCsv, 'init.csv')
        .expect(200)
    ).body as PreviewImportResponse;
    await request(app.getHttpServer())
      .post(`/menu/import/${p1.jobId}/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    // Export fresh CSV
    const exportedCsv = await request(app.getHttpServer())
      .get('/menu/export?format=csv')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    // Re-import exported CSV
    const p2 = (
      await request(app.getHttpServer())
        .post('/menu/import/preview')
        .set('Authorization', `Bearer ${token}`)
        .attach('file', Buffer.from(exportedCsv.text, 'utf8'), 'reimport.csv')
        .expect(200)
    ).body as PreviewImportResponse;

    expect(p2.summary).toEqual({
      categoriesToCreate: 0,
      itemsToCreate: 0,
      itemsToUpdate: 1,
      variantsToCreate: 0,
      errors: 0,
      warnings: 0,
    });

    await request(app.getHttpServer())
      .post(`/menu/import/${p2.jobId}/confirm`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(await ownerPrisma.menuCategory.count({ where: { tenantId } })).toBe(1);
    expect(await ownerPrisma.menuItem.count({ where: { tenantId } })).toBe(1);
    expect(await ownerPrisma.variant.count({ where: { tenantId } })).toBe(2);
  });

  it('rejects a 2,001-row file, enforces tenant isolation & permissions, and sanitizes "=cmd" formula injection on export', async () => {
    const tenantA = await signupOwner('Iso Export A', 'Owner A');
    const tenantB = await signupOwner('Iso Export B', 'Owner B');
    const cashierToken = await createStaffToken(tenantA.user.tenantId, 'Cashier');

    // Cashier denied on all endpoints
    await request(app.getHttpServer())
      .get('/menu/import/template?format=csv')
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/menu/export?format=csv')
      .set('Authorization', `Bearer ${cashierToken}`)
      .expect(403);

    // 2,001-row file rejected
    const tooManyRows: string[][] = [
      ['Category', 'Item Name', 'Description', 'Food Type', 'GST %', 'Variant Name', 'Price (Rs)'],
    ];
    for (let i = 1; i <= 2001; i++) {
      tooManyRows.push(['Cat', `Item ${i}`, '', 'VEG', '5', 'Regular', '100']);
    }
    const bigBuf = buildCsvBuffer(tooManyRows);
    await request(app.getHttpServer())
      .post('/menu/import/preview')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .attach('file', bigBuf, 'too-many.csv')
      .expect(400);

    // Preview 1 valid row with "=cmd" in description
    const cmdBuf = buildCsvBuffer([
      ['Category', 'Item Name', 'Description', 'Food Type', 'GST %', 'Variant Name', 'Price (Rs)'],
      ['Starters', '=cmd|\'/C calc\'!A0', '+SUM(1,2)', 'VEG', '5', 'Regular', '100.00'],
    ]);
    const preview = (
      await request(app.getHttpServer())
        .post('/menu/import/preview')
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .attach('file', cmdBuf, 'cmd.csv')
        .expect(200)
    ).body as PreviewImportResponse;

    // Tenant B cannot confirm Tenant A's import job
    await request(app.getHttpServer())
      .post(`/menu/import/${preview.jobId}/confirm`)
      .set('Authorization', `Bearer ${tenantB.accessToken}`)
      .expect(404);

    // Tenant A confirms
    await request(app.getHttpServer())
      .post(`/menu/import/${preview.jobId}/confirm`)
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .expect(200);

    // Export CSV & XLSX neutralize = and + with leading apostrophe
    const csvExport = await request(app.getHttpServer())
      .get('/menu/export?format=csv')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .expect(200);
    expect(csvExport.text).toContain("'=cmd");
    expect(csvExport.text).toContain("'+SUM(1,2)");

    const xlsxExport = await request(app.getHttpServer())
      .get('/menu/export?format=xlsx')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxExport.body as ExcelJS.Buffer);
    const ws = wb.getWorksheet('Menu Export')!;
    expect(ws.getRow(2).getCell(2).text).toMatch(/^'=cmd/);
    expect(ws.getRow(2).getCell(3).text).toBe("'+SUM(1,2)");
  });
});
