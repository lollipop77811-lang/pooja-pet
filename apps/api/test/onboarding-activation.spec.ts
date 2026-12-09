import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { SuperAdminRole } from '@prisma/client';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  getSuperAdminJwtSecret,
  SUPER_ADMIN_JWT_AUDIENCE,
} from '../src/admin/admin.types.js';
import { AppModule } from '../src/app.module.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import {
  EMAIL_SENDER,
  type EmailMessage,
  type EmailSender,
} from '../src/messaging/email-sender.interface.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';

describe('Onboarding Polish & Activation Events', () => {
  let app: INestApplication<App>;
  let ownerPrisma: PrismaMigrateService;
  let jwtService: JwtService;

  const sentEmails: EmailMessage[] = [];
  const capturedOtps = new Map<string, string>();
  const createdTenantIds: string[] = [];
  let adminId = '';
  let adminToken = '';

  function nextPhone(): string {
    return `+919${randomInt(100_000_000, 999_999_999)}`;
  }

  beforeAll(async () => {
    const fakeEmailSender: EmailSender = {
      sendEmail: async (message: EmailMessage) => {
        sentEmails.push(message);
      },
    };
    const fakeOtpSender: OtpSender = {
      sendOtp: async (phone: string, otp: string) => {
        capturedOtps.set(phone, otp);
      },
    };

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(EMAIL_SENDER)
      .useValue(fakeEmailSender)
      .overrideProvider(OTP_SENDER)
      .useValue(fakeOtpSender)
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();

    ownerPrisma = app.get(PrismaMigrateService);
    jwtService = app.get(JwtService);

    const admin = await ownerPrisma.superAdmin.create({
      data: {
        id: randomUUID(),
        email: `activation-admin-${Date.now()}@test.local`,
        passwordHash: 'unused',
        role: SuperAdminRole.ADMIN,
      },
    });
    adminId = admin.id;
    adminToken = jwtService.sign(
      {
        adminId: admin.id,
        email: admin.email,
        role: SuperAdminRole.ADMIN,
        tokenType: 'super_admin',
      },
      {
        secret: getSuperAdminJwtSecret(),
        audience: SUPER_ADMIN_JWT_AUDIENCE,
        expiresIn: '1h',
      },
    );
  }, 30000);

  afterAll(async () => {
    if (createdTenantIds.length > 0) {
      await ownerPrisma.tenant.deleteMany({
        where: { id: { in: createdTenantIds } },
      });
    }
    if (adminId) {
      await ownerPrisma.superAdmin.deleteMany({ where: { id: adminId } });
    }
    await app.close();
  });

  it('tracks SIGNUP + WIZARD_FINISHED, sends welcome email, applies sample menu, and exposes checklist + admin funnel', async () => {
    const phone = nextPhone();
    const ownerEmail = `owner-${Date.now()}@example.com`;
    const initialEmailCount = sentEmails.length;

    await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        businessName: 'Activation Cafe',
        ownerName: 'Meera Iyer',
        phone,
        email: ownerEmail,
      })
      .expect(200);

    const otp = capturedOtps.get(phone);
    expect(otp).toMatch(/^\d{6}$/);

    const verifyRes = await request(app.getHttpServer())
      .post('/auth/signup/verify')
      .send({ phone, otp })
      .expect(201);

    const accessToken = verifyRes.body.accessToken as string;
    const tenantId = verifyRes.body.user.tenantId as string;
    createdTenantIds.push(tenantId);

    // Welcome email sent
    expect(sentEmails.length).toBeGreaterThan(initialEmailCount);
    expect(sentEmails.some((m) => m.to === ownerEmail && m.subject.includes('Welcome'))).toBe(true);

    // Create outlet
    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'Indiranagar',
        businessType: 'RESTAURANT',
        address: '100 Feet Road, Bengaluru',
      })
      .expect(201);
    const outletId = outletRes.body.id as string;

    await request(app.getHttpServer())
      .patch('/onboarding')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        outletId,
        currentStep: 3,
        completedSteps: [1, 2],
      })
      .expect(200);

    // Apply sample menu
    const sampleRes = await request(app.getHttpServer())
      .post('/onboarding/sample-menu')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        businessType: 'RESTAURANT',
        items: [
          { category: 'Starters', name: 'Paneer Tikka', pricePaise: 24900 },
          { category: 'Beverages', name: 'Masala Chai', pricePaise: 4900 },
        ],
      })
      .expect(201);
    expect(sampleRes.body.createdItems).toBe(2);

    // Finish all 6 onboarding steps
    const finishRes = await request(app.getHttpServer())
      .patch('/onboarding')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        currentStep: 6,
        completedSteps: [1, 2, 3, 4, 5, 6],
      })
      .expect(200);
    expect(finishRes.body.isComplete).toBe(true);

    // Checklist reflects menu added and staff/printer/bill/manager pending
    const checklistRes = await request(app.getHttpServer())
      .get('/onboarding/checklist')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(checklistRes.body.addMenu).toBe(true);
    expect(checklistRes.body.takeFirstBill).toBe(false);
    expect(checklistRes.body.allDone).toBe(false);

    // Super Admin tenant detail shows SIGNUP and WIZARD_FINISHED
    const detailRes = await request(app.getHttpServer())
      .get(`/admin/tenants/${tenantId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const eventTypes = (
      detailRes.body.activationEvents as Array<{ eventType: string }>
    ).map((e) => e.eventType);
    expect(eventTypes).toContain('SIGNUP');
    expect(eventTypes).toContain('WIZARD_FINISHED');

    // Platform dashboard includes activationFunnel
    const dashRes = await request(app.getHttpServer())
      .get('/admin/dashboard')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(dashRes.body.activationFunnel.signup).toBeGreaterThanOrEqual(1);
    expect(dashRes.body.activationFunnel.wizardFinished).toBeGreaterThanOrEqual(1);
  });
});
