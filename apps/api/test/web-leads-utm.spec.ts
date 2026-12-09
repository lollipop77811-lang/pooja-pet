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

describe('Public Plans, Leads, and Signup UTM Tracking', () => {
  let app: INestApplication<App>;
  let ownerPrisma: PrismaMigrateService;
  let jwtService: JwtService;

  const sentEmails: EmailMessage[] = [];
  const capturedOtps = new Map<string, string>();
  const createdLeadIds: string[] = [];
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
        email: `lead-admin-${Date.now()}@test.local`,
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
    if (createdLeadIds.length > 0) {
      await ownerPrisma.lead.deleteMany({
        where: { id: { in: createdLeadIds } },
      });
    }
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

  it('returns public plans without authentication', async () => {
    const res = await request(app.getHttpServer()).get('/plans/public').expect(200);
    expect(res.body.trialDays).toBe(14);
    expect(Array.isArray(res.body.plans)).toBe(true);
    expect(res.body.plans.length).toBeGreaterThan(0);
    for (const plan of res.body.plans as Array<{ code: string; name: string }>) {
      expect(typeof plan.code).toBe('string');
      expect(typeof plan.name).toBe('string');
    }
  });

  it('stores leads, sends sales email, enforces honeypot, and applies rate limits', async () => {
    const phone = nextPhone();
    const initialEmailCount = sentEmails.length;

    // 1. Honeypot triggered -> 201 ok but no DB row and no email
    const botRes = await request(app.getHttpServer())
      .post('/leads')
      .send({
        name: 'Spam Bot',
        phone,
        businessName: 'Bot Kitchen',
        city: 'Mumbai',
        businessType: 'CLOUD_KITCHEN',
        outlets: 2,
        website: 'https://spam.example.com',
      })
      .expect(201);
    expect(botRes.body.id).toBeNull();
    expect(sentEmails.length).toBe(initialEmailCount);

    // 2. Legitimate submission -> persisted + sales email sent
    const res = await request(app.getHttpServer())
      .post('/leads')
      .set('x-forwarded-for', '198.51.100.10')
      .send({
        name: 'Priya Nair',
        phone,
        businessName: 'Coastal Bowl',
        city: 'Bengaluru',
        businessType: 'CLOUD_KITCHEN',
        outlets: 3,
        preferredTime: 'Tomorrow 4 PM',
        utmSource: 'google',
        utmMedium: 'cpc',
        utmCampaign: 'cloud-kitchen-launch',
      })
      .expect(201);

    expect(res.body.ok).toBe(true);
    expect(typeof res.body.id).toBe('string');
    createdLeadIds.push(res.body.id as string);

    const saved = await ownerPrisma.lead.findUniqueOrThrow({
      where: { id: res.body.id as string },
    });
    expect(saved.businessName).toBe('Coastal Bowl');
    expect(saved.utmSource).toBe('google');
    expect(saved.utmCampaign).toBe('cloud-kitchen-launch');

    expect(sentEmails.length).toBe(initialEmailCount + 1);
    expect(sentEmails[sentEmails.length - 1]?.subject).toContain('Coastal Bowl');

    // 3. Super Admin can list leads
    const adminRes = await request(app.getHttpServer())
      .get('/admin/leads')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const items = adminRes.body.items as Array<{ id: string }>;
    expect(items.some((item) => item.id === saved.id)).toBe(true);

    // 4. Rate limit kicks in after exceeding phone limit (default 3)
    const ip2 = '198.51.100.11';
    for (let i = 0; i < 2; i += 1) {
      const extra = await request(app.getHttpServer())
        .post('/leads')
        .set('x-forwarded-for', `${ip2}-${i}`)
        .send({
          name: 'Priya Nair',
          phone,
          businessName: 'Coastal Bowl',
          city: 'Bengaluru',
          businessType: 'CLOUD_KITCHEN',
          outlets: 3,
        })
        .expect(201);
      createdLeadIds.push(extra.body.id as string);
    }

    await request(app.getHttpServer())
      .post('/leads')
      .set('x-forwarded-for', '198.51.100.99')
      .send({
        name: 'Priya Nair',
        phone,
        businessName: 'Coastal Bowl',
        city: 'Bengaluru',
        businessType: 'CLOUD_KITCHEN',
        outlets: 3,
      })
      .expect(429);
  });

  it('persists UTM parameters onto the tenant during signup', async () => {
    const phone = nextPhone();

    await request(app.getHttpServer())
      .post('/auth/signup')
      .send({
        businessName: 'UTM Bistro',
        ownerName: 'Karan Shah',
        phone,
        utmSource: 'instagram',
        utmMedium: 'paid_social',
        utmCampaign: 'festive-offer',
        utmTerm: 'pos-india',
        utmContent: 'video-1',
      })
      .expect(200);

    const otp = capturedOtps.get(phone);
    expect(otp).toMatch(/^\d{6}$/);

    const verifyRes = await request(app.getHttpServer())
      .post('/auth/signup/verify')
      .send({ phone, otp })
      .expect(201);

    const tenantId = verifyRes.body.user?.tenantId as string;
    expect(typeof tenantId).toBe('string');
    createdTenantIds.push(tenantId);

    const tenant = await ownerPrisma.tenant.findUniqueOrThrow({
      where: { id: tenantId },
    });
    expect(tenant.utmSource).toBe('instagram');
    expect(tenant.utmMedium).toBe('paid_social');
    expect(tenant.utmCampaign).toBe('festive-offer');
    expect(tenant.utmTerm).toBe('pos-india');
    expect(tenant.utmContent).toBe('video-1');
  });
});
