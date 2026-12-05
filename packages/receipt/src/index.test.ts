import { describe, expect, it } from 'vitest';
import {
  buildKotDocument,
  buildReceiptDocument,
  getLineWidth,
  renderEscPosText,
  toEscPos,
  toHtml,
  type ReceiptInvoiceInput,
  type ReceiptKotInput,
} from './index.js';

const sampleTaxInvoice: ReceiptInvoiceInput = {
  invoiceNumber: 'KOR/26-27/000123',
  documentType: 'TAX_INVOICE',
  status: 'ISSUED',
  issuedAt: '2026-12-02T10:45:00.000Z', // 04:15 PM IST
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

describe('packages/receipt', () => {
  it('renders 58mm ESC/POS text snapshot with wrapped long item names and aligned totals', () => {
    const doc = buildReceiptDocument(sampleTaxInvoice, { footerText: 'Thank you! Visit again.' });
    const text58 = renderEscPosText(doc, { paperWidth: 58 });

    expect(text58).toMatchSnapshot();

    const lines = text58.split('\n');
    const width = getLineWidth(58);
    expect(width).toBe(32);

    // Every separator and column line matches 32 characters
    const sepLine = lines.find((l) => l.startsWith('---'));
    expect(sepLine?.length).toBe(32);
    const totalLine = lines.find((l) => l.startsWith('GRAND TOTAL'));
    expect(totalLine?.length).toBe(32);
    expect(totalLine?.endsWith('Rs.661.35')).toBe(true);

    // Long item name wraps across multiple lines
    expect(lines.filter((l) => l.includes('Extra Cashew')).length).toBeGreaterThan(0);

    // ESC/POS Buffer contains init, bold, cut, and optional cash drawer kick
    const bufWithoutKick = toEscPos(doc, { paperWidth: 58 });
    expect(bufWithoutKick.subarray(0, 2)).toEqual(Buffer.from([0x1b, 0x40]));
    expect(bufWithoutKick.includes(Buffer.from([0x1d, 0x56, 0x42, 0x00]))).toBe(true);
    expect(bufWithoutKick.includes(Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa]))).toBe(false);

    const bufWithKick = toEscPos(doc, { paperWidth: 58, openCashDrawer: true });
    expect(bufWithKick.includes(Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa]))).toBe(true);
  });

  it('renders 80mm ESC/POS text snapshot and HTML snapshots', () => {
    const doc = buildReceiptDocument(sampleTaxInvoice, { footerText: 'Thank you! Visit again.' });
    const text80 = renderEscPosText(doc, { paperWidth: 80 });
    expect(text80).toMatchSnapshot();

    const lines = text80.split('\n');
    const totalLine = lines.find((l) => l.startsWith('GRAND TOTAL'));
    expect(totalLine?.length).toBe(48);
    expect(totalLine?.endsWith('Rs.661.35')).toBe(true);

    const html80 = toHtml(doc, { paperWidth: 80 });
    expect(html80).toMatchSnapshot();
    expect(html80).toContain('width: 80mm');
    expect(html80).toContain('Tax Invoice');
    expect(html80).toContain('CGST (2.5%)');

    const htmlA4 = toHtml(doc, { paperWidth: 'A4' });
    expect(htmlA4).toContain('size: A4');
    expect(htmlA4).toContain('width: 190mm');
  });

  it('renders composition BILL_OF_SUPPLY without any tax lines', () => {
    const compInvoice: ReceiptInvoiceInput = {
      ...sampleTaxInvoice,
      invoiceNumber: 'KOR/26-27/000001',
      documentType: 'BILL_OF_SUPPLY',
      sellerSnapshot: {
        ...sampleTaxInvoice.sellerSnapshot,
        gstScheme: 'COMPOSITION',
      },
      totals: {
        ...sampleTaxInvoice.totals,
        cgstPaise: 0,
        sgstPaise: 0,
        serviceChargeTaxPaise: 0,
        taxSummary: [],
      },
    };

    const doc = buildReceiptDocument(compInvoice);
    const text = renderEscPosText(doc, { paperWidth: 80 });
    const html = toHtml(doc, { paperWidth: 80 });

    expect(text).toContain('Bill of Supply');
    expect(text).toContain('Composition taxable person, not eligible to');
    expect(text).toContain('collect tax on supplies');
    expect(text).not.toContain('CGST');
    expect(text).not.toContain('SGST');
    expect(text).not.toContain('Taxable');

    expect(html).toContain('Bill of Supply');
    expect(html).not.toContain('CGST');
    expect(html).not.toContain('SGST');
  });

  it('marks CANCELLED invoices and DUPLICATE reprints', () => {
    const cancelledDoc = buildReceiptDocument(
      { ...sampleTaxInvoice, status: 'CANCELLED' },
      { isReprint: true },
    );
    const text = renderEscPosText(cancelledDoc, { paperWidth: 58 });
    expect(text).toContain('CANCELLED');
    expect(text).toContain('DUPLICATE');
  });

  it('preserves Hindi in HTML and uses englishName or transliteration in ESC/POS', () => {
    const hindiInvoice: ReceiptInvoiceInput = {
      ...sampleTaxInvoice,
      items: [
        {
          itemName: 'पनीर टिक्का',
          englishName: 'Paneer Tikka',
          qty: 1,
          unitPricePaise: 20000,
          lineTotalPaise: 20000,
        },
        {
          itemName: 'दाल मखनी',
          qty: 1,
          unitPricePaise: 18000,
          lineTotalPaise: 18000,
        },
      ],
    };

    const doc = buildReceiptDocument(hindiInvoice);
    const html = toHtml(doc, { paperWidth: 80 });
    const escText = renderEscPosText(doc, { paperWidth: 80 });

    expect(html).toContain('पनीर टिक्का');
    expect(html).toContain('दाल मखनी');

    expect(escText).toContain('Paneer Tikka');
    expect(escText).toContain('dal mkhnee');
    // Only printable ASCII in ESC/POS text
    expect(/[^\x20-\x7E\n]/.test(escText)).toBe(false);
  });

  it('renders normal KOT, CANCEL KOT, and reprint snapshots at 58mm and 80mm with no prices and optional beep', () => {
    const sampleKot: ReceiptKotInput = {
      stationName: 'Tandoor',
      kotNumber: 12,
      kind: 'NEW',
      orderNumber: 7,
      orderType: 'DINE_IN',
      tableName: 'T4',
      staffName: 'Ravi',
      sentAt: '2026-12-02T10:45:00.000Z',
      items: [
        {
          itemName: 'Paneer Tikka',
          variantName: 'Full',
          addons: [{ name: 'Mint Chutney' }],
          qty: 2,
          notes: 'Extra charred',
        },
      ],
    };

    const normalDoc = buildKotDocument(sampleKot);
    expect(renderEscPosText(normalDoc, { paperWidth: 58 })).toMatchSnapshot();
    expect(renderEscPosText(normalDoc, { paperWidth: 80 })).toMatchSnapshot();
    expect(toHtml(normalDoc, { paperWidth: 80 })).not.toContain('Rs.');

    const bufWithBeep = toEscPos(normalDoc, { paperWidth: 80, beep: true });
    expect(bufWithBeep.includes(Buffer.from([0x1b, 0x42, 0x03, 0x02]))).toBe(true);

    const cancelDoc = buildKotDocument({ ...sampleKot, kind: 'CANCEL' });
    const cancel58 = renderEscPosText(cancelDoc, { paperWidth: 58 });
    const cancel80 = renderEscPosText(cancelDoc, { paperWidth: 80 });
    expect(cancel58).toMatchSnapshot();
    expect(cancel80).toMatchSnapshot();
    expect(cancel80.match(/\*\*\* CANCELLED \*\*\*/g)?.length).toBe(2);

    const reprintDoc = buildKotDocument(sampleKot, { isReprint: true, reprintCount: 2 });
    const reprint58 = renderEscPosText(reprintDoc, { paperWidth: 58 });
    const reprint80 = renderEscPosText(reprintDoc, { paperWidth: 80 });
    expect(reprint58).toMatchSnapshot();
    expect(reprint80).toMatchSnapshot();
    expect(reprint80).toContain('REPRINT #2');
  });
});
