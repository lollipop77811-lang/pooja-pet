import { formatRupees } from "@restaurant-saas/pricing";

export type ReportGroup = "Sales" | "Payments" | "Tax" | "Staff" | "Cash" | "Inventory";

export interface ReportDefinition {
  slug: string;
  title: string;
  description: string;
  group: ReportGroup;
  supportsCategoryFilter?: boolean;
  supportsOrderTypeFilter?: boolean;
  chartType?: "daily-line" | "hourly-bar" | "payment-split";
}

export const REPORT_GROUPS: readonly ReportGroup[] = [
  "Sales",
  "Payments",
  "Tax",
  "Staff",
  "Cash",
  "Inventory",
] as const;

export const REPORT_DEFINITIONS: readonly ReportDefinition[] = [
  {
    slug: "daily-sales",
    title: "Daily Sales",
    description:
      "Bills, gross, discounts, net sales, GST, round off, average bill, and credit notes per business date.",
    group: "Sales",
    chartType: "daily-line",
  },
  {
    slug: "item-sales",
    title: "Item Sales",
    description:
      "Quantity sold, gross, discounts, net sales, and share of sales per item and variant.",
    group: "Sales",
    supportsCategoryFilter: true,
    supportsOrderTypeFilter: true,
  },
  {
    slug: "category-sales",
    title: "Category Sales",
    description: "Sales and quantity breakdown grouped by menu category.",
    group: "Sales",
    supportsCategoryFilter: true,
    supportsOrderTypeFilter: true,
  },
  {
    slug: "hourly-sales",
    title: "Hourly Sales (IST)",
    description:
      "Bills and net sales per hour of the day (IST), averaged over the selected period.",
    group: "Sales",
    chartType: "hourly-bar",
  },
  {
    slug: "order-types",
    title: "Order Types & Aggregators",
    description:
      "Dine-in, takeaway, delivery, and online aggregator breakdown.",
    group: "Sales",
  },
  {
    slug: "payment-modes",
    title: "Payment Modes",
    description:
      "Cash, UPI, card, and other collections per business date with refunds shown separately.",
    group: "Payments",
    chartType: "payment-split",
  },
  {
    slug: "cancellations",
    title: "Cancellations & Credit Notes",
    description: "Cancelled bills and partial credit notes with reasons and approvers.",
    group: "Payments",
  },
  {
    slug: "gst-summary",
    title: "GST Summary",
    description:
      "For your accountant: tax-rate breakup, HSN-wise summary, and invoice/credit-note document range.",
    group: "Tax",
  },
  {
    slug: "staff-sales",
    title: "Staff Sales",
    description:
      "Bills, net sales, average bill, and discounts given per staff member.",
    group: "Staff",
  },
  {
    slug: "discounts-and-voids",
    title: "Discounts & Voids",
    description:
      "Every bill discount and item void with reason, who did it, and who approved it.",
    group: "Staff",
  },
  {
    slug: "day-close-history",
    title: "Day Close History",
    description:
      "Closed business days with expected cash, counted cash, and variance.",
    group: "Cash",
  },
  {
    slug: "stock-summary",
    title: "Stock Summary",
    description:
      "Opening, purchases, sales consumption, wastage, adjustments/counts, and closing per ingredient.",
    group: "Inventory",
  },
  {
    slug: "consumption",
    title: "Sales Consumption",
    description:
      "Daily ingredient usage from sales and top menu items driving each ingredient.",
    group: "Inventory",
  },
  {
    slug: "wastage",
    title: "Wastage",
    description: "Quantity and value lost by ingredient and wastage reason.",
    group: "Inventory",
  },
  {
    slug: "purchases",
    title: "Purchases",
    description:
      "Purchases by supplier and ingredient with total value and average price paid.",
    group: "Inventory",
  },
  {
    slug: "food-cost",
    title: "Theoretical Food Cost",
    description:
      "Item and variant sales vs recipe theoretical cost, food cost %, and uncosted items.",
    group: "Inventory",
  },
  {
    slug: "variance",
    title: "Stock Count Variance",
    description:
      "Theoretical closing vs counted closing per ingredient in quantity and value.",
    group: "Inventory",
  },
] as const;

