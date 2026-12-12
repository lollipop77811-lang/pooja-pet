import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { createHash, randomInt, randomUUID } from 'crypto';
import { createServer, type AddressInfo } from 'node:net';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrintAgent } from '../../../packages/print-core/src/agent.js';
import { pairWithCode } from '../../../packages/print-core/src/config.js';
import { AppModule } from '../src/app.module.js';
import type { AuthTokensResponse } from '../src/auth/auth.service.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import { GLOBAL_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { PrintingService } from '../src/printing/printing.service.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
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

async function waitFor(predicate: () => Promise<boolean> | boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) {
      return;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

describe('Printer Setup & Print Agent Integration Tests', () => {
  let app: INestApplication<App>;
  let apiBaseUrl: string;
  let ownerPrisma: PrismaMigrateService;
  let redis: RedisService;
  let jwtService: JwtService;
  let printingService: PrintingService;
  const otpSender = new CapturingOtpSender();

  const createdTenantIds: string[] = [];
  const usedPhones: string[] = [];

  function nextPhone(): string {
    const phone = `+919${randomInt(100_000_000, 999_999_999)}`;
    usedPhones.push(phone);
    return phone;
  }

  async function signupOwner(
    businessName: string,
    ownerName: string,
  ): Promise<AuthTokensResponse> {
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

  async function createStaffToken(params: {
    tenantId: string;
    roleName: string;
    outletId: string;
  }): Promise<{ userId: string; accessToken: string }> {
    const role = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: params.tenantId, name: params.roleName },
    });
    const permCodes = SYSTEM_ROLE_PERMISSIONS[params.roleName] ?? [];
    const userId = randomUUID();
    await ownerPrisma.appUser.create({
      data: {
        id: userId,
        tenantId: params.tenantId,
        name: `${params.roleName} User`,
        username: `${params.roleName.toLowerCase()}_${userId.slice(0, 8)}`,
        phone: nextPhone(),
        roleId: role.id,
        status: 'ACTIVE',
      },
    });
    await ownerPrisma.userOutlet.create({
      data: {
        tenantId: params.tenantId,
        userId,
        outletId: params.outletId,
      },
    });

    const accessToken = jwtService.sign({
      userId,
      tenantId: params.tenantId,
      role: params.roleName,
      permissions: permCodes,
    });
    return { userId, accessToken };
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
    await app.listen(0, '127.0.0.1');
    const addr = app.getHttpServer().address() as AddressInfo;
    apiBaseUrl = `http://127.0.0.1:${addr.port}`;

    ownerPrisma = moduleRef.get(PrismaMigrateService);
    redis = moduleRef.get(RedisService);
    jwtService = moduleRef.get(JwtService);
    printingService = moduleRef.get(PrintingService);

    await ownerPrisma.plan.upsert({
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

    for (const perm of GLOBAL_PERMISSIONS) {
      await ownerPrisma.permission.upsert({
        where: { code: perm.code },
        update: { description: perm.description },
        create: perm,
      });
    }
  });

  beforeEach(async () => {
    const keys = await redis.keys('ratelimit:*');
    if (keys.length > 0) {
      await redis.del(...keys);
    }
  });

  afterAll(async () => {
    for (const phone of usedPhones) {
      await redis.del(`auth:signup:${phone}`);
    }
    for (const tenantId of createdTenantIds) {
      await ownerPrisma.printJob.deleteMany({ where: { tenantId } });
      await ownerPrisma.printDevice.deleteMany({ where: { tenantId } });
      await ownerPrisma.printer.deleteMany({ where: { tenantId } });
      await ownerPrisma.creditNote.deleteMany({ where: { tenantId } });
      await ownerPrisma.invoice.deleteMany({ where: { tenantId } });
      await ownerPrisma.invoiceSequence.deleteMany({ where: { tenantId } });
      await ownerPrisma.orderSequence.deleteMany({ where: { tenantId } });
      await ownerPrisma.payment.deleteMany({ where: { tenantId } });
      await ownerPrisma.orderItem.deleteMany({ where: { tenantId } });
      await ownerPrisma.approval.deleteMany({ where: { tenantId } });
      await ownerPrisma.posOrder.deleteMany({ where: { tenantId } });
      await ownerPrisma.diningTable.deleteMany({ where: { tenantId } });
      await ownerPrisma.diningArea.deleteMany({ where: { tenantId } });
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
      await ownerPrisma.userOutlet.deleteMany({ where: { tenantId } });
      await ownerPrisma.refreshToken.deleteMany({ where: { tenantId } });
      await ownerPrisma.auditLog.deleteMany({ where: { tenantId } });
      await ownerPrisma.appUser.deleteMany({ where: { tenantId } });
      await ownerPrisma.role.deleteMany({ where: { tenantId } });
      await ownerPrisma.outlet.deleteMany({ where: { tenantId } });
      await ownerPrisma.tenant.deleteMany({ where: { id: tenantId } });
    }
    await app.close();
  });

  it('pairs agent, delivers exact ESC/POS bytes to fake TCP printer, handles browser/reprint/retry/failure, revokes token, and enforces isolation', async () => {
    const ownerA = await signupOwner('Print Kitchen', 'Owner P');
    const tenantA = ownerA.user.tenantId;

    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${ownerA.accessToken}`)
      .send({ name: 'Main Counter', businessType: 'RESTAURANT' })
      .expect(201);
    const outletId = (outletRes.body as { id: string }).id;

    const waiter = await createStaffToken({ tenantId: tenantA, roleName: 'Waiter', outletId });
    const cashier = await createStaffToken({ tenantId: tenantA, roleName: 'Cashier', outletId });

    // Start a fake TCP printer server that records raw bytes
    const receivedChunks: Buffer[] = [];
    const tcpServer = createServer((socket) => {
      socket.on('data', (chunk) => {
        receivedChunks.push(Buffer.from(chunk));
      });
    });
    await new Promise<void>((resolve) => tcpServer.listen(0, '127.0.0.1', resolve));
    const tcpPort = (tcpServer.address() as AddressInfo).port;

    try {
      // Waiter cannot create printer (settings.manage)
      await request(app.getHttpServer())
        .post(`/outlets/${outletId}/printers`)
        .set('Authorization', `Bearer ${waiter.accessToken}`)
        .send({ name: 'Counter LAN', host: '127.0.0.1', port: tcpPort })
        .expect(403);

      // Owner creates LAN receipt printer and BROWSER printer
      const lanPrinterRes = await request(app.getHttpServer())
        .post(`/outlets/${outletId}/printers`)
        .set('Authorization', `Bearer ${ownerA.accessToken}`)
        .send({
          name: 'Counter LAN',
          role: 'RECEIPT',
          connection: 'LAN',
          host: '127.0.0.1',
          port: tcpPort,
          paperWidth: 80,
          isDefault: true,
        })
        .expect(201);
      const lanPrinterId = (lanPrinterRes.body as { id: string }).id;

      const browserPrinterRes = await request(app.getHttpServer())
        .post(`/outlets/${outletId}/printers`)
        .set('Authorization', `Bearer ${ownerA.accessToken}`)
        .send({
          name: 'Browser PDF',
          role: 'RECEIPT',
          connection: 'BROWSER',
          paperWidth: 80,
        })
        .expect(201);
      const browserPrinterId = (browserPrinterRes.body as { id: string }).id;

      // Generate pairing code and pair PrintAgent
      const pairCodeRes = await request(app.getHttpServer())
        .post('/print-devices/pair-code')
        .set('Authorization', `Bearer ${ownerA.accessToken}`)
        .send({ outletId })
        .expect(201);
      const code = (pairCodeRes.body as { code: string }).code;
      expect(code).toMatch(/^\d{6}$/);

      const agentConfig = await pairWithCode({
        apiUrl: apiBaseUrl,
        code,
        name: 'Front Desk PC',
      });
      expect(agentConfig.outletId).toBe(outletId);

      // Reusing same pairing code fails
      await expect(
        pairWithCode({ apiUrl: apiBaseUrl, code, name: 'Duplicate' }),
      ).rejects.toThrow();

      // Token stored hashed (never plaintext)
      const dbDevice = await ownerPrisma.printDevice.findUniqueOrThrow({
        where: { id: agentConfig.deviceId },
      });
      expect(dbDevice.tokenHash).toBe(
        createHash('sha256').update(agentConfig.token).digest('hex'),
      );

      // Start PrintAgent
      const logs: string[] = [];
      const agent = new PrintAgent(agentConfig, {
        info: (m) => logs.push(m),
        error: (m) => logs.push(m),
      });
      agent.start();

      // Wait until WebSocket connects
      await waitFor(() => logs.some((l) => l.includes('Connected to print server')));

      // Seed menu item, create order, and bill it
      const taxRule = await ownerPrisma.taxRule.findFirstOrThrow({ where: { tenantId: tenantA } });
      const cat = await ownerPrisma.menuCategory.create({
        data: { tenantId: tenantA, name: 'Mains', sortOrder: 1 },
      });
      const item = await ownerPrisma.menuItem.create({
        data: {
          tenantId: tenantA,
          categoryId: cat.id,
          name: 'Veg Biryani',
          foodType: 'VEG',
          taxRuleId: taxRule.id,
          sortOrder: 1,
        },
      });
      const variant = await ownerPrisma.variant.create({
        data: { tenantId: tenantA, itemId: item.id, name: 'Full', pricePaise: 25000, sortOrder: 1 },
      });

      const orderRes = await request(app.getHttpServer())
        .post('/orders')
        .set('Authorization', `Bearer ${waiter.accessToken}`)
        .send({
          clientId: randomUUID(),
          outletId,
          orderType: 'TAKEAWAY',
          channelCode: 'DINE_IN',
          items: [{ clientId: randomUUID(), variantId: variant.id, qty: 1 }],
        })
        .expect(201);
      const orderId = (orderRes.body as { id: string }).id;

      const billRes = await request(app.getHttpServer())
        .post(`/orders/${orderId}/bill`)
        .set('Authorization', `Bearer ${waiter.accessToken}`)
        .send({ version: 1 })
        .expect(200);
      const invoiceId = (billRes.body as { id: string }).id;

      // Print to LAN printer -> fake TCP server receives exact ESC/POS buffer
      const printLanRes = await request(app.getHttpServer())
        .post(`/invoices/${invoiceId}/print`)
        .set('Authorization', `Bearer ${waiter.accessToken}`)
        .send({ printerId: lanPrinterId })
        .expect(200);
      const jobId = (printLanRes.body as { jobId: string }).jobId;

      await waitFor(async () => {
        const job = await ownerPrisma.printJob.findUnique({ where: { id: jobId } });
        return job?.status === 'PRINTED';
      });

      const jobRow = await ownerPrisma.printJob.findUniqueOrThrow({ where: { id: jobId } });
      const expectedBytes = Buffer.from(jobRow.payload, 'base64');
      const actualBytes = Buffer.concat(receivedChunks);
      expect(actualBytes).toEqual(expectedBytes);
      expect(actualBytes.toString('ascii')).toContain('Veg Biryani');

      // Waiter cannot reprint (403); Cashier can reprint -> audit-logged & DUPLICATE
      await request(app.getHttpServer())
        .post(`/invoices/${invoiceId}/print`)
        .set('Authorization', `Bearer ${waiter.accessToken}`)
        .send({ printerId: browserPrinterId, reprint: true })
        .expect(403);

      const reprintHtmlRes = await request(app.getHttpServer())
        .post(`/invoices/${invoiceId}/print`)
        .set('Authorization', `Bearer ${cashier.accessToken}`)
        .send({ printerId: browserPrinterId, reprint: true })
        .expect(200);
      expect((reprintHtmlRes.body as { mode: string; html: string }).mode).toBe('BROWSER');
      expect((reprintHtmlRes.body as { html: string }).html).toContain('DUPLICATE');

      // Test print page
      const testPrintRes = await request(app.getHttpServer())
        .post(`/printers/${lanPrinterId}/test`)
        .set('Authorization', `Bearer ${ownerA.accessToken}`)
        .expect(200);
      const testJobId = (testPrintRes.body as { id: string }).id;
      await waitFor(async () => {
        const j = await ownerPrisma.printJob.findUnique({ where: { id: testJobId } });
        return j?.status === 'PRINTED';
      });

      // Timeout retry & failure state:
      // Create a SENT job with attempts=1 and old sentAt -> retries to SENT (attempts=2)
      // Create a SENT job with attempts=3 and old sentAt -> marks FAILED
      const staleRetryJob = await ownerPrisma.printJob.create({
        data: {
          tenantId: tenantA,
          outletId,
          printerId: lanPrinterId,
          kind: 'TEST',
          payload: Buffer.from('retry').toString('base64'),
          status: 'SENT',
          attempts: 1,
          sentAt: new Date(Date.now() - 40_000),
          createdBy: ownerA.user.id,
        },
      });
      const staleFailJob = await ownerPrisma.printJob.create({
        data: {
          tenantId: tenantA,
          outletId,
          printerId: lanPrinterId,
          kind: 'TEST',
          payload: Buffer.from('fail').toString('base64'),
          status: 'SENT',
          attempts: 3,
          sentAt: new Date(Date.now() - 40_000),
          createdBy: ownerA.user.id,
        },
      });
      await printingService.processTimedOutJobs(30_000);

      const afterFail = await ownerPrisma.printJob.findUniqueOrThrow({
        where: { id: staleFailJob.id },
      });
      expect(afterFail.status).toBe('FAILED');
      await waitFor(async () => {
        const j = await ownerPrisma.printJob.findUnique({ where: { id: staleRetryJob.id } });
        return j?.attempts === 2 && j?.status === 'PRINTED';
      });

      // Revoking device token stops the agent
      await request(app.getHttpServer())
        .post(`/print-devices/${agentConfig.deviceId}/revoke`)
        .set('Authorization', `Bearer ${ownerA.accessToken}`)
        .expect(200);

      await waitFor(() => agent.isStopped());
      expect(agent.isStopped()).toBe(true);

      // Tenant B isolation
      const ownerB = await signupOwner('Other Print Co', 'Owner B');
      await request(app.getHttpServer())
        .get(`/outlets/${outletId}/printers`)
        .set('Authorization', `Bearer ${ownerB.accessToken}`)
        .expect(404);
      await request(app.getHttpServer())
        .post(`/invoices/${invoiceId}/print`)
        .set('Authorization', `Bearer ${ownerB.accessToken}`)
        .send({})
        .expect(404);
    } finally {
      await new Promise<void>((resolve) => tcpServer.close(() => resolve()));
    }
  });
});
