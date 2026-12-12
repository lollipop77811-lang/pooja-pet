import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { Request, Response } from 'express';
import { tap } from 'rxjs';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';

const SENSITIVE_KEY_PATTERN =
  /^(pin|pinHash|otp|password|passwordHash|token|accessToken|refreshToken|secret|card|cardNumber|cardLast4|cvv|phone|customerPhone|ownerPhone|staffPhone|deviceCredential|authorization|salary|grossPaise|netPaise|overtimePaise|bonusPaise|advanceRecoveryPaise|otherDeductionPaise|bankAccount|ifsc|pan|aadhaar)$/i;

const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const INDIAN_PHONE_PATTERN = /(?:\+91[\s-]?)?[6-9]\d{9}\b/g;
const CARD_DIGITS_PATTERN = /\b(?:\d[ -]?){13,19}\b/g;

export function redactSensitiveValues(input: string): string {
  return input
    .replace(JWT_PATTERN, '[REDACTED_TOKEN]')
    .replace(INDIAN_PHONE_PATTERN, '[REDACTED_PHONE]')
    .replace(CARD_DIGITS_PATTERN, '[REDACTED_CARD]');
}

export function redactSensitiveFields(input: unknown): unknown {
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') return redactSensitiveValues(input);
  if (Array.isArray(input)) return input.map(redactSensitiveFields);
  if (typeof input !== 'object') return input;

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = '[REDACTED]';
    } else if (typeof val === 'string') {
      out[key] = redactSensitiveValues(val);
    } else if (typeof val === 'object' && val !== null) {
      out[key] = redactSensitiveFields(val);
    } else {
      out[key] = val;
    }
  }
  return out;
}

@Injectable()
export class StructuredLoggerInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const http = context.switchToHttp();
    const req = http.getRequest<Request & { user?: AuthenticatedUser }>();
    const res = http.getResponse<Response>();

    const headerReqId = req.headers['x-request-id'];
    const requestId =
      typeof headerReqId === 'string' && headerReqId.trim().length > 0
        ? headerReqId.trim()
        : randomUUID();
    res.setHeader('x-request-id', requestId);

    const startedAt = Date.now();
    const method = req.method;
    const path = req.originalUrl || req.url;

    const extractIds = () => {
      const user = req.user;
      const bodyObj =
        req.body && typeof req.body === 'object' && !Array.isArray(req.body)
          ? (req.body as Record<string, unknown>)
          : undefined;
      const queryOutlet = typeof req.query?.outletId === 'string' ? req.query.outletId : null;
      const bodyOutlet = typeof bodyObj?.outletId === 'string' ? bodyObj.outletId : null;
      const paramOutlet = typeof req.params?.outletId === 'string' ? req.params.outletId : null;
      return {
        tenantId: user?.tenantId ?? null,
        outletId: queryOutlet ?? bodyOutlet ?? paramOutlet ?? null,
      };
    };

    const writeLog = (level: 'info' | 'error', statusCode: number, errMsg?: string) => {
      const { tenantId, outletId } = extractIds();
      const entry = {
        timestamp: new Date().toISOString(),
        level,
        requestId,
        method,
        path,
        statusCode,
        durationMs: Date.now() - startedAt,
        tenantId,
        outletId,
        ...(errMsg ? { error: redactSensitiveValues(errMsg) } : {}),
      };
      if (process.env.NODE_ENV !== 'test') {
        console.log(JSON.stringify(entry));
      }
    };

    return next.handle().pipe(
      tap({
        next: () => {
          writeLog('info', res.statusCode || 200);
        },
        error: (err: unknown) => {
          const status =
            typeof err === 'object' && err !== null && 'status' in err
              ? Number((err as { status: unknown }).status) || 500
              : 500;
          const msg = err instanceof Error ? err.message : 'Request failed';
          writeLog('error', status, msg);
        },
      }),
    );
  }
}
