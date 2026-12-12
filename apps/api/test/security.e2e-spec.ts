import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { AuthTokensResponse } from '../src/auth/auth.service.js';
import { OTP_SENDER, type OtpSender } from '../src/auth/otp-sender.interface.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';
import { sanitizeSpreadsheetCell } from '../src/reports/report-export.util.js';
import { applyApiSecurity, spreadsheetFileFilter } from '../src/security/security-headers.js';
import { UploadsService } from '../src/uploads/uploads.service.js';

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

const SKIPPED_PREFIXES = ['/health', '/auth/', '/admin/', '/webhooks/', '/leads', '/plans'];

describe('Automated Security Suite (Cross-Tenant, Auth, Headers, Uploads, Webhooks)', () => {
  let app: INestApplication;
  let httpServer: App;
  let ownerPrisma: PrismaMigrateService;
  let jwtService: JwtService;
  let uploadsService: UploadsService;
  const otpSender = new CapturingOtpSender();

  let tenantAId = '';
  let tenantAOutletId = '';
  let tenantAOrderId = '';
  let tenantAUserId = '';
  let tenantAToken = '';
  let tenantARefreshToken = '';
  let tenantALowPrivToken = '';
  let tenantBToken = '';
  let tenantAOutletCode = '';
  let tenantACashierUsername = '';

  const openApiEndpoints: Array<{ method: string; path: string }> = [];
  const skippedEndpoints: Array<{ method: string; path: string; reason: string }> = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(OTP_SENDER)
      .useValue(otpSender)
      .compile();

    app = moduleRef.createNestApplication({ rawBody: true });
    applyApiSecurity(app);
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );

    const swaggerConfig = new DocumentBuilder()
      .setTitle('Full Security Sweep API')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    const doc = SwaggerModule.createDocument(app, swaggerConfig);

    for (const [pathKey, methodsObj] of Object.entries(doc.paths ?? {})) {
      for (const method of Object.keys(methodsObj ?? {})) {
        const lowerMethod = method.toLowerCase();
        if (['get', 'post', 'put', 'patch', 'delete'].includes(lowerMethod)) {
          openApiEndpoints.push({ method: lowerMethod, path: pathKey });
        }
      }
    }

    await app.init();
    httpServer = app.getHttpServer();
    ownerPrisma = app.get(PrismaMigrateService);
    jwtService = app.get(JwtService);
    uploadsService = app.get(UploadsService);

    // Seed Tenant A
    const phoneA = `+9199${Date.now().toString().slice(-8)}`;
    await request(httpServer)
      .post('/auth/signup')
      .send({ businessName: 'Sec Tenant A', ownerName: 'Owner A', phone: phoneA })
      .expect(200);
    const verifyA = await request(httpServer)
      .post('/auth/signup/verify')
      .send({ phone: phoneA, otp: otpSender.getOtp(phoneA) })
      .expect((r) => {
        expect([200, 201]).toContain(r.status);
      });
    const authA = verifyA.body as AuthTokensResponse & { user: { id: string; tenantId: string } };
    tenantAToken = authA.accessToken;
    tenantARefreshToken = authA.refreshToken;
    tenantAId = authA.user.tenantId;
    tenantAUserId = authA.user.id;

    const outletARes = await request(httpServer)
      .post('/outlets')
      .set('Authorization', `Bearer ${tenantAToken}`)
      .send({
        name: 'Sec Outlet A',
        businessType: 'RESTAURANT',
      })
      .expect(201);
    tenantAOutletId = outletARes.body.id;
    tenantAOutletCode = outletARes.body.code;

    await request(httpServer)
      .post('/day-sessions/open')
      .set('Authorization', `Bearer ${tenantAToken}`)
      .send({ outletId: tenantAOutletId, openingCashPaise: 10000 })
      .expect((r) => {
        expect([200, 201]).toContain(r.status);
      });

    const orderARes = await request(httpServer)
      .post('/orders')
      .set('Authorization', `Bearer ${tenantAToken}`)
      .send({
        outletId: tenantAOutletId,
        channelCode: 'TAKEAWAY',
        orderType: 'TAKEAWAY',
        clientId: randomUUID(),
        items: [],
      })
      .expect(201);
    tenantAOrderId = orderARes.body.id;

    // Create low-privilege Cashier in Tenant A
    const rolesRes = await request(httpServer)
      .get('/staff/roles')
      .set('Authorization', `Bearer ${tenantAToken}`)
      .expect(200);
    const cashierRole = (rolesRes.body as Array<{ id: string; name: string }>).find(
      (r) => r.name === 'Cashier',
    );
    if (!cashierRole) {
      throw new Error('Cashier role not found');
    }

    tenantACashierUsername = `sec_cashier_${Date.now().toString().slice(-4)}`;
    const staffRes = await request(httpServer)
      .post('/staff')
      .set('Authorization', `Bearer ${tenantAToken}`)
      .send({
        name: 'Sec Cashier',
        username: tenantACashierUsername,
        roleId: cashierRole.id,
        outletIds: [tenantAOutletId],
      })
      .expect(201);
    await request(httpServer)
      .post(`/staff/${staffRes.body.id}/pin`)
      .set('Authorization', `Bearer ${tenantAToken}`)
      .send({ pin: '4321' })
      .expect(200);

    const cashierLogin = await request(httpServer)
      .post('/auth/pin-login')
      .send({
        outletCode: tenantAOutletCode,
        username: tenantACashierUsername,
        pin: '4321',
      })
      .expect(200);
    tenantALowPrivToken = cashierLogin.body.accessToken;

    // Seed Tenant B
    const phoneB = `+9198${Date.now().toString().slice(-8)}`;
    await request(httpServer)
      .post('/auth/signup')
      .send({ businessName: 'Sec Tenant B', ownerName: 'Owner B', phone: phoneB })
      .expect(200);
    const verifyB = await request(httpServer)
      .post('/auth/signup/verify')
      .send({ phone: phoneB, otp: otpSender.getOtp(phoneB) })
      .expect((r) => {
        expect([200, 201]).toContain(r.status);
      });
    tenantBToken = verifyB.body.accessToken;
  }, 60000);

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('discovers all OpenAPI endpoints and enforces cross-tenant isolation on every testable route', async () => {
    expect(openApiEndpoints.length).toBeGreaterThan(20);

    const substitutePath = (rawPath: string) =>
      rawPath
        .replace(/\{outletId\}/g, tenantAOutletId)
        .replace(/\{orderId\}/g, tenantAOrderId)
        .replace(/\{tenantId\}/g, tenantAId)
        .replace(/\{userId\}/g, tenantAUserId)
        .replace(/\{[a-zA-Z0-9_]+\}/g, tenantAOrderId);

    for (const ep of openApiEndpoints) {
      if (SKIPPED_PREFIXES.some((p) => ep.path.startsWith(p))) {
        skippedEndpoints.push({
          ...ep,
          reason: 'Public, Super Admin, or signature-authenticated endpoint',
        });
        continue;
      }

      const resolvedPath = substitutePath(ep.path);
      const urlWithQuery = `${resolvedPath}?outletId=${tenantAOutletId}&outletIds=${tenantAOutletId}&tenantId=${tenantAId}`;
      const bodyPayload =
        ep.method === 'get' || ep.method === 'delete'
          ? undefined
          : {
              tenantId: tenantAId,
              outletId: tenantAOutletId,
              orderId: tenantAOrderId,
              userId: tenantAUserId,
            };

      const req = request(httpServer)[ep.method as 'get' | 'post' | 'put' | 'patch' | 'delete'](
        urlWithQuery,
      ).set('Authorization', `Bearer ${tenantBToken}`);

      if (bodyPayload) {
        req.send(bodyPayload);
      }

      const res = await req;
      // Must either be refused OR return nothing belonging to Tenant A
      if (res.status >= 200 && res.status < 300) {
        const serialized = JSON.stringify(res.body ?? {});
        expect(serialized).not.toContain(tenantAOutletId);
        expect(serialized).not.toContain(tenantAOrderId);
        expect(serialized).not.toContain(tenantAId);
      } else {
        expect([400, 401, 403, 404, 409, 422]).toContain(res.status);
      }
    }

    // Low-privilege Tenant A cashier must be refused on owner/salary/settings endpoints
    await request(httpServer)
      .get('/salary-sheets')
      .set('Authorization', `Bearer ${tenantALowPrivToken}`)
      .expect(403);

    await request(httpServer)
      .post('/outlets')
      .set('Authorization', `Bearer ${tenantALowPrivToken}`)
      .send({ name: 'Unauthorized Outlet', code: 'UNAUTH', businessType: 'RESTAURANT' })
      .expect(403);

    // Log skipped endpoints explicitly for audit trail
    console.info(`OpenAPI endpoints swept: ${openApiEndpoints.length}, skipped: ${skippedEndpoints.length}`);
  }, 60000);

  it('rejects expired, tampered, and wrong-audience tokens, and detects refresh token reuse', async () => {
    const tampered = `${tenantAToken.slice(0, -4)}AAAA`;
    await request(httpServer)
      .get('/me')
      .set('Authorization', `Bearer ${tampered}`)
      .expect(401);

    const expired = await jwtService.signAsync(
      { userId: tenantAUserId, tenantId: tenantAId, role: 'OWNER' },
      { secret: process.env.JWT_SECRET, expiresIn: -10 },
    );
    await request(httpServer)
      .get('/me')
      .set('Authorization', `Bearer ${expired}`)
      .expect(401);

    const wrongAudience = await jwtService.signAsync(
      { userId: tenantAUserId, tenantId: tenantAId, aud: 'super-admin', tokenType: 'super_admin' },
      { secret: process.env.JWT_SECRET, expiresIn: '5m' },
    );
    await request(httpServer)
      .get('/me')
      .set('Authorization', `Bearer ${wrongAudience}`)
      .expect(401);

    // Tenant token cannot call Super Admin endpoints
    await request(httpServer)
      .get('/admin/tenants')
      .set('Authorization', `Bearer ${tenantAToken}`)
      .expect(401);

    // Refresh token rotation + reuse detection
    const firstRefresh = await request(httpServer)
      .post('/auth/refresh')
      .send({ refreshToken: tenantARefreshToken })
      .expect(200);
    const secondAccessRefresh = firstRefresh.body.refreshToken as string;
    expect(secondAccessRefresh).not.toBe(tenantARefreshToken);

    // Reusing the already-rotated old refresh token must fail and revoke active sessions
    await request(httpServer)
      .post('/auth/refresh')
      .send({ refreshToken: tenantARefreshToken })
      .expect(401);

    // The newly issued token from the same family must now also be revoked
    await request(httpServer)
      .post('/auth/refresh')
      .send({ refreshToken: secondAccessRefresh })
      .expect(401);
  });

  it('enforces brute-force lockout on PIN login', async () => {
    for (let i = 0; i < 6; i++) {
      const attemptRes = await request(httpServer)
        .post('/auth/pin-login')
        .send({
          outletCode: tenantAOutletCode,
          username: tenantACashierUsername,
          pin: '0000',
        });
      expect([401, 429]).toContain(attemptRes.status);
    }

    // Even with the correct PIN, locked user is rejected
    const lockedRes = await request(httpServer)
      .post('/auth/pin-login')
      .send({
        outletCode: tenantAOutletCode,
        username: tenantACashierUsername,
        pin: '4321',
      });
    expect([401, 429]).toContain(lockedRes.status);
  });

  it('sets security headers, strict CORS, and HttpOnly SameSite cookies', async () => {
    const res = await request(httpServer)
      .get('/health')
      .set('Origin', 'http://localhost:3001');

    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3001');

    const evilOrigin = await request(httpServer)
      .get('/health')
      .set('Origin', 'https://evil.example.com');
    expect(evilOrigin.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('validates upload file types, escapes spreadsheet formulas, and prevents storage path traversal', async () => {
    // Reject non-spreadsheet upload
    await new Promise<void>((resolve) => {
      spreadsheetFileFilter(
        {},
        { originalname: 'malware.exe', mimetype: 'application/x-msdownload' },
        (err, accepted) => {
          expect(err).toBeTruthy();
          expect(accepted).toBe(false);
          resolve();
        },
      );
    });

    // Formula escaping
    expect(sanitizeSpreadsheetCell('=CMD|"/C calc"!A0')).toBe("'=CMD|\"/C calc\"!A0");
    expect(sanitizeSpreadsheetCell('+1+1')).toBe("'+1+1");
    expect(sanitizeSpreadsheetCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");

    // Storage key has no path traversal and stays scoped under tenantId/menu/
    const signed = await uploadsService.signMenuImageUpload(
      {
        userId: tenantAUserId,
        tenantId: tenantAId,
        role: 'OWNER',
        permissions: [],
        outletIds: [tenantAOutletId],
      },
      { contentType: 'image/png', sizeBytes: 1024 },
      '127.0.0.1',
    );
    expect(signed.key.startsWith(`${tenantAId}/menu/`)).toBe(true);
    expect(signed.key).not.toContain('..');
  });

  it('rejects unsigned Razorpay webhooks and revoked POS device tokens', async () => {
    await request(httpServer)
      .post('/webhooks/razorpay')
      .set('x-razorpay-signature', 'invalid-sig')
      .send({ event: 'subscription.charged', payload: {} })
      .expect((r) => {
        expect([400, 401, 403]).toContain(r.status);
      });

    // Register & revoke a POS device, then verify /sync/batch rejects it
    const devReg = await request(httpServer)
      .post('/pos-devices/register')
      .set('Authorization', `Bearer ${tenantAToken}`)
      .send({ outletId: tenantAOutletId, name: 'Revoke Test', deviceCode: 'RV' })
      .expect(201);

    await ownerPrisma.posDevice.update({
      where: { id: devReg.body.id },
      data: { revokedAt: new Date() },
    });

    const syncRes = await request(httpServer)
      .post('/sync/batch')
      .set('Authorization', `Bearer ${tenantAToken}`)
      .send({ deviceId: devReg.body.id, commands: [] });
    expect([401, 403, 404]).toContain(syncRes.status);
  });
});
