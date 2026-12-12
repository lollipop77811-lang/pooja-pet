import { describe, expect, it } from 'vitest';
import { sanitizeSpreadsheetCell } from '../src/reports/report-export.util.js';
import { parseAllowedCorsOrigins, spreadsheetFileFilter } from '../src/security/security-headers.js';

describe('Security Headers, CORS, Upload & Formula Escaping', () => {
  it('parses CORS_ORIGINS strictly in production and uses dev allowlist locally', () => {
    expect(parseAllowedCorsOrigins('', 'production')).toEqual([]);
    expect(parseAllowedCorsOrigins('https://app.example.com, https://pos.example.com', 'production')).toEqual([
      'https://app.example.com',
      'https://pos.example.com',
    ]);
    expect(parseAllowedCorsOrigins(undefined, 'development')).toContain('http://localhost:3001');
  });

  it('rejects non-spreadsheet uploads and accepts .xlsx/.csv', async () => {
    const rejectResult = await new Promise<{ err: Error | null; accepted: boolean }>((resolve) => {
      spreadsheetFileFilter(
        {},
        { originalname: 'payload.html', mimetype: 'text/html' },
        (err, accepted) => resolve({ err, accepted }),
      );
    });
    expect(rejectResult.err).toBeTruthy();
    expect(rejectResult.accepted).toBe(false);

    const acceptResult = await new Promise<{ err: Error | null; accepted: boolean }>((resolve) => {
      spreadsheetFileFilter(
        {},
        {
          originalname: 'menu.xlsx',
          mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        },
        (err, accepted) => resolve({ err, accepted }),
      );
    });
    expect(acceptResult.err).toBeNull();
    expect(acceptResult.accepted).toBe(true);
  });

  it('escapes formula injection prefixes in spreadsheet cells', () => {
    expect(sanitizeSpreadsheetCell('=1+1')).toBe("'=1+1");
    expect(sanitizeSpreadsheetCell('+cmd')).toBe("'+cmd");
    expect(sanitizeSpreadsheetCell('-2+3')).toBe("'-2+3");
    expect(sanitizeSpreadsheetCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(sanitizeSpreadsheetCell('\tcmd')).toBe("'\tcmd");
    expect(sanitizeSpreadsheetCell('\rcmd')).toBe("'\rcmd");
    expect(sanitizeSpreadsheetCell('Paneer Tikka')).toBe('Paneer Tikka');
  });
});
