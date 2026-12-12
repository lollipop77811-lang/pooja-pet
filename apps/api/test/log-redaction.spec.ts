import { describe, expect, it } from 'vitest';
import {
  redactSensitiveFields,
  redactSensitiveValues,
} from '../src/observability/structured-logger.interceptor.js';

const FORBIDDEN_LOG_PATTERNS = [
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/, // JWT
  /(?:\+91[\s-]?)?[6-9]\d{9}\b/, // Full Indian mobile number
  /\b4\d{12}(?:\d{3})?\b/, // Visa-like card number
  /\b5[1-5]\d{14}\b/, // Mastercard-like card number
];

describe('Structured Log Redaction & CI Log Pattern Scan', () => {
  it('redacts PINs, OTPs, tokens, full phone numbers, salary amounts, and card numbers', () => {
    const fakeJwt = [
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
      'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
      'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
    ].join('.');
    const samplePayload = {
      pin: '1234',
      otp: '654321',
      accessToken: fakeJwt,
      customerPhone: '+919876543210',
      grossPaise: 4500000,
      netPaise: 4200000,
      cardNumber: '4111111111111111',
      notes: 'Customer +919876543210 paid with card 4111111111111111',
    };

    const redacted = redactSensitiveFields(samplePayload) as Record<string, unknown>;
    expect(redacted.pin).toBe('[REDACTED]');
    expect(redacted.otp).toBe('[REDACTED]');
    expect(redacted.accessToken).toBe('[REDACTED]');
    expect(redacted.customerPhone).toBe('[REDACTED]');
    expect(redacted.grossPaise).toBe('[REDACTED]');
    expect(redacted.netPaise).toBe('[REDACTED]');
    expect(redacted.cardNumber).toBe('[REDACTED]');

    const serialized = JSON.stringify(redacted);
    for (const pattern of FORBIDDEN_LOG_PATTERNS) {
      expect(serialized).not.toMatch(pattern);
    }

    const shortJwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJ1c2VyIjoiYSJ9', 'sig12345678'].join('.');
    const sanitizedMsg = redactSensitiveValues(
      `Auth failed for +919876543210 token=${shortJwt} card 5123456789012345`,
    );
    for (const pattern of FORBIDDEN_LOG_PATTERNS) {
      expect(sanitizedMsg).not.toMatch(pattern);
    }
  });
});
