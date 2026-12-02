import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import type { MenuCategory, TaxRule } from '@prisma/client';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { AuthTokensResponse } from '../src/auth/auth.service.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import { GLOBAL_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import type { MenuItemResponse } from '../src/menu/items.service.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
import { RedisService } from '../src/redis/redis.service.js';
import type { SignedUploadResponse } from '../src/uploads/uploads.service.js';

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

describe('Uploads & Menu Image Integration Tests', () => {
  let app: INestApplication<App>;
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
    roleName: 'Manager' | 'Cashier' | 'Kitchen',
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

  it('rejects unsupported content types and oversized or invalid file sizes', async () => {
    const owner = await signupOwner('Upload Validation Kitchen', 'Owner Upload');
    const token = owner.accessToken;

    await request(app.getHttpServer())
      .post('/uploads/menu-image/sign')
      .set('Authorization', `Bearer ${token}`)
      .send({ contentType: 'image/gif', sizeBytes: 1024 })
      .expect(400);

    await request(app.getHttpServer())
      .post('/uploads/menu-image/sign')
      .set('Authorization', `Bearer ${token}`)
      .send({ contentType: 'application/pdf', sizeBytes: 1024 })
      .expect(400);

    await request(app.getHttpServer())
      .post('/uploads/menu-image/sign')
      .set('Authorization', `Bearer ${token}`)
      .send({ contentType: 'image/jpeg', sizeBytes: 0 })
      .expect(400);

    await request(app.getHttpServer())
      .post('/uploads/menu-image/sign')
      .set('Authorization', `Bearer ${token}`)
      .send({ contentType: 'image/png', sizeBytes: 2 * 1024 * 1024 + 1 })
      .expect(400);

    await request(app.getHttpServer())
      .post('/uploads/menu-image/sign')
      .set('Authorization', `Bearer ${token}`)
      .send({ contentType: 'image/webp', sizeBytes: 1024.5 })
      .expect(400);
  });

  it('returns pre-signed PUT URLs with tenant prefix, enforces menu.edit permission, and validates imageKey on PATCH /items/:id', async () => {
    const tenantA = await signupOwner('Image Kitchen A', 'Owner A');
    const tenantB = await signupOwner('Image Kitchen B', 'Owner B');
    const tenantIdA = tenantA.user.tenantId;
    const tenantIdB = tenantB.user.tenantId;

    const cashierToken = await createStaffToken(tenantIdA, 'Cashier');
    const managerToken = await createStaffToken(tenantIdA, 'Manager');

    // Cashier denied (403)
    await request(app.getHttpServer())
      .post('/uploads/menu-image/sign')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ contentType: 'image/jpeg', sizeBytes: 50000 })
      .expect(403);

    // Manager allowed (200) for webp
    const signRes = (
      await request(app.getHttpServer())
        .post('/uploads/menu-image/sign')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ contentType: 'image/webp', sizeBytes: 2 * 1024 * 1024 })
        .expect(200)
    ).body as SignedUploadResponse;

    expect(signRes.key).toMatch(
      new RegExp(`^${tenantIdA}/menu/[0-9a-f-]{36}\\.webp$`),
    );
    expect(signRes.uploadUrl).toContain('X-Amz-Expires=300');
    expect(signRes.uploadUrl).toContain(signRes.key);

    // Create item for Tenant A
    const cat = (
      await request(app.getHttpServer())
        .post('/categories')
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({ name: 'Starters' })
        .expect(201)
    ).body as MenuCategory;
    const taxes = (
      await request(app.getHttpServer())
        .get('/tax-rules')
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .expect(200)
    ).body as TaxRule[];
    const gst5 = taxes.find((t) => t.rateBp === 500)!;

    const item = (
      await request(app.getHttpServer())
        .post('/items')
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({
          categoryId: cat.id,
          name: 'Paneer Pakora',
          foodType: 'VEG',
          taxRuleId: gst5.id,
          variants: [{ name: 'Plate', pricePaise: 15000 }],
        })
        .expect(201)
    ).body as MenuItemResponse;
    expect(item.imageUrl).toBeNull();

    // Reject key without tenantId prefix
    await request(app.getHttpServer())
      .patch(`/items/${item.id}`)
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({ imageKey: 'menu/unauthorized.webp' })
      .expect(400);

    // Reject another tenant's key
    await request(app.getHttpServer())
      .patch(`/items/${item.id}`)
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({ imageKey: `${tenantIdB}/menu/${randomUUID()}.webp` })
      .expect(400);

    // Accept caller tenant's key and return imageUrl built from S3_PUBLIC_BASE_URL
    const updated = (
      await request(app.getHttpServer())
        .patch(`/items/${item.id}`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({ imageKey: signRes.key })
        .expect(200)
    ).body as MenuItemResponse;

    const expectedBase = (process.env.S3_PUBLIC_BASE_URL?.trim() || 'http://localhost:9000/menu-images')
      .replace(/\/+$/, '');
    expect(updated.imageKey).toBe(signRes.key);
    expect(updated.imageUrl).toBe(`${expectedBase}/${signRes.key}`);
  });
});
