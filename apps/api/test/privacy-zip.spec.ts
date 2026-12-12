import { describe, expect, it } from 'vitest';
import { maskDinerName, maskDinerPhone } from '../src/privacy/privacy.service.js';
import { buildZipBuffer } from '../src/privacy/zip.util.js';

describe('DPDP Privacy Utilities (ZIP & Diner Masking)', () => {
  it('builds a valid PKZIP archive containing all entries', () => {
    const buf = buildZipBuffer([
      { name: 'menu.json', content: JSON.stringify([{ name: 'Paneer Tikka' }]) },
      { name: 'orders.csv', content: 'id,total\r\n1,25000' },
    ]);
    // PKZIP local file header signature 0x04034b50
    expect(buf.readUInt32LE(0)).toBe(0x04034b50);
    expect(buf.includes('menu.json')).toBe(true);
    expect(buf.includes('orders.csv')).toBe(true);
  });

  it('masks diner phone numbers and names for non-owners', () => {
    expect(maskDinerPhone('+919876543210')).toBe('*********3210');
    expect(maskDinerPhone('9876543210')).toBe('******3210');
    expect(maskDinerPhone(null)).toBeNull();
    expect(maskDinerName('Rahul Sharma')).toBe('R*** S***');
    expect(maskDinerName(null)).toBeNull();
  });
});
