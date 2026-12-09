import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { TenantStatus } from '@prisma/client';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ConsoleOtpSender } from '../src/auth/console-otp-sender.js';
import { OTP_SENDER } from '../src/auth/otp-sender.interface.js';
import { SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { SmsOtpSender } from '../src/auth/sms-otp-sender.js';
import {
  renderDailyLowStockEmail,
  renderDayCloseSummaryEmail,
  renderPaymentFailedEmail,
  renderPaymentReceivedEmail,
  renderTrialEndingEmail,
  renderWelcomeEmail,
} from '../src/messaging/email-templates.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
import {
  SUPPORT_PROVIDER,
  type SupportProvider,
  type SupportTicketDispatchPayload,
} from '../src/support/support-provider.interface.js';

describe('Support & Messaging Integration Tests', () => {
  let app: INestApplication<App>;
  let ownerPrisma: PrismaMigrateService;
  let jwtService: JwtService;

  let tenantId: string;
  let outletId: string;
  let outletCode: string;
  let ownerToken: string;

  let shouldFailProvider = false;
  const dispatchedPayloads: SupportTicketDispatchPayload[] = [];

  function nextPhone(): string {
    return `+919${randomInt(100_000_000, 999_999_999)}`;
  }

  beforeAll(async () => {
    process.env.DISABLE_SUPPORT_WORKER = 'true';
    process.env.DISABLE_TRIAL_EXPIRY_JOB = 'true';
    process.env.DISABLE_SUBSCRIPTION_WORKER = 'true';

    const mockProvider: SupportProvider = {
      createTicket: async (payload) => {
        if (shouldFailProvider) {
          throw new Error('Helpdesk temporarily unavailable');
        }
        dispatchedPayloads.push(payload);
        return { externalId: `fd-${dispatchedPayloads.length}` };
      },
    };

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(SUPPORT_PROVIDER)
      .useValue(mockProvider)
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

    ownerPrisma = moduleRef.get(PrismaMigrateService);
    jwtService = moduleRef.get(JwtService);

    const plan = await ownerPrisma.plan.upsert({
      where: { code: 'sup_test_plan' },
      create: {
        code: 'sup_test_plan',
        name: 'Support Test Plan',
        maxOutlets: 5,
        maxUsersPerOutlet: 10,
        maxUsers: 50,
        modules: ['orders', 'kds', 'inventory', 'payroll', 'reports'],
        pricePerOutletPaise: 99_900,
        priceMonthlyPaise: 99_900,
      },
      update: {},
    });

    const tenant = await ownerPrisma.tenant.create({
      data: {
        name: 'Support Cafe',
        planId: plan.id,
        status: TenantStatus.ACTIVE,
      },
    });
    tenantId = tenant.id;

    const ownerRole = await ownerPrisma.role.create({
      data: { tenantId, name: 'Owner', isSystem: true },
    });
    for (const code of SYSTEM_ROLE_PERMISSIONS.Owner ?? []) {
      const perm = await ownerPrisma.permission.findUniqueOrThrow({ where: { code } });
      await ownerPrisma.rolePermission.create({
        data: { roleId: ownerRole.id, permissionId: perm.id },
      });
    }

    const ownerId = randomUUID();
    await ownerPrisma.appUser.create({
      data: {
        id: ownerId,
        tenantId,
        name: 'Support Owner',
        username: `sup_owner_${ownerId.slice(0, 8)}`,
        phone: nextPhone(),
        email: 'owner@supportcafe.in',
        roleId: ownerRole.id,
        status: 'ACTIVE',
      },
    });
    ownerToken = jwtService.sign({
      userId: ownerId,
      tenantId,
      role: 'Owner',
      permissions: SYSTEM_ROLE_PERMISSIONS.Owner ?? [],
    });

    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'MG Road', businessType: 'RESTAURANT' })
      .expect(201);
    outletId = (outletRes.body as { id: string }).id;
    outletCode = (outletRes.body as { code: string }).code;
  });

  afterAll(async () => {
    await ownerPrisma.tenant.delete({ where: { id: tenantId } }).catch(() => undefined);
    await app.close();
  });

  it('attaches ticket context automatically, allows read-only tenants, and handles provider failure without breaking request', async () => {
    shouldFailProvider = false;
    const res1 = await request(app.getHttpServer())
      .post('/support/tickets')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        subject: 'Printer offline',
        message: 'Thermal printer not responding',
        category: 'PRINTING',
        app: 'pos',
        appVersion: '2.1.0',
        currentPage: '/pos/billing',
      })
      .expect(201);

    const t1 = res1.body as {
      id: string;
      helpdeskTicketId: string;
      outletId: string;
      app: string;
    };
    expect(t1.helpdeskTicketId).toBe('fd-1');
    expect(t1.outletId).toBe(outletId);
    expect(t1.app).toBe('pos');
    expect(dispatchedPayloads[0].outletCode).toBe(outletCode);
    expect(dispatchedPayloads[0].role).toBe('Owner');

    // Suspended (read-only) tenant can still raise support tickets even when provider fails
    await ownerPrisma.tenant.update({
      where: { id: tenantId },
      data: { status: TenantStatus.SUSPENDED },
    });
    shouldFailProvider = true;

    const res2 = await request(app.getHttpServer())
      .post('/support/tickets')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        subject: 'Need to renew',
        message: 'Account suspended',
        category: 'BILLING',
      })
      .expect(201);
    const t2 = res2.body as { helpdeskTicketId: string | null; providerError: string | null };
    expect(t2.helpdeskTicketId).toBeNull();
    expect(t2.providerError).toContain('Helpdesk temporarily unavailable');
  });

  it('selects OTP sender based on OTP_PROVIDER env', async () => {
    const prev = process.env.OTP_PROVIDER;
    try {
      process.env.OTP_PROVIDER = 'msg91';
      const modSms = await Test.createTestingModule({ imports: [AppModule] }).compile();
      expect(modSms.get(OTP_SENDER)).toBeInstanceOf(SmsOtpSender);
      await modSms.close();

      process.env.OTP_PROVIDER = 'console';
      const modConsole = await Test.createTestingModule({ imports: [AppModule] }).compile();
      expect(modConsole.get(OTP_SENDER)).toBeInstanceOf(ConsoleOtpSender);
      await modConsole.close();
    } finally {
      process.env.OTP_PROVIDER = prev;
    }
  });

  it('renders all transactional email templates with expected data (snapshot)', () => {
    const rendered = {
      welcome: renderWelcomeEmail({
        businessName: 'Spice Garden',
        ownerName: 'Asha',
        trialDays: 14,
      }),
      trialEnding: renderTrialEndingEmail({
        businessName: 'Spice Garden',
        daysLeft: 3,
        upgradeUrl: 'https://app.poojapos.in/app/settings/subscription',
      }),
      paymentFailed: renderPaymentFailedEmail({
        businessName: 'Spice Garden',
        graceDaysLeft: 7,
        updatePaymentUrl: 'https://app.poojapos.in/app/settings/subscription',
      }),
      paymentReceived: renderPaymentReceivedEmail({
        businessName: 'Spice Garden',
        invoiceNumber: 'PLT2627-00001',
        planName: 'Growth',
        totalRupees: 'Rs.2358.82',
        period: '2026-12-08 to 2027-01-07',
      }),
      lowStock: renderDailyLowStockEmail({
        outletName: 'MG Road',
        date: '2026-12-08',
        items: [{ name: 'Paneer', balance: '0.500 kg', parLevel: '2.000 kg' }],
      }),
      dayClose: renderDayCloseSummaryEmail({
        outletName: 'MG Road',
        businessDate: '2026-12-08',
        billsCount: 42,
        grandTotalRupees: 'Rs.28450.00',
        cashDifferenceRupees: 'Rs.0.00',
      }),
    };

    expect(rendered).toMatchInlineSnapshot(`
      {
        "dayClose": {
          "html": "<h2>Day Close — MG Road (2026-12-08)</h2><p>Bills: <strong>42</strong></p><p>Total Sales: <strong>Rs.28450.00</strong></p><p>Cash Difference: <strong>Rs.0.00</strong></p>",
          "subject": "Day Close Summary — MG Road (2026-12-08)",
          "text": "Day closed for MG Road (2026-12-08).
      Bills: 42
      Total Sales: Rs.28450.00
      Cash Difference: Rs.0.00",
        },
        "lowStock": {
          "html": "<h2>Low-Stock Summary — MG Road (2026-12-08)</h2><ul><li><strong>Paneer</strong>: 0.500 kg (par 2.000 kg)</li></ul>",
          "subject": "Daily Low-Stock Summary — MG Road (2026-12-08)",
          "text": "Low-stock items for MG Road on 2026-12-08:
      - Paneer: 0.500 kg (par 2.000 kg)",
        },
        "paymentFailed": {
          "html": "<p>Your subscription payment for <strong>Spice Garden</strong> failed.</p><p>You have <strong>7 day(s)</strong> of grace left. <a href="https://app.poojapos.in/app/settings/subscription">Update payment</a></p>",
          "subject": "Action required: Payment failed for Spice Garden",
          "text": "Your subscription payment for Spice Garden failed. You have 7 day(s) of grace left before read-only mode. Update payment at https://app.poojapos.in/app/settings/subscription.",
        },
        "paymentReceived": {
          "html": "<p>Thank you! We received <strong>Rs.2358.82</strong> for <strong>Spice Garden</strong> (Growth, 2026-12-08 to 2027-01-07).</p><p>Invoice <strong>PLT2627-00001</strong> is attached as PDF.</p>",
          "subject": "Payment received — Invoice PLT2627-00001",
          "text": "Thank you! We received Rs.2358.82 for Spice Garden (Growth, period 2026-12-08 to 2027-01-07). Invoice PLT2627-00001 is attached.",
        },
        "trialEnding": {
          "html": "<p>Your free trial for <strong>Spice Garden</strong> ends in <strong>3 day(s)</strong>.</p><p><a href="https://app.poojapos.in/app/settings/subscription">Upgrade now</a></p>",
          "subject": "Your Pooja POS trial ends in 3 day(s)",
          "text": "Your free trial for Spice Garden ends in 3 day(s). Upgrade at https://app.poojapos.in/app/settings/subscription to avoid interruption.",
        },
        "welcome": {
          "html": "<h1>Welcome to Pooja POS</h1><p>Hi Asha,</p><p>Your <strong>14-day free trial</strong> for <strong>Spice Garden</strong> is now active.</p>",
          "subject": "Welcome to Pooja POS, Spice Garden!",
          "text": "Hi Asha,

      Welcome to Pooja POS! Your 14-day free trial for Spice Garden is now active.

      Sign in to your dashboard to complete setup and start billing.",
        },
      }
    `);
  });
});
