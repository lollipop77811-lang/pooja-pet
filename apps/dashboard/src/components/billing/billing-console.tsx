"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { readApiClientError } from "@/lib/client-error";
import type { OutletRecord } from "@/lib/types";
import {
  extractInvoiceAmounts,
  formatIstTimestamp,
  formatPaise,
  getTodayIstDateInput,
  toIstDayEndIso,
  toIstDayStartIso,
  type InvoiceDocumentType,
  type InvoiceListItem,
  type InvoicesSummaryResult,
  type InvoiceStatus,
  type PaginatedInvoicesResult,
  type PaymentMethod,
} from "./billing-types";
import { InvoiceDetailSheet } from "./invoice-detail-sheet";

interface BillingConsoleProps {
  initialOutlets: OutletRecord[];
  permissions: string[];
}

const EMPTY_SUMMARY: InvoicesSummaryResult = {
  bills: 0,
  cancelledBills: 0,
  grossPaise: 0,
  discountPaise: 0,
  taxPaise: 0,
  netPaise: 0,
  creditNotesPaise: 0,
  byPaymentMethod: {
    CASH: 0,
    UPI: 0,
    CARD: 0,
    OTHER: 0,
  },
};

function escapeCsvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function BillingConsole({
  initialOutlets,
  permissions,
}: BillingConsoleProps) {
  const activeOutlets = useMemo(
    () => initialOutlets.filter((o) => !o.archivedAt),
    [initialOutlets]
  );

  const canReprint = permissions.includes("payment.collect");
  const canVoid = permissions.includes("bill.void");

  const todayIst = useMemo(() => getTodayIstDateInput(), []);
  const [selectedOutletId, setSelectedOutletId] = useState(
    activeOutlets[0]?.id ?? ""
  );
  const [fromDate, setFromDate] = useState(todayIst);
  const [toDate, setToDate] = useState(todayIst);
  const [searchQuery, setSearchQuery] = useState("");
  const [documentType, setDocumentType] = useState<"" | InvoiceDocumentType>("");
  const [statusFilter, setStatusFilter] = useState<"" | InvoiceStatus>("");
  const [paymentMethodFilter, setPaymentMethodFilter] = useState<"" | PaymentMethod>("");
  const [page, setPage] = useState(1);

  const [todaySummary, setTodaySummary] =
    useState<InvoicesSummaryResult>(EMPTY_SUMMARY);
  const [listResult, setListResult] = useState<PaginatedInvoicesResult>({
    data: [],
    total: 0,
    page: 1,
    limit: 20,
    summary: EMPTY_SUMMARY,
  });
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const buildFilterParams = useCallback(
    (targetPage: number, targetLimit: number) => {
      const params = new URLSearchParams();
      params.set("outletId", selectedOutletId);
      if (fromDate) params.set("from", toIstDayStartIso(fromDate));
      if (toDate) params.set("to", toIstDayEndIso(toDate));
      if (searchQuery.trim()) params.set("number", searchQuery.trim());
      if (documentType) params.set("documentType", documentType);
      if (statusFilter) params.set("status", statusFilter);
      if (paymentMethodFilter) params.set("paymentMethod", paymentMethodFilter);
      params.set("page", String(targetPage));
      params.set("limit", String(targetLimit));
      return params;
    },
    [
      selectedOutletId,
      fromDate,
      toDate,
      searchQuery,
      documentType,
      statusFilter,
      paymentMethodFilter,
    ]
  );

  useEffect(() => {
    if (!selectedOutletId) return;
    let cancelled = false;

    void (async () => {
      setIsLoading(true);
      setError(null);
      try {
        const listParams = buildFilterParams(page, 20);
        const summaryParams = new URLSearchParams({ outletId: selectedOutletId });

        const [listRes, summaryRes] = await Promise.all([
          fetch(`/api/invoices?${listParams.toString()}`, { cache: "no-store" }),
          fetch(`/api/invoices/summary?${summaryParams.toString()}`, {
            cache: "no-store",
          }),
        ]);

        if (!listRes.ok) {
          throw new Error(
            await readApiClientError(listRes, "Could not load invoices.")
          );
        }
        if (!summaryRes.ok) {
          throw new Error(
            await readApiClientError(summaryRes, "Could not load today summary.")
          );
        }

        const listData = (await listRes.json()) as PaginatedInvoicesResult;
        const summaryData = (await summaryRes.json()) as InvoicesSummaryResult;

        if (!cancelled) {
          setListResult(listData);
          setTodaySummary(summaryData);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load billing data.");
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedOutletId, page, buildFilterParams, reloadTick]);

  const handleExportCsv = async () => {
    if (!selectedOutletId) return;
    setIsExporting(true);
    try {
      const params = buildFilterParams(1, 100);
      const res = await fetch(`/api/invoices?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        throw new Error(
          await readApiClientError(res, "Could not export invoices CSV.")
        );
      }
      const data = (await res.json()) as PaginatedInvoicesResult;
      const headers = [
        "Invoice Number",
        "Order Number",
        "Issued At (IST)",
        "Document Type",
        "Status",
        "Payment Methods",
        "Gross (INR)",
        "Discount (INR)",
        "Tax (INR)",
        "Net (INR)",
        "Credit Notes",
      ];
      const rows = data.data.map((inv) => {
        const amounts = extractInvoiceAmounts(inv.totals);
        const methods = Array.from(
          new Set(inv.order.payments.map((p) => p.method))
        ).join(" + ");
        const cns = inv.creditNotes.map((cn) => cn.number).join("; ");
        return [
          inv.invoiceNumber,
          String(inv.order.orderNumber),
          formatIstTimestamp(inv.issuedAt),
          inv.documentType,
          inv.status,
          methods || "-",
          (amounts.grossPaise / 100).toFixed(2),
          (amounts.discountPaise / 100).toFixed(2),
          (amounts.taxPaise / 100).toFixed(2),
          (amounts.netPaise / 100).toFixed(2),
          cns || "-",
        ]
          .map(escapeCsvCell)
          .join(",");
      });

      const csvContent = [headers.join(","), ...rows].join("\n");
      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `invoices-${fromDate || "all"}-to-${toDate || "all"}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not export CSV.");
    } finally {
      setIsExporting(false);
    }
  };

  if (activeOutlets.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Billing &amp; Invoices</CardTitle>
          <CardDescription>
            Create an active outlet first to view invoices and billing summaries.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const totalPages = Math.max(1, Math.ceil(listResult.total / listResult.limit));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
          <p className="text-sm text-muted-foreground">
            Invoices, receipts, reprints, cancellations, and credit notes.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="billing-outlet-select" className="text-xs text-muted-foreground">
            Outlet
          </Label>
          <select
            id="billing-outlet-select"
            value={selectedOutletId}
            onChange={(e) => {
              setSelectedOutletId(e.target.value);
              setPage(1);
            }}
            className="h-9 rounded-md border bg-background px-3 text-sm"
          >
            {activeOutlets.map((outlet) => (
              <option key={outlet.id} value={outlet.id}>
                {outlet.name} ({outlet.code})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Today summary card */}
      <Card data-testid="today-summary-card">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Today</CardTitle>
          <CardDescription>
            Active bills and collections for today (IST), net of cancellations and credit notes.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Bills</p>
              <p
                data-testid="today-bills-count"
                className="mt-1 text-xl font-semibold tabular-nums"
              >
                {todaySummary.bills}
              </p>
              {todaySummary.cancelledBills > 0 && (
                <p className="text-xs text-muted-foreground">
                  {todaySummary.cancelledBills} cancelled
                </p>
              )}
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Gross sales</p>
              <p
                data-testid="today-gross-sales"
                className="mt-1 text-xl font-semibold tabular-nums"
              >
                {formatPaise(todaySummary.grossPaise)}
              </p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Discounts</p>
              <p
                data-testid="today-discounts"
                className="mt-1 text-xl font-semibold tabular-nums"
              >
                {formatPaise(todaySummary.discountPaise)}
              </p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Tax</p>
              <p
                data-testid="today-tax"
                className="mt-1 text-xl font-semibold tabular-nums"
              >
                {formatPaise(todaySummary.taxPaise)}
              </p>
            </div>
            <div className="rounded-lg border bg-muted/30 p-3">
              <p className="text-xs text-muted-foreground">Net</p>
              <p
                data-testid="today-net-sales"
                className="mt-1 text-xl font-semibold tabular-nums"
              >
                {formatPaise(todaySummary.netPaise)}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 border-t pt-3 text-sm">
            <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              By payment method:
            </span>
            <span>
              Cash:{" "}
              <strong className="tabular-nums">
                {formatPaise(todaySummary.byPaymentMethod.CASH)}
              </strong>
            </span>
            <span>
              UPI:{" "}
              <strong className="tabular-nums">
                {formatPaise(todaySummary.byPaymentMethod.UPI)}
              </strong>
            </span>
            <span>
              Card:{" "}
              <strong className="tabular-nums">
                {formatPaise(todaySummary.byPaymentMethod.CARD)}
              </strong>
            </span>
            <span>
              Other:{" "}
              <strong className="tabular-nums">
                {formatPaise(todaySummary.byPaymentMethod.OTHER)}
              </strong>
            </span>
          </div>
        </CardContent>
      </Card>

      {/* Filters */}
      <Card>
        <CardContent className="pt-6">
          <div className="grid gap-3 md:grid-cols-6">
            <div className="space-y-1">
              <Label htmlFor="filter-from">From</Label>
              <Input
                id="filter-from"
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setFromDate(e.target.value);
                  setPage(1);
                }}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="filter-to">To</Label>
              <Input
                id="filter-to"
                type="date"
                value={toDate}
                onChange={(e) => {
                  setToDate(e.target.value);
                  setPage(1);
                }}
              />
            </div>
            <div className="space-y-1 md:col-span-2">
              <Label htmlFor="filter-search">Search invoice or order #</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
                <Input
                  id="filter-search"
                  className="pl-8"
                  placeholder="e.g. KOR/26-27/000001 or 1"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="filter-doc-type">Document type</Label>
              <select
                id="filter-doc-type"
                value={documentType}
                onChange={(e) => {
                  setDocumentType(e.target.value as "" | InvoiceDocumentType);
                  setPage(1);
                }}
                className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
              >
                <option value="">All types</option>
                <option value="TAX_INVOICE">Tax Invoice</option>
                <option value="BILL_OF_SUPPLY">Bill of Supply</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="filter-status">Status</Label>
              <select
                id="filter-status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as "" | InvoiceStatus);
                  setPage(1);
                }}
                className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
              >
                <option value="">All statuses</option>
                <option value="ISSUED">Issued</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
            <div className="w-48 space-y-1">
              <Label htmlFor="filter-payment">Payment method</Label>
              <select
                id="filter-payment"
                value={paymentMethodFilter}
                onChange={(e) => {
                  setPaymentMethodFilter(e.target.value as "" | PaymentMethod);
                  setPage(1);
                }}
                className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
              >
                <option value="">All methods</option>
                <option value="CASH">Cash</option>
                <option value="UPI">UPI</option>
                <option value="CARD">Card</option>
                <option value="OTHER">Other</option>
              </select>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isExporting || listResult.total === 0}
              onClick={() => void handleExportCsv()}
            >
              <Download className="mr-1.5 size-4" />
              {isExporting ? "Exporting..." : "Export CSV"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {/* Invoice list */}
      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">Invoice #</th>
                  <th className="px-4 py-3 font-medium">Order #</th>
                  <th className="px-4 py-3 font-medium">Date &amp; time</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Payment</th>
                  <th className="px-4 py-3 text-right font-medium">Gross</th>
                  <th className="px-4 py-3 text-right font-medium">Discount</th>
                  <th className="px-4 py-3 text-right font-medium">Tax</th>
                  <th className="px-4 py-3 text-right font-medium">Net</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {isLoading ? (
                  <tr>
                    <td
                      colSpan={10}
                      className="px-4 py-8 text-center text-muted-foreground"
                    >
                      Loading invoices...
                    </td>
                  </tr>
                ) : listResult.data.length === 0 ? (
                  <tr>
                    <td
                      colSpan={10}
                      className="px-4 py-8 text-center text-muted-foreground"
                    >
                      No invoices match the selected filters.
                    </td>
                  </tr>
                ) : (
                  listResult.data.map((inv: InvoiceListItem) => {
                    const amounts = extractInvoiceAmounts(inv.totals);
                    const methods = Array.from(
                      new Set(inv.order.payments.map((p) => p.method))
                    );
                    return (
                      <tr
                        key={inv.id}
                        onClick={() => {
                          setSelectedInvoiceId(inv.id);
                          setDetailOpen(true);
                        }}
                        className="cursor-pointer transition-colors hover:bg-muted/50"
                      >
                        <td className="px-4 py-3 font-medium">
                          <div>{inv.invoiceNumber}</div>
                          {inv.creditNotes.length > 0 && (
                            <div className="text-xs text-destructive">
                              {inv.creditNotes.map((cn) => cn.number).join(", ")}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 tabular-nums">
                          #{inv.order.orderNumber}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {formatIstTimestamp(inv.issuedAt)}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {inv.documentType === "TAX_INVOICE"
                            ? "Tax Invoice"
                            : "Bill of Supply"}
                        </td>
                        <td className="px-4 py-3">
                          <Badge
                            variant={
                              inv.status === "ISSUED" ? "default" : "destructive"
                            }
                          >
                            {inv.status}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {methods.length > 0 ? methods.join(", ") : "-"}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {formatPaise(amounts.grossPaise)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {formatPaise(amounts.discountPaise)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {formatPaise(amounts.taxPaise)}
                        </td>
                        <td className="px-4 py-3 text-right font-medium tabular-nums">
                          {formatPaise(amounts.netPaise)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              {listResult.data.length > 0 && (
                <tfoot className="border-t-2 bg-muted/30 font-semibold">
                  <tr>
                    <td colSpan={6} className="px-4 py-3 text-xs uppercase">
                      Filtered totals ({listResult.summary.bills} active bills
                      {listResult.summary.cancelledBills > 0
                        ? `, ${listResult.summary.cancelledBills} cancelled`
                        : ""}
                      )
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatPaise(listResult.summary.grossPaise)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatPaise(listResult.summary.discountPaise)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatPaise(listResult.summary.taxPaise)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatPaise(listResult.summary.netPaise)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between border-t px-4 py-3 text-sm">
              <span className="text-muted-foreground">
                Page {page} of {totalPages} ({listResult.total} invoices)
              </span>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <InvoiceDetailSheet
        invoiceId={selectedInvoiceId}
        open={detailOpen}
        onOpenChange={setDetailOpen}
        canReprint={canReprint}
        canVoid={canVoid}
        onMutated={() => setReloadTick((t) => t + 1)}
      />
    </div>
  );
}
