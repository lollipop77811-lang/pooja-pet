export type ReceiptPaperWidthEscPos = 58 | 80;
export type ReceiptPaperWidthHtml = 58 | 80 | 'A4';

export interface ReceiptAddonInput {
  name: string;
  englishName?: string | null;
  pricePaise: number;
}

export interface ReceiptItemInput {
  itemName: string;
  englishName?: string | null;
  variantName?: string | null;
  addons?: ReceiptAddonInput[];
  qty: number;
  unitPricePaise: number;
  lineTotalPaise: number;
}

export interface ReceiptTaxSummaryInput {
  rateBp: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  taxPaise: number;
}

export interface ReceiptTotalsInput {
  grossPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  serviceChargePaise: number;
  serviceChargeTaxPaise: number;
  roundOffPaise: number;
  grandTotalPaise: number;
  taxSummary?: ReceiptTaxSummaryInput[];
}

export interface ReceiptPaymentInput {
  method: string;
  amountPaise: number;
  tenderedPaise?: number | null;
  changePaise?: number | null;
  reference?: string | null;
}

export interface ReceiptSellerSnapshot {
  legalName: string;
  outletName?: string | null;
  address?: string | null;
  gstin?: string | null;
  fssaiNumber?: string | null;
  gstScheme?: 'REGULAR' | 'COMPOSITION' | 'UNREGISTERED' | string;
}

export interface ReceiptInvoiceInput {
  invoiceNumber: string;
  documentType: 'TAX_INVOICE' | 'BILL_OF_SUPPLY';
  status: 'ISSUED' | 'CANCELLED';
  issuedAt: Date | string;
  sellerSnapshot: ReceiptSellerSnapshot;
  orderNumber: number;
  orderType: string;
  tableName?: string | null;
  cashierName?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  items: ReceiptItemInput[];
  totals: ReceiptTotalsInput;
  payments: ReceiptPaymentInput[];
  qrPayload?: string | null;
}

export interface BuildReceiptOptions {
  isReprint?: boolean;
  footerText?: string | null;
  qrPayload?: string | null;
}

export interface ReceiptKotItemInput {
  itemName: string;
  variantName?: string | null;
  addons?: Array<{ name: string }>;
  qty: number;
  notes?: string | null;
}

export interface ReceiptKotInput {
  stationName: string;
  kotNumber: number;
  kind: 'NEW' | 'CANCEL';
  orderNumber: number;
  orderType: string;
  tableName?: string | null;
  aggregator?: string | null;
  aggregatorOrderRef?: string | null;
  staffName?: string | null;
  sentAt: Date | string;
  items: ReceiptKotItemInput[];
}

export interface BuildKotOptions {
  isReprint?: boolean;
  reprintCount?: number;
}

export interface ReceiptDayCloseInput {
  outletName: string;
  outletCode?: string | null;
  businessDate: string;
  openedByName: string;
  openedAt: Date | string;
  closedByName: string;
  closedAt: Date | string;
  generatedAt?: Date | string;
  billsCount: number;
  grossPaise: number;
  discountsPaise: number;
  netPaise: number;
  taxPaise: number;
  serviceChargePaise: number;
  roundOffPaise: number;
  grandTotalPaise: number;
  paymentMethodTotals: Record<string, number>;
  cancellationsCount: number;
  creditNotesCount: number;
  creditNotesPaise: number;
  voidsCount: number;
  voidsPaise: number;
  firstInvoiceNumber?: string | null;
  lastInvoiceNumber?: string | null;
  openingCashPaise: number;
  cashSalesPaise: number;
  cashRefundsPaise: number;
  payInsPaise: number;
  payOutsPaise: number;
  expectedCashPaise: number;
  countedCashPaise: number;
  differencePaise: number;
  differenceReason?: string | null;
}

export interface ReceiptTextBlock {
  type: 'text';
  text: string;
  escPosText?: string;
  align: 'left' | 'center' | 'right';
  bold?: boolean;
  size?: 'normal' | 'large';
}

export interface ReceiptColumnCell {
  text: string;
  escPosText?: string;
  align: 'left' | 'right';
  widthRatio: number;
  bold?: boolean;
}

export interface ReceiptColumnsBlock {
  type: 'columns';
  columns: ReceiptColumnCell[];
}

export interface ReceiptSeparatorBlock {
  type: 'separator';
  char?: '-' | '=';
}

export interface ReceiptQrBlock {
  type: 'qr';
  payload: string;
  label?: string;
}

export type ReceiptBlock =
  | ReceiptTextBlock
  | ReceiptColumnsBlock
  | ReceiptSeparatorBlock
  | ReceiptQrBlock;

export interface ReceiptDocument {
  title: string;
  blocks: ReceiptBlock[];
}

export type PrinterCutType = 'PARTIAL' | 'FULL' | 'NONE';
export type PrinterDrawerPin = 0 | 1 | 'NONE';
export type PrinterNonLatinMode = 'IMAGE' | 'SKIP' | 'ASCII_FALLBACK';

export interface PrinterProfileSettings {
  charsPerLine?: number;
  codePage?: number;
  useRsInsteadOfRupee?: boolean;
  cutType?: PrinterCutType;
  drawerPin?: PrinterDrawerPin;
  nonLatinMode?: PrinterNonLatinMode;
}

export interface PrinterDiagnosticChecks {
  ruler: boolean;
  boldAndLarge: boolean;
  rupeeSign: boolean;
  hindiLine: boolean;
  qrCode: boolean;
  paperCut: boolean;
  cashDrawer: boolean;
}
