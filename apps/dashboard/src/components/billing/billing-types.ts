import {
  buildReceiptDocument,
  toHtml,
  type ReceiptInvoiceInput,
} from "@restaurant-saas/receipt";

export type InvoiceDocumentType = "TAX_INVOICE" | "BILL_OF_SUPPLY";
export type InvoiceStatus = "ISSUED" | "CANCELLED";
export type PaymentMethod = "CASH" | "UPI" | "CARD" | "OTHER";

export interface InvoiceTaxSummaryLine {
  rateBp: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  taxPaise: number;
}

export interface InvoiceTotalsJson {
  grossPaise?: number;
  discountPaise?: number;
  taxablePaise?: number;
  cgstPaise?: number;
  sgstPaise?: number;
  serviceChargePaise?: number;
  serviceChargeTaxPaise?: number;
  roundOffPaise?: number;
  grandTotalPaise?: number;
  taxSummary?: InvoiceTaxSummaryLine[];
}

export interface InvoiceCreditNoteSummary {
  id: string;
  number: string;
  totals: InvoiceTotalsJson;
  refundMethod: PaymentMethod;
  createdAt: string;
}

export interface InvoicePaymentSummary {
  id: string;
  method: PaymentMethod;
  amountPaise: number;
  status: "COMPLETED" | "REFUNDED";
}

export interface InvoiceListItem {
  id: string;
  outletId: string;
  orderId: string;
  invoiceNumber: string;
  documentType: InvoiceDocumentType;
  status: InvoiceStatus;
  issuedAt: string;
  totals: InvoiceTotalsJson;
  creditNotes: InvoiceCreditNoteSummary[];
  order: {
    id: string;
    orderNumber: number;
    orderType: string;
    customerName: string | null;
    payments: InvoicePaymentSummary[];
  };
}

export interface InvoicesSummaryResult {
  bills: number;
  cancelledBills: number;
  grossPaise: number;
  discountPaise: number;
  taxPaise: number;
  netPaise: number;
  creditNotesPaise: number;
  byPaymentMethod: Record<PaymentMethod, number>;
}

export interface PaginatedInvoicesResult {
  data: InvoiceListItem[];
  total: number;
  page: number;
  limit: number;
  summary: InvoicesSummaryResult;
}

export interface InvoiceOrderItemDetail {
  id: string;
  itemName: string;
  variantName: string | null;
  addons: Array<{ id: string; name: string; pricePaise: number }>;
  qty: number;
  unitPricePaise: number;
  taxRateBp: number;
  status: "ACTIVE" | "VOIDED";
}

export interface InvoicePaymentDetail {
  id: string;
  method: PaymentMethod;
  amountPaise: number;
  tenderedPaise: number | null;
  changePaise: number | null;
  reference: string | null;
  status: "COMPLETED" | "REFUNDED";
  createdAt: string;
}

export interface InvoiceCreditNoteLine {
  orderItemId: string;
  itemName: string;
  variantName: string | null;
  qty: number;
  unitPricePaise: number;
}

export interface InvoiceCreditNoteDetail {
  id: string;
  number: string;
  financialYear: string;
  reason: string;
  lines: InvoiceCreditNoteLine[];
  totals: InvoiceTotalsJson;
  refundMethod: PaymentMethod;
  approvalId: string | null;
  createdBy: string;
  createdAt: string;
}

export interface InvoiceAuditTrailItem {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  createdAt: string;
  user: { id: string; name: string; username: string | null } | null;
  metadata: Record<string, unknown>;
}

export interface InvoiceApprovalSummary {
  id: string;
  action: string;
  createdAt: string;
  usedAt: string | null;
  approver: { id: string; name: string; username: string | null };
  requester: { id: string; name: string; username: string | null };
}

export interface InvoiceDetail {
  id: string;
  outletId: string;
  orderId: string;
  invoiceNumber: string;
  documentType: InvoiceDocumentType;
  status: InvoiceStatus;
  issuedAt: string;
  sellerSnapshot: {
    legalName?: string;
    outletName?: string | null;
    address?: string | null;
    gstin?: string | null;
    fssaiNumber?: string | null;
    gstScheme?: string;
  };
  totals: InvoiceTotalsJson;
  outlet: {
    id: string;
    name: string;
    code: string;
    settings: Record<string, unknown>;
  };
  creditNotes: InvoiceCreditNoteDetail[];
  order: {
    id: string;
    orderNumber: number;
    orderType: string;
    customerName: string | null;
    customerPhone: string | null;
    creator: { id: string; name: string; username: string | null };
    table: { id: string; name: string } | null;
    items: InvoiceOrderItemDetail[];
    payments: InvoicePaymentDetail[];
  };
  auditTrail: InvoiceAuditTrailItem[];
  approvals: InvoiceApprovalSummary[];
}

