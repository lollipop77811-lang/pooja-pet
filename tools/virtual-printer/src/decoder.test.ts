import {
  buildReceiptDocument,
  renderEscPosText,
  toEscPos,
  type ReceiptInvoiceInput,
} from '@restaurant-saas/receipt';
import { describe, expect, it } from 'vitest';
import { decodeEscPosToHtml, decodeEscPosToText } from './decoder.js';

const sampleInvoice: ReceiptInvoiceInput = {
  invoiceNumber: 'KOR/26-27/000123',
  documentType: 'TAX_INVOICE',
  status: 'ISSUED',
  issuedAt: '2026-12-02T10:45:00.000Z',
  sellerSnapshot: {
    legalName: 'Spice Garden Hospitality Pvt Ltd',
    address: '12th Main, Koramangala, Bengaluru',
    gstin: '29ABCDE1234F1Z5',
    fssaiNumber: '11223344556677',
    gstScheme: 'REGULAR',
  },
  orderNumber: 7,
  orderType: 'DINE_IN',
  tableName: 'T4',
  cashierName: 'Ravi',
  items: [
    {
      itemName: 'Paneer Butter Masala with Extra Cashew Gravy',
      variantName: 'Full',
      addons: [{ name: 'Butter Naan', pricePaise: 5000 }],
      qty: 2,
      unitPricePaise: 25000,
      lineTotalPaise: 60000,
    },
    {
      itemName: 'Masala Chai',
      qty: 1,
      unitPricePaise: 4000,
      lineTotalPaise: 4000,
    },
  ],
  totals: {
    grossPaise: 64000,
    discountPaise: 4000,
    taxablePaise: 60000,
    cgstPaise: 1500,
    sgstPaise: 1500,
    serviceChargePaise: 3000,
    serviceChargeTaxPaise: 150,
    roundOffPaise: -15,
    grandTotalPaise: 66135,
    taxSummary: [
      {
        rateBp: 500,
        taxablePaise: 60000,
        cgstPaise: 1500,
        sgstPaise: 1500,
        taxPaise: 3000,
      },
    ],
  },
  payments: [
    { method: 'UPI', amountPaise: 30000, reference: 'UPI-123' },
    { method: 'CASH', amountPaise: 36135, tenderedPaise: 40000, changePaise: 3865 },
  ],
  qrPayload: 'upi://pay?pa=spice@upi&am=661.35',
};

describe('tools/virtual-printer decoder', () => {
  it('decodes 58mm ESC/POS bytes from packages/receipt back into exact expected text', () => {
    const doc = buildReceiptDocument(sampleInvoice, { footerText: 'Thank you! Visit again.' });
    const escPosBytes = toEscPos(doc, { paperWidth: 58 });
    const expectedText = renderEscPosText(doc, { paperWidth: 58 });

    expect(decodeEscPosToText(escPosBytes, 58)).toBe(expectedText);
  });

  it('decodes 80mm ESC/POS bytes from packages/receipt back into exact expected text and styled HTML', () => {
    const doc = buildReceiptDocument(sampleInvoice, { footerText: 'Thank you! Visit again.' });
    const escPosBytes = toEscPos(doc, { paperWidth: 80, openCashDrawer: true });
    const expectedText = renderEscPosText(doc, { paperWidth: 80 });

    expect(decodeEscPosToText(escPosBytes, 80)).toBe(expectedText);

    const html = decodeEscPosToHtml(escPosBytes, 80);
    expect(html).toContain('class="line align-center bold large"');
    expect(html).toContain('--- PAPER CUT ---');
    expect(html).toContain('[Cash Drawer Kick]');
  });
});
