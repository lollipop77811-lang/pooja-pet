import {
  formatCurrencyEscPos,
  formatCurrencyHtml,
  formatIstDateTime,
  formatSignedPaise,
  toEscPosSafeText,
} from './format.js';
import type {
  ReceiptBlock,
  ReceiptDayCloseInput,
  ReceiptDocument,
} from './types.js';

function moneyRow(label: string, paise: number, bold = false): ReceiptBlock {
  const safe = Math.max(0, paise);
  return {
    type: 'columns',
    columns: [
      { text: label, escPosText: toEscPosSafeText(label), align: 'left', widthRatio: 0.6, bold },
      {
        text: formatCurrencyHtml(safe),
        escPosText: formatCurrencyEscPos(safe),
        align: 'right',
        widthRatio: 0.4,
        bold,
      },
    ],
  };
}

function signedMoneyRow(label: string, paise: number, bold = false): ReceiptBlock {
  const htmlVal =
    paise === 0
      ? formatCurrencyHtml(0)
      : paise > 0
        ? `+${formatCurrencyHtml(paise)}`
        : `-${formatCurrencyHtml(-paise)}`;
  const escVal =
    paise === 0
      ? formatCurrencyEscPos(0)
      : paise > 0
        ? `+${formatCurrencyEscPos(paise)}`
        : `-${formatCurrencyEscPos(-paise)}`;
  return {
    type: 'columns',
    columns: [
      { text: label, escPosText: toEscPosSafeText(label), align: 'left', widthRatio: 0.55, bold },
      { text: htmlVal, escPosText: escVal, align: 'right', widthRatio: 0.45, bold },
    ],
  };
}

function textRow(label: string, value: string, bold = false): ReceiptBlock {
  return {
    type: 'columns',
    columns: [
      { text: label, escPosText: toEscPosSafeText(label), align: 'left', widthRatio: 0.55, bold },
      { text: value, escPosText: toEscPosSafeText(value), align: 'right', widthRatio: 0.45, bold },
    ],
  };
}

/**
 * Builds a Day Close (Z-Report) ReceiptDocument for thermal ESC/POS and HTML preview.
 * Excludes all customer details per privacy/Z-report specification.
 */
export function buildDayCloseDocument(input: ReceiptDayCloseInput): ReceiptDocument {
  const blocks: ReceiptBlock[] = [];
  const outletLabel = input.outletCode
    ? `${input.outletName} (${input.outletCode})`
    : input.outletName;

  blocks.push({
    type: 'text',
    text: 'DAY CLOSE REPORT (Z-REPORT)',
    align: 'center',
    bold: true,
    size: 'large',
  });
  blocks.push({
    type: 'text',
    text: outletLabel,
    escPosText: toEscPosSafeText(outletLabel),
    align: 'center',
    bold: true,
  });
  blocks.push({ type: 'separator', char: '=' });

  blocks.push(textRow('Business Date', input.businessDate, true));
  blocks.push(textRow('Opened By', input.openedByName));
  blocks.push(textRow('Opened At', formatIstDateTime(input.openedAt)));
  blocks.push(textRow('Closed By', input.closedByName));
  blocks.push(textRow('Closed At', formatIstDateTime(input.closedAt)));
  blocks.push(
    textRow(
      'Generated',
      formatIstDateTime(input.generatedAt ?? input.closedAt),
    ),
  );
  blocks.push({ type: 'separator', char: '-' });

  blocks.push({
    type: 'text',
    text: 'SALES SUMMARY',
    align: 'left',
    bold: true,
  });
  blocks.push(textRow('Bills Count', String(input.billsCount), true));
  if (input.firstInvoiceNumber || input.lastInvoiceNumber) {
    blocks.push(
      textRow(
        'Invoice Range',
        `${input.firstInvoiceNumber ?? '-'} to ${input.lastInvoiceNumber ?? '-'}`,
      ),
    );
  }
  blocks.push(moneyRow('Gross Sales', input.grossPaise));
  blocks.push(moneyRow('Discounts', input.discountsPaise));
  blocks.push(moneyRow('Net Sales', input.netPaise));
  blocks.push(moneyRow('Tax (GST)', input.taxPaise));
  if (input.serviceChargePaise > 0) {
    blocks.push(moneyRow('Service Charge', input.serviceChargePaise));
  }
  if (input.roundOffPaise !== 0) {
    blocks.push(textRow('Round Off', formatSignedPaise(input.roundOffPaise)));
  }
  blocks.push(moneyRow('Total Sales', input.grandTotalPaise, true));
  blocks.push({ type: 'separator', char: '-' });

  blocks.push({
    type: 'text',
    text: 'PAYMENT METHODS',
    align: 'left',
    bold: true,
  });
  const methodEntries = Object.entries(input.paymentMethodTotals);
  if (methodEntries.length === 0) {
    blocks.push({ type: 'text', text: 'No payments recorded', align: 'left' });
  } else {
    for (const [method, amountPaise] of methodEntries) {
      blocks.push(moneyRow(method, amountPaise));
    }
  }
  blocks.push({ type: 'separator', char: '-' });

  blocks.push({
    type: 'text',
    text: 'ADJUSTMENTS',
    align: 'left',
    bold: true,
  });
  blocks.push(textRow('Cancellations', String(input.cancellationsCount)));
  blocks.push(
    moneyRow(`Credit Notes (${input.creditNotesCount})`, input.creditNotesPaise),
  );
  blocks.push(
    moneyRow(`Item Voids (${input.voidsCount})`, input.voidsPaise),
  );
  blocks.push({ type: 'separator', char: '-' });

  blocks.push({
    type: 'text',
    text: 'CASH DRAWER SUMMARY',
    align: 'left',
    bold: true,
  });
  blocks.push(moneyRow('Opening Cash', input.openingCashPaise));
  blocks.push(moneyRow('Cash Sales', input.cashSalesPaise));
  blocks.push(moneyRow('Cash Refunds', input.cashRefundsPaise));
  blocks.push(moneyRow('Pay-Ins', input.payInsPaise));
  blocks.push(moneyRow('Pay-Outs', input.payOutsPaise));
  blocks.push(moneyRow('Expected Cash', input.expectedCashPaise, true));
  blocks.push(moneyRow('Counted Cash', input.countedCashPaise, true));
  blocks.push(signedMoneyRow('Difference', input.differencePaise, true));
  if (input.differenceReason) {
    blocks.push({
      type: 'text',
      text: `Reason: ${input.differenceReason}`,
      escPosText: toEscPosSafeText(`Reason: ${input.differenceReason}`),
      align: 'left',
    });
  }
  blocks.push({ type: 'separator', char: '=' });
  blocks.push({
    type: 'text',
    text: 'END OF Z-REPORT',
    align: 'center',
    bold: true,
  });

  return {
    title: `Z-Report ${input.businessDate}`,
    blocks,
  };
}
