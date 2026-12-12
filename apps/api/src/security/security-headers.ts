import type { INestApplication } from '@nestjs/common';
import { BadRequestException } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

const DEFAULT_DEV_ORIGINS = [
  'http://localhost:3000',
  'http://localhost:3001',
  'http://localhost:3002',
  'http://localhost:3003',
  'http://localhost:3004',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:3001',
  'http://127.0.0.1:3002',
  'http://127.0.0.1:3003',
  'http://127.0.0.1:3004',
];

export function parseAllowedCorsOrigins(
  raw = process.env.CORS_ORIGINS,
  nodeEnv = process.env.NODE_ENV,
): string[] {
  const configured = (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (configured.length > 0) {
    return configured;
  }

  return nodeEnv === 'production' ? [] : DEFAULT_DEV_ORIGINS;
}

export function applyApiSecurity(app: INestApplication): void {
  const httpAdapter = app.getHttpAdapter();
  const instance = httpAdapter.getInstance() as { disable?: (setting: string) => void };
  if (typeof instance?.disable === 'function') {
    instance.disable('x-powered-by');
  }

  const allowedOrigins = parseAllowedCorsOrigins();

  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      // Allow non-browser / same-origin requests without an Origin header (curl, server-to-server, webhooks)
      if (!origin) {
        callback(null, true);
        return;
      }
      if (allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new BadRequestException(`Origin ${origin} is not allowed by CORS`), false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Requested-With', 'X-Idempotency-Key'],
    maxAge: 600,
  });

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    );
    if (process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
    }
    next();
  });
}

const ALLOWED_SPREADSHEET_EXTENSIONS = ['.xlsx', '.csv'] as const;
const ALLOWED_SPREADSHEET_MIMES = new Set([
  'text/csv',
  'application/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/octet-stream',
]);

export function spreadsheetFileFilter(
  _req: unknown,
  file: { originalname?: string; mimetype?: string },
  cb: (error: Error | null, acceptFile: boolean) => void,
): void {
  const name = (file.originalname ?? '').toLowerCase();
  const hasValidExt = ALLOWED_SPREADSHEET_EXTENSIONS.some((ext) => name.endsWith(ext));
  const mime = (file.mimetype ?? '').toLowerCase();
  const hasValidMime = ALLOWED_SPREADSHEET_MIMES.has(mime);

  if (!hasValidExt || !hasValidMime) {
    cb(new BadRequestException('Only .xlsx and .csv files are allowed'), false);
    return;
  }
  cb(null, true);
}
