export { buildReceiptDocument } from './builder.js';
export { buildDayCloseDocument } from './day-close-builder.js';
export { buildDiagnosticsTestPage, type DiagnosticsTestPageOptions } from './diagnostics.js';
export { buildKotDocument } from './kot-builder.js';
export {
  type EscPosRenderOptions,
  getLineWidth,
  renderEscPosText,
  toEscPos,
  wrapText,
} from './escpos.js';
export {
  formatCurrencyEscPos,
  formatCurrencyHtml,
  formatIstDateTime,
  formatPlainPaise,
  formatRateBp,
  formatSignedPaise,
  hasNonAscii,
  toEscPosSafeText,
} from './format.js';
export { type HtmlRenderOptions, toHtml } from './html.js';
export type {
  BuildKotOptions,
  BuildReceiptOptions,
  PrinterCutType,
  PrinterDiagnosticChecks,
  PrinterDrawerPin,
  PrinterNonLatinMode,
  PrinterProfileSettings,
  ReceiptAddonInput,
  ReceiptBlock,
  ReceiptColumnCell,
  ReceiptColumnsBlock,
  ReceiptDayCloseInput,
  ReceiptDocument,
  ReceiptInvoiceInput,
  ReceiptItemInput,
  ReceiptKotInput,
  ReceiptKotItemInput,
  ReceiptPaperWidthEscPos,
  ReceiptPaperWidthHtml,
  ReceiptPaymentInput,
  ReceiptQrBlock,
  ReceiptSellerSnapshot,
  ReceiptSeparatorBlock,
  ReceiptTaxSummaryInput,
  ReceiptTextBlock,
  ReceiptTotalsInput,
} from './types.js';
