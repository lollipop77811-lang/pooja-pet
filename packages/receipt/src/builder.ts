import {
  formatCurrencyEscPos,
  formatCurrencyHtml,
  formatIstDateTime,
  formatPlainPaise,
  formatRateBp,
  formatSignedPaise,
  toEscPosSafeText,
} from './format.js';
import type {
  BuildReceiptOptions,
  ReceiptBlock,
  ReceiptDocument,
  ReceiptInvoiceInput,
} from './types.js';

export function buildReceiptDocument(
  invoice: ReceiptInvoiceInput,
  options: BuildReceiptOptions = {},
): ReceiptDocument {
  const blocks: ReceiptBlock[] = [];
  const seller = invoice.sellerSnapshot;

  if (invoice.status === 'CANCELLED') {
    blocks.push({
      type: 'text',
      text: '*** CANCELLED ***',
      align: 'center',
      bold: true,
      size: 'large',
    });
  }

  if (options.isReprint) {
    blocks.push({
      type: 'text',
      text: '*** DUPLICATE ***',
      align: 'center',
      bold: true,
    });
  }

  // Seller details
  blocks.push({
    type: 'text',
    text: seller.legalName,
    escPosText: toEscPosSafeText(seller.legalName),
    align: 'center',
    bold: true,
    size: 'large',
  });

  if (seller.address) {
    blocks.push({
      type: 'text',
      text: seller.address,
      escPosText: toEscPosSafeText(seller.address),
      align: 'center',
    });
  }
  if (seller.gstin) {
    blocks.push({
      type: 'text',
      text: `GSTIN: ${seller.gstin}`,
      align: 'center',
    });
  }
  if (seller.fssaiNumber) {
    blocks.push({
      type: 'text',
      text: `FSSAI Lic: ${seller.fssaiNumber}`,
      align: 'center',
    });
  }

  blocks.push({ type: 'separator', char: '-' });

  // Document type header
  const docTitle =
    invoice.documentType === 'BILL_OF_SUPPLY' ? 'Bill of Supply' : 'Tax Invoice';
  blocks.push({
    type: 'text',
    text: docTitle,
    align: 'center',
    bold: true,
  });

  if (
    invoice.documentType === 'BILL_OF_SUPPLY' &&
    seller.gstScheme === 'COMPOSITION'
  ) {
    blocks.push({
      type: 'text',
      text: 'Composition taxable person, not eligible to collect tax on supplies',
      align: 'center',
    });
  }

  blocks.push({ type: 'separator', char: '-' });

  // Invoice & order metadata
  blocks.push({
    type: 'columns',
    columns: [
      { text: `Inv: ${invoice.invoiceNumber}`, align: 'left', widthRatio: 0.6, bold: true },
      { text: `Ord #${invoice.orderNumber}`, align: 'right', widthRatio: 0.4, bold: true },
    ],
  });
  blocks.push({
    type: 'text',
    text: `Date: ${formatIstDateTime(invoice.issuedAt)}`,
    align: 'left',
  });

  const typeTableLine = invoice.tableName
    ? `Type: ${invoice.orderType}  |  Table: ${invoice.tableName}`
    : `Type: ${invoice.orderType}`;
  blocks.push({
    type: 'text',
    text: typeTableLine,
    escPosText: toEscPosSafeText(typeTableLine),
    align: 'left',
  });

  if (invoice.cashierName) {
    blocks.push({
      type: 'text',
      text: `Cashier: ${invoice.cashierName}`,
      escPosText: toEscPosSafeText(`Cashier: ${invoice.cashierName}`),
      align: 'left',
    });
  }

  if (invoice.customerName) {
    const cust = invoice.customerPhone
      ? `Customer: ${invoice.customerName} (${invoice.customerPhone})`
      : `Customer: ${invoice.customerName}`;
    blocks.push({
      type: 'text',
      text: cust,
      escPosText: toEscPosSafeText(cust),
      align: 'left',
    });
  }

  blocks.push({ type: 'separator', char: '=' });

  // Items header
  blocks.push({
    type: 'columns',
    columns: [
      { text: 'Item', align: 'left', widthRatio: 0.46, bold: true },
      { text: 'Qty', align: 'right', widthRatio: 0.14, bold: true },
      { text: 'Rate', align: 'right', widthRatio: 0.2, bold: true },
      { text: 'Amt', align: 'right', widthRatio: 0.2, bold: true },
    ],
  });
  blocks.push({ type: 'separator', char: '-' });

  // Items
  for (const item of invoice.items) {
    const displayLabel = item.variantName
      ? `${item.itemName} (${item.variantName})`
      : item.itemName;
    const escPosBase = item.englishName
      ? item.variantName
        ? `${item.englishName} (${item.variantName})`
        : item.englishName
      : undefined;

    blocks.push({
      type: 'columns',
      columns: [
        {
          text: displayLabel,
          escPosText: toEscPosSafeText(displayLabel, escPosBase),
          align: 'left',
          widthRatio: 0.46,
        },
        { text: String(item.qty), align: 'right', widthRatio: 0.14 },
        { text: formatPlainPaise(item.unitPricePaise), align: 'right', widthRatio: 0.2 },
        { text: formatPlainPaise(item.lineTotalPaise), align: 'right', widthRatio: 0.2 },
      ],
    });

    if (item.addons && item.addons.length > 0) {
      for (const addon of item.addons) {
        const addonText = `  + ${addon.name}`;
        const addonFallback = addon.englishName ? `  + ${addon.englishName}` : undefined;
        blocks.push({
          type: 'columns',
          columns: [
            {
              text: addonText,
              escPosText: toEscPosSafeText(addonText, addonFallback),
              align: 'left',
              widthRatio: 0.75,
            },
            {
              text: formatPlainPaise(addon.pricePaise),
              align: 'right',
              widthRatio: 0.25,
            },
          ],
        });
      }
    }
  }

  blocks.push({ type: 'separator', char: '-' });

  // Totals breakdown
  const totals = invoice.totals;
  blocks.push({
    type: 'columns',
    columns: [
      { text: 'Subtotal', align: 'left', widthRatio: 0.6 },
      { text: formatPlainPaise(totals.grossPaise), align: 'right', widthRatio: 0.4 },
    ],
  });

  if (totals.discountPaise > 0) {
    blocks.push({
      type: 'columns',
      columns: [
        { text: 'Discount', align: 'left', widthRatio: 0.6 },
        { text: `-${formatPlainPaise(totals.discountPaise)}`, align: 'right', widthRatio: 0.4 },
      ],
    });
  }

  if (totals.serviceChargePaise > 0) {
    blocks.push({
      type: 'columns',
      columns: [
        { text: 'Service Charge', align: 'left', widthRatio: 0.6 },
        { text: formatPlainPaise(totals.serviceChargePaise), align: 'right', widthRatio: 0.4 },
      ],
    });
  }

  // Tax summary by rate for TAX_INVOICE only (never for BILL_OF_SUPPLY)
  if (invoice.documentType === 'TAX_INVOICE') {
    const summaryEntries =
      totals.taxSummary && totals.taxSummary.length > 0
        ? totals.taxSummary
        : totals.cgstPaise + totals.sgstPaise > 0
          ? [
              {
                rateBp: 0,
                taxablePaise: totals.taxablePaise,
                cgstPaise: totals.cgstPaise,
                sgstPaise: totals.sgstPaise,
                taxPaise: totals.cgstPaise + totals.sgstPaise,
              },
            ]
          : [];

    for (const entry of summaryEntries) {
      if (entry.taxPaise === 0 && entry.rateBp === 0) {
        continue;
      }
      const rateLabel = entry.rateBp > 0 ? ` (${formatRateBp(entry.rateBp)})` : '';
      const halfRateLabel = entry.rateBp > 0 ? ` (${formatRateBp(entry.rateBp / 2)})` : '';

      blocks.push({
        type: 'columns',
        columns: [
          { text: `Taxable${rateLabel}`, align: 'left', widthRatio: 0.6 },
          { text: formatPlainPaise(entry.taxablePaise), align: 'right', widthRatio: 0.4 },
        ],
      });
      blocks.push({
        type: 'columns',
        columns: [
          { text: `CGST${halfRateLabel}`, align: 'left', widthRatio: 0.6 },
          { text: formatPlainPaise(entry.cgstPaise), align: 'right', widthRatio: 0.4 },
        ],
      });
      blocks.push({
        type: 'columns',
        columns: [
          { text: `SGST${halfRateLabel}`, align: 'left', widthRatio: 0.6 },
          { text: formatPlainPaise(entry.sgstPaise), align: 'right', widthRatio: 0.4 },
        ],
      });
    }

    if (totals.serviceChargeTaxPaise > 0) {
      blocks.push({
        type: 'columns',
        columns: [
          { text: 'Service Charge Tax', align: 'left', widthRatio: 0.6 },
          { text: formatPlainPaise(totals.serviceChargeTaxPaise), align: 'right', widthRatio: 0.4 },
        ],
      });
    }
  }

  if (totals.roundOffPaise !== 0) {
    blocks.push({
      type: 'columns',
      columns: [
        { text: 'Round Off', align: 'left', widthRatio: 0.6 },
        { text: formatSignedPaise(totals.roundOffPaise), align: 'right', widthRatio: 0.4 },
      ],
    });
  }

  blocks.push({ type: 'separator', char: '=' });

  blocks.push({
    type: 'columns',
    columns: [
      { text: 'GRAND TOTAL', align: 'left', widthRatio: 0.55, bold: true },
      {
        text: formatCurrencyHtml(totals.grandTotalPaise),
        escPosText: formatCurrencyEscPos(totals.grandTotalPaise),
        align: 'right',
        widthRatio: 0.45,
        bold: true,
      },
    ],
  });

  blocks.push({ type: 'separator', char: '=' });

  // Payments
  if (invoice.payments.length > 0) {
    blocks.push({
      type: 'text',
      text: 'Payments',
      align: 'left',
      bold: true,
    });
    for (const p of invoice.payments) {
      const label = p.reference ? `${p.method} (${p.reference})` : p.method;
      blocks.push({
        type: 'columns',
        columns: [
          { text: label, escPosText: toEscPosSafeText(label), align: 'left', widthRatio: 0.6 },
          { text: formatPlainPaise(p.amountPaise), align: 'right', widthRatio: 0.4 },
        ],
      });
      if (p.changePaise && p.changePaise > 0) {
        blocks.push({
          type: 'columns',
          columns: [
            { text: '  Change', align: 'left', widthRatio: 0.6 },
            { text: formatPlainPaise(p.changePaise), align: 'right', widthRatio: 0.4 },
          ],
        });
      }
    }
    blocks.push({ type: 'separator', char: '-' });
  }

  // QR placeholder
  const qrPayload = options.qrPayload ?? invoice.qrPayload;
  if (qrPayload) {
    blocks.push({
      type: 'qr',
      payload: qrPayload,
      label: 'Scan to pay / verify',
    });
  }

  // Footer
  if (options.footerText && options.footerText.trim().length > 0) {
    blocks.push({
      type: 'text',
      text: options.footerText.trim(),
      escPosText: toEscPosSafeText(options.footerText.trim()),
      align: 'center',
    });
  }

  return {
    title: `${docTitle} - ${invoice.invoiceNumber}`,
    blocks,
  };
}
