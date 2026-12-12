import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AlertsService } from '../src/observability/alerts.service.js';
import { redactSensitiveFields } from '../src/observability/structured-logger.interceptor.js';

describe('Observability: Health, Structured Logging & Alerts', () => {
  let app: INestApplication<App>;
  let alertsService: AlertsService;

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

    alertsService = moduleRef.get(AlertsService);
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health checks database, Redis, queues, status page config, and returns x-request-id', async () => {
    const res = await request(app.getHttpServer())
      .get('/health')
      .set('x-request-id', 'req-obs-123')
      .expect(200);

    expect(res.headers['x-request-id']).toBe('req-obs-123');
    expect(res.body.status).toBe('ok');
    expect(res.body.checks.database.status).toBe('up');
    expect(res.body.checks.redis.status).toBe('up');
    expect(['up', 'backed_up']).toContain(res.body.checks.queues.status);
    expect(res.body.statusPage.provider).toBeTruthy();
  });

  it('redacts PINs, OTPs, tokens, cards, and phone numbers from structured logs', () => {
    const redacted = redactSensitiveFields({
      requestId: 'req-1',
      tenantId: 'ten-1',
      outletId: 'out-1',
      pin: '1234',
      otp: '998877',
      accessToken: 'jwt.secret.token',
      refreshToken: 'ref.secret',
      cardNumber: '4111111111111111',
      phone: '+919876543210',
      nested: {
        customerPhone: '+919876543210',
        deviceCredential: 'dev-secret',
      },
    }) as Record<string, unknown>;

    expect(redacted.requestId).toBe('req-1');
    expect(redacted.tenantId).toBe('ten-1');
    expect(redacted.outletId).toBe('out-1');
    expect(redacted.pin).toBe('[REDACTED]');
    expect(redacted.otp).toBe('[REDACTED]');
    expect(redacted.accessToken).toBe('[REDACTED]');
    expect(redacted.refreshToken).toBe('[REDACTED]');
    expect(redacted.cardNumber).toBe('[REDACTED]');
    expect(redacted.phone).toBe('[REDACTED]');
    expect((redacted.nested as Record<string, unknown>).customerPhone).toBe('[REDACTED]');
    expect((redacted.nested as Record<string, unknown>).deviceCredential).toBe('[REDACTED]');
  });

  it('evaluates operational alerts against Postgres without error', async () => {
    const alerts = await alertsService.evaluateOperationalAlerts();
    expect(Array.isArray(alerts)).toBe(true);
  });
});
