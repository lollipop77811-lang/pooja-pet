import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import * as argon2 from 'argon2';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { AuthTokensResponse } from '../src/auth/auth.service.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import { GLOBAL_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PrintingService } from '../src/printing/printing.service.js';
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

describe('KOT Station Printing Integration Tests', () => {
  let app: INestApplication<App>;
  let appPrisma: PrismaService;
  let ownerPrisma: PrismaMigrateService;
  let printingService: PrintingService;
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

  async function createStaff(params: {
    tenantId: string;
    roleName: string;
    outletId: string;
    pin: string;
  }) {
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
        name: `${params.roleName} Print`,
        username,
        phone: nextPhone(),
        pinHash,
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
      permissions: permCodes,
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
    printingService = app.get(PrintingService);
    redis = app.get(RedisService);
    jwtService = app.get(JwtService);

    for (const perm of GLOBAL_PERMISSIONS) {
      await ownerPrisma.permission.upsert({
        where: { code: perm.code },
        update: { description: perm.description },
        create: { code: perm.code, description: perm.description },
      });
    }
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

  it('queues KOT print jobs for two station printers, handles reprint, and marks KOT FAILED on print timeout without blocking order', async () => {
    const owner = await signupOwner('KOT Print Kitchen', 'Print Owner');
    const tenantId = owner.user.tenantId;

    const outlet = (
      await request(app.getHttpServer())
        .post('/outlets')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ name: 'Print Outlet', businessType: 'RESTAURANT' })
        .expect(201)
    ).body as { id: string };

    const cashier = await createStaff({
      tenantId,
      roleName: 'Cashier',
      outletId: outlet.id,
      pin: '1122',
    });

    // Create 2 KOT printers
    const printerKitchen = (
      await request(app.getHttpServer())
        .post(`/outlets/${outlet.id}/printers`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          name: 'Kitchen KOT Printer',
          role: 'KOT',
          connection: 'LAN',
          host: '127.0.0.1',
          port: 9101,
          paperWidth: 80,
        })
        .expect(201)
    ).body as { id: string };

    const printerBar = (
      await request(app.getHttpServer())
        .post(`/outlets/${outlet.id}/printers`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({
          name: 'Bar KOT Printer',
          role: 'KOT',
          connection: 'LAN',
          host: '127.0.0.1',
          port: 9102,
          paperWidth: 58,
        })
        .expect(201)
    ).body as { id: string };

    // Link printerKitchen to default Kitchen station, and create Bar station linked to printerBar
    const stations = (
      await request(app.getHttpServer())
        .get(`/outlets/${outlet.id}/stations`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .expect(200)
    ).body as Array<{ id: string; name: string }>;
    const defaultStation = stations[0];

    await request(app.getHttpServer())
      .patch(`/outlets/${outlet.id}/stations/${defaultStation.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ printerIds: [printerKitchen.id] })
      .expect(200);

    const barStation = (
      await request(app.getHttpServer())
        .post(`/outlets/${outlet.id}/stations`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ name: 'Bar', printerIds: [printerBar.id] })
        .expect(201)
    ).body as { id: string };

    // Create menu items & routing
    const taxRule = await ownerPrisma.taxRule.create({
      data: { tenantId, name: 'GST 5%', rateBp: 500 },
    });
    const catFood = await ownerPrisma.menuCategory.create({
      data: { tenantId, name: 'Food', sortOrder: 1 },
    });
    const catDrinks = await ownerPrisma.menuCategory.create({
      data: { tenantId, name: 'Drinks', sortOrder: 2 },
    });
    const ch = await ownerPrisma.salesChannel.create({
      data: { tenantId, code: 'COUNTER', name: 'Counter' },
    });

    const foodItem = await ownerPrisma.menuItem.create({
      data: {
        tenantId,
        categoryId: catFood.id,
        taxRuleId: taxRule.id,
        name: 'Jeera Rice',
        foodType: 'VEG',
        variants: { create: [{ name: 'Full', pricePaise: 15000 }] },
      },
      include: { variants: true },
    });
    const drinkItem = await ownerPrisma.menuItem.create({
      data: {
        tenantId,
        categoryId: catDrinks.id,
        taxRuleId: taxRule.id,
        name: 'Masala Soda',
        foodType: 'VEG',
        variants: { create: [{ name: 'Glass', pricePaise: 7000 }] },
      },
      include: { variants: true },
    });

    await request(app.getHttpServer())
      .put(`/outlets/${outlet.id}/station-routes`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ routes: [{ categoryId: catDrinks.id, stationId: barStation.id }] })
      .expect(200);

    // Create takeaway order and send KOT
    const order = (
      await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${cashier.accessToken}`)
        .send({
          clientId: randomUUID(),
          outletId: outlet.id,
          orderType: 'TAKEAWAY',
          channelCode: ch.code,
          items: [
            { clientId: randomUUID(), variantId: foodItem.variants[0].id, qty: 1 },
            { clientId: randomUUID(), variantId: drinkItem.variants[0].id, qty: 2 },
          ],
        })
        .expect(201)
    ).body as { id: string; version: number };

    const sendRes = (
      await request(app.getHttpServer())
        .post(`/orders/${order.id}/send-kot`)
        .set('Authorization', `Bearer ${cashier.accessToken}`)
        .send({ version: order.version, clientId: randomUUID() })
        .expect(200)
    ).body as { kots: Array<{ id: string; stationId: string; printStatus: string }> };

    expect(sendRes.kots).toHaveLength(2);

    const jobs = await ownerPrisma.printJob.findMany({
      where: { tenantId, outletId: outlet.id, kind: 'KOT' },
      orderBy: { createdAt: 'asc' },
    });
    expect(jobs).toHaveLength(2);
    expect(new Set(jobs.map((j) => j.printerId))).toEqual(
      new Set([printerKitchen.id, printerBar.id]),
    );

    const kitchenKot = sendRes.kots.find((k) => k.stationId === defaultStation.id)!;
    const dbKitchenKot = await ownerPrisma.kot.findUniqueOrThrow({
      where: { id: kitchenKot.id },
    });
    expect(dbKitchenKot.printStatus).toBe('QUEUED');

    // Reprint KOT -> increments reprintCount, creates new PrintJob, and writes audit log
    const reprintRes = (
      await request(app.getHttpServer())
        .post(`/kots/${kitchenKot.id}/reprint`)
        .set('Authorization', `Bearer ${cashier.accessToken}`)
        .expect(200)
    ).body as { kotId: string; reprintCount: number; printStatus: string };
    expect(reprintRes.reprintCount).toBe(1);
    expect(reprintRes.printStatus).toBe('QUEUED');

    const reprintAudit = await ownerPrisma.auditLog.findFirst({
      where: { tenantId, action: 'KOT_REPRINTED', entityId: kitchenKot.id },
    });
    expect(reprintAudit).not.toBeNull();

    // Simulate job failure after max attempts -> KOT printStatus becomes FAILED, order remains intact
    const kitchenJob = jobs.find((j) => j.printerId === printerKitchen.id)!;
    await ownerPrisma.printJob.update({
      where: { id: kitchenJob.id },
      data: {
        status: 'SENT',
        attempts: 3,
        sentAt: new Date(Date.now() - 60_000),
      },
    });
    await printingService.processTimedOutJobs(30_000);

    const failedKot = await ownerPrisma.kot.findUniqueOrThrow({
      where: { id: kitchenKot.id },
    });
    expect(failedKot.printStatus).toBe('FAILED');

    const intactOrder = await ownerPrisma.posOrder.findUniqueOrThrow({
      where: { id: order.id },
    });
    expect(intactOrder.status).toBe('OPEN');
  });
});