export function getReportDefinition(slug: string): ReportDefinition | undefined {
  return REPORT_DEFINITIONS.find((r) => r.slug === slug);
}

export type DatePresetId =
  | "today"
  | "yesterday"
  | "this-week"
  | "this-month"
  | "last-month"
  | "custom";

const IST_OFFSET_MS = 330 * 60_000;

export function getTodayIstDate(now = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function addDaysYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

export function getDateRangeForPreset(
  preset: Exclude<DatePresetId, "custom">,
  now = new Date(),
): { fromDate: string; toDate: string } {
  const today = getTodayIstDate(now);
  const [y, m, d] = today.split("-").map(Number);

  switch (preset) {
    case "today":
      return { fromDate: today, toDate: today };
    case "yesterday": {
      const yest = addDaysYmd(today, -1);
      return { fromDate: yest, toDate: yest };
    }
    case "this-week": {
      const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
      const mondayOffset = utcDay === 0 ? -6 : 1 - utcDay;
      return { fromDate: addDaysYmd(today, mondayOffset), toDate: today };
    }
    case "this-month":
      return {
        fromDate: `${today.slice(0, 8)}01`,
        toDate: today,
      };
    case "last-month": {
      const firstOfThisMonth = new Date(Date.UTC(y, m - 1, 1));
      const lastOfPrevMonth = new Date(firstOfThisMonth.getTime() - 86_400_000);
      const prevY = lastOfPrevMonth.getUTCFullYear();
      const prevM = String(lastOfPrevMonth.getUTCMonth() + 1).padStart(2, "0");
      const prevLastD = String(lastOfPrevMonth.getUTCDate()).padStart(2, "0");
      return {
        fromDate: `${prevY}-${prevM}-01`,
        toDate: `${prevY}-${prevM}-${prevLastD}`,
      };
    }
  }
}

export function formatSignedRupees(paise: number): string {
  if (!Number.isSafeInteger(paise)) return "₹0.00";
  if (paise < 0) return `-${formatRupees(-paise)}`;
  return formatRupees(paise);
}

export function formatIstTimestamp(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return `${new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(dt)} IST`;
}

export interface ReportColumnMeta {
  key: string;
  label: string;
  type: "string" | "number" | "paise" | "bp";
}

export interface ReportData {
  meta: {
    title: string;
    subtitle?: string;
    disclaimer?: string;
    period: { fromDate: string; toDate: string };
    outlets: Array<{ id: string; name: string; code: string }>;
    generatedAt: string;
    timezone: "Asia/Kolkata";
  };
  columns: ReportColumnMeta[];
  rows: Array<Record<string, string | number>>;
  totals: Record<string, string | number>;
  sections?: {
    hsnSummary?: Array<{
      hsnCode: string;
      qty: number;
      taxablePaise: number;
      cgstPaise: number;
      sgstPaise: number;
      taxPaise: number;
    }>;
    documentSummary?: {
      firstInvoiceNumber: string | null;
      lastInvoiceNumber: string | null;
      totalIssued: number;
      cancelledCount: number;
      firstCreditNoteNumber: string | null;
      lastCreditNoteNumber: string | null;
      totalCreditNotes: number;
    };
    itemsWithoutRecipes?: Array<{
      variantId: string;
      itemName: string;
      variantName: string;
      qtySold: number;
      netSalesPaise: number;
    }>;
  };
}

export function formatReportCell(
  col: ReportColumnMeta,
  raw: string | number | undefined,
): string {
  if (raw === undefined || raw === null || raw === "") return "—";
  if (col.type === "paise" && typeof raw === "number") {
    return formatSignedRupees(raw);
  }
  if (col.type === "bp" && typeof raw === "number") {
    return `${(raw / 100).toFixed(2)}%`;
  }
  return String(raw);
}