export interface PrinterRecord {
  id: string;
  outletId: string;
  name: string;
  role: "RECEIPT" | "KOT";
  connection: "LAN" | "AGENT_USB" | "BROWSER";
  host: string | null;
  port: number | null;
  paperWidth: number;
  isDefault: boolean;
  archivedAt: string | null;
}

const INR_FORMATTER = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatPaise(paise: number): string {
  return INR_FORMATTER.format((paise || 0) / 100);
}

export function extractInvoiceAmounts(totals: InvoiceTotalsJson | null | undefined): {
  grossPaise: number;
  discountPaise: number;
  taxPaise: number;
  netPaise: number;
} {
  const obj = totals ?? {};
  return {
    grossPaise: obj.grossPaise ?? 0,
    discountPaise: obj.discountPaise ?? 0,
    taxPaise: (obj.cgstPaise ?? 0) + (obj.sgstPaise ?? 0) + (obj.serviceChargeTaxPaise ?? 0),
    netPaise: obj.grandTotalPaise ?? 0,
  };
}

export function getTodayIstDateInput(): string {
  const now = new Date();
  const ist = new Date(now.getTime() + 330 * 60_000);
  const yyyy = ist.getUTCFullYear();
  const mm = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(ist.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function toIstDayStartIso(dateStr: string): string {
  return `${dateStr}T00:00:00.000+05:30`;
}

export function toIstDayEndIso(dateStr: string): string {
  return `${dateStr}T23:59:59.999+05:30`;
}

export function formatIstTimestamp(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));
}

export function buildInvoiceReceiptHtml(
  invoice: InvoiceDetail,
  paperWidth: 58 | 80 | "A4",
  isReprint = false
): string {
  const totals = invoice.totals ?? {};
  const receiptInput: ReceiptInvoiceInput = {
    invoiceNumber: invoice.invoiceNumber,
    documentType: invoice.documentType,
    status: invoice.status,
    issuedAt: invoice.issuedAt,
    sellerSnapshot: {
      legalName: invoice.sellerSnapshot?.legalName || invoice.outlet.name || "Restaurant",
      outletName: invoice.sellerSnapshot?.outletName ?? invoice.outlet.name,
      address: invoice.sellerSnapshot?.address ?? null,
      gstin: invoice.sellerSnapshot?.gstin ?? null,
      fssaiNumber: invoice.sellerSnapshot?.fssaiNumber ?? null,
      gstScheme: invoice.sellerSnapshot?.gstScheme ?? "REGULAR",
    },
    orderNumber: invoice.order.orderNumber,
    orderType: invoice.order.orderType,
    tableName: invoice.order.table?.name ?? null,
    cashierName: invoice.order.creator?.name ?? null,
    customerName: invoice.order.customerName,
    customerPhone: invoice.order.customerPhone,
    items: invoice.order.items
      .filter((item) => item.status === "ACTIVE")
      .map((item) => {
        const addons = Array.isArray(item.addons) ? item.addons : [];
        const addonsUnit = addons.reduce((sum, a) => sum + (a.pricePaise || 0), 0);
        return {
          itemName: item.itemName,
          variantName: item.variantName,
          addons,
          qty: item.qty,
          unitPricePaise: item.unitPricePaise,
          lineTotalPaise: (item.unitPricePaise + addonsUnit) * item.qty,
        };
      }),
    totals: {
      grossPaise: totals.grossPaise ?? 0,
      discountPaise: totals.discountPaise ?? 0,
      taxablePaise: totals.taxablePaise ?? 0,
      cgstPaise: totals.cgstPaise ?? 0,
      sgstPaise: totals.sgstPaise ?? 0,
      serviceChargePaise: totals.serviceChargePaise ?? 0,
      serviceChargeTaxPaise: totals.serviceChargeTaxPaise ?? 0,
      roundOffPaise: totals.roundOffPaise ?? 0,
      grandTotalPaise: totals.grandTotalPaise ?? 0,
      taxSummary: Array.isArray(totals.taxSummary) ? totals.taxSummary : [],
    },
    payments: invoice.order.payments
      .filter((p) => p.status === "COMPLETED")
      .map((p) => ({
        method: p.method,
        amountPaise: p.amountPaise,
        tenderedPaise: p.tenderedPaise,
        changePaise: p.changePaise,
        reference: p.reference,
      })),
  };

  const footerText =
    typeof invoice.outlet.settings?.receiptFooter === "string"
      ? invoice.outlet.settings.receiptFooter
      : null;

  const doc = buildReceiptDocument(receiptInput, {
    isReprint,
    footerText,
  });

  return toHtml(doc, { paperWidth });
}
