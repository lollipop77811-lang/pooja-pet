"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, ArrowLeft } from "lucide-react";
import { formatRupees } from "@restaurant-saas/pricing";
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
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  formatIstTimestamp,
  formatReportCell,
  formatSignedRupees,
  getDateRangeForPreset,
  type DatePresetId,
  type ReportData,
  type ReportDefinition,
} from "@/lib/reports-config";
import type { MenuCategoryRecord, OutletRecord } from "@/lib/types";

interface ReportViewerProps {
  definition: ReportDefinition;
  outlets: OutletRecord[];
  categories: MenuCategoryRecord[];
  isMultiOutletOwner: boolean;
  initialFromDate: string;
  initialToDate: string;
  initialData: ReportData | null;
  initialError?: string | null;
}

const PRESETS: Array<{ id: DatePresetId; label: string }> = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "this-week", label: "This week" },
  { id: "this-month", label: "This month" },
  { id: "last-month", label: "Last month" },
  { id: "custom", label: "Custom" },
];

function DailySalesChart({ rows }: { rows: Array<Record<string, string | number>> }) {
  if (rows.length === 0) return null;
  const values = rows.map((r) => Number(r.netAfterCreditNotesPaise ?? r.netSalesPaise ?? 0));
  const maxVal = Math.max(...values, 1);
  const width = 720;
  const height = 160;
  const padX = 24;
  const padY = 18;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;

  const points = values
    .map((val, i) => {
      const x =
        values.length === 1
          ? padX + plotW / 2
          : padX + (i / (values.length - 1)) * plotW;
      const y = padY + plotH - (Math.max(0, val) / maxVal) * plotH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium">Daily Net Sales Trend</CardTitle>
      </CardHeader>
      <CardContent>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-40 w-full"
          role="img"
          aria-label="Daily Net Sales Trend"
        >
          <line
            x1={padX}
            y1={padY + plotH}
            x2={width - padX}
            y2={padY + plotH}
            stroke="currentColor"
            strokeOpacity={0.15}
          />
          <polyline
            fill="none"
            stroke="#f97316"
            strokeWidth={2.5}
            points={points}
          />
          {values.map((val, i) => {
            const x =
              values.length === 1
                ? padX + plotW / 2
                : padX + (i / (values.length - 1)) * plotW;
            const y = padY + plotH - (Math.max(0, val) / maxVal) * plotH;
            return (
              <circle key={String(rows[i].businessDate)} cx={x} cy={y} r={3.5} fill="#f97316">
                <title>{`${rows[i].businessDate}: ${formatRupees(Math.max(0, val))}`}</title>
              </circle>
            );
          })}
        </svg>
      </CardContent>
    </Card>
  );
}

function HourlyBarChart({ rows }: { rows: Array<Record<string, string | number>> }) {
  if (rows.length === 0) return null;
  const values = rows.map((r) => Number(r.netSalesPaise ?? 0));
  const maxVal = Math.max(...values, 1);
  const width = 720;
  const height = 160;
  const barW = Math.floor((width - 40) / Math.max(rows.length, 1));

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium">Hourly Net Sales (IST)</CardTitle>
      </CardHeader>
      <CardContent>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-40 w-full"
          role="img"
          aria-label="Hourly Net Sales"
        >
          {rows.map((r, i) => {
            const val = Math.max(0, Number(r.netSalesPaise ?? 0));
            const h = (val / maxVal) * 120;
            const x = 20 + i * barW;
            const y = 135 - h;
            return (
              <g key={String(r.hourLabel)}>
                <rect
                  x={x + 2}
                  y={y}
                  width={Math.max(barW - 4, 4)}
                  height={h}
                  rx={2}
                  fill="#0ea5e9"
                >
                  <title>{`${r.hourLabel}: ${formatRupees(val)}`}</title>
                </rect>
                {i % 3 === 0 && (
                  <text
                    x={x + barW / 2}
                    y={152}
                    textAnchor="middle"
                    fontSize={9}
                    fill="currentColor"
                    opacity={0.6}
                  >
                    {String(r.hourLabel).slice(0, 2)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </CardContent>
    </Card>
  );
}

function PaymentSplitChart({ rows }: { rows: Array<Record<string, string | number>> }) {
  const byMethod = new Map<string, number>();
  for (const r of rows) {
    const m = String(r.method ?? "OTHER");
    byMethod.set(m, (byMethod.get(m) ?? 0) + Math.max(0, Number(r.collectedPaise ?? 0)));
  }
  const entries = [...byMethod.entries()].sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((s, [, v]) => s + v, 0);
  if (total === 0) return null;

  const colors: Record<string, string> = {
    CASH: "bg-emerald-500",
    UPI: "bg-sky-500",
    CARD: "bg-violet-500",
    OTHER: "bg-amber-500",
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium">Payment-Method Split</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex h-4 w-full overflow-hidden rounded-full bg-muted">
          {entries.map(([method, val]) => (
            <div
              key={method}
              style={{ width: `${(val / total) * 100}%` }}
              className={colors[method] ?? "bg-slate-500"}
              title={`${method}: ${formatRupees(val)}`}
            />
          ))}
        </div>
        <div className="flex flex-wrap gap-4 text-xs">
          {entries.map(([method, val]) => (
            <div key={method} className="flex items-center gap-1.5">
              <span className={`inline-block size-2.5 rounded-full ${colors[method] ?? "bg-slate-500"}`} />
              <span className="font-medium">{method}</span>
              <span className="text-muted-foreground">
                {formatRupees(val)} ({((val / total) * 100).toFixed(1)}%)
              </span>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

export function ReportViewer({
  definition,
  outlets,
  categories,
  isMultiOutletOwner,
  initialFromDate,
  initialToDate,
  initialData,
  initialError = null,
}: ReportViewerProps) {
  const [selectedOutletIds, setSelectedOutletIds] = useState<string[]>(() =>
    outlets.map((o) => o.id),
  );
  const [preset, setPreset] = useState<DatePresetId>("this-month");
  const [fromDate, setFromDate] = useState(initialFromDate);
  const [toDate, setToDate] = useState(initialToDate);
  const [categoryId, setCategoryId] = useState("");
  const [orderType, setOrderType] = useState("");
  const [data, setData] = useState<ReportData | null>(initialData);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(initialError);

  const queryString = useMemo(() => {
    const sp = new URLSearchParams();
    if (selectedOutletIds.length > 0) {
      sp.set("outletIds", selectedOutletIds.join(","));
    }
    sp.set("fromDate", fromDate);
    sp.set("toDate", toDate);
    if (definition.supportsCategoryFilter && categoryId) {
      sp.set("categoryId", categoryId);
    }
    if (definition.supportsOrderTypeFilter && orderType) {
      sp.set("orderType", orderType);
    }
    return sp.toString();
  }, [
    selectedOutletIds,
    fromDate,
    toDate,
    definition.supportsCategoryFilter,
    definition.supportsOrderTypeFilter,
    categoryId,
    orderType,
  ]);

  const [hasInteracted, setHasInteracted] = useState(false);

  const triggerReload = useCallback(() => {
    setHasInteracted(true);
    setLoading(true);
    setError(null);
  }, []);

  useEffect(() => {
    if (!hasInteracted) return;
    let active = true;
    fetch(`/api/reports/${definition.slug}?${queryString}`, {
      cache: "no-store",
    })
      .then(async (res) => {
        const body = (await res.json()) as ReportData | { message?: string };
        if (!res.ok) {
          throw new Error(
            (body as { message?: string }).message ?? "Unable to load report.",
          );
        }
        return body as ReportData;
      })
      .then((nextData) => {
        if (active) setData(nextData);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Unable to load report.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [hasInteracted, definition.slug, queryString]);

  const handlePresetChange = (nextPreset: DatePresetId) => {
    triggerReload();
    setPreset(nextPreset);
    if (nextPreset !== "custom") {
      const range = getDateRangeForPreset(nextPreset);
      setFromDate(range.fromDate);
      setToDate(range.toDate);
    }
  };

  const toggleOutlet = (outletId: string) => {
    triggerReload();
    setSelectedOutletIds((prev) => {
      if (prev.includes(outletId)) {
        if (prev.length === 1) return prev;
        return prev.filter((id) => id !== outletId);
      }
      return [...prev, outletId];
    });
  };

  const exportUrl = (format: "xlsx" | "pdf" | "csv") =>
    `/api/reports/${definition.slug}/export?${queryString}&format=${format}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href="/app/reports"
            className="mb-2 inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            All reports
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">
              {data?.meta.title ?? definition.title}
            </h1>
            {data?.meta.subtitle && (
              <Badge variant="secondary">{data.meta.subtitle}</Badge>
            )}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{definition.description}</p>
          {data?.meta.disclaimer && (
            <p className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
              {data.meta.disclaimer}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a href={exportUrl("xlsx")} download={`${definition.slug}.xlsx`}>
            <Button type="button" variant="outline" size="sm">
              <Download className="mr-1.5 size-4" />
              Excel
            </Button>
          </a>
          <a href={exportUrl("pdf")} download={`${definition.slug}.pdf`}>
            <Button type="button" variant="outline" size="sm">
              <Download className="mr-1.5 size-4" />
              PDF
            </Button>
          </a>
          <a href={exportUrl("csv")} download={`${definition.slug}.csv`}>
            <Button type="button" variant="outline" size="sm">
              <Download className="mr-1.5 size-4" />
              CSV
            </Button>
          </a>
        </div>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="space-y-4 pt-5">
          <div className="flex flex-wrap items-center gap-2">
            {PRESETS.map((p) => (
              <Button
                key={p.id}
                type="button"
                size="sm"
                variant={preset === p.id ? "default" : "outline"}
                onClick={() => handlePresetChange(p.id)}
              >
                {p.label}
              </Button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1">
              <label htmlFor="report-from-date" className="text-xs font-medium text-muted-foreground">
                From (IST)
              </label>
              <Input
                id="report-from-date"
                type="date"
                value={fromDate}
                onChange={(e) => {
                  triggerReload();
                  setPreset("custom");
                  setFromDate(e.target.value);
                }}
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="report-to-date" className="text-xs font-medium text-muted-foreground">
                To (IST)
              </label>
              <Input
                id="report-to-date"
                type="date"
                value={toDate}
                onChange={(e) => {
                  triggerReload();
                  setPreset("custom");
                  setToDate(e.target.value);
                }}
              />
            </div>

            {definition.supportsCategoryFilter && (
              <div className="space-y-1">
                <label htmlFor="report-category" className="text-xs font-medium text-muted-foreground">
                  Category
                </label>
                <select
                  id="report-category"
                  value={categoryId}
                  onChange={(e) => {
                    triggerReload();
                    setCategoryId(e.target.value);
                  }}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                >
                  <option value="">All categories</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {definition.supportsOrderTypeFilter && (
              <div className="space-y-1">
                <label htmlFor="report-order-type" className="text-xs font-medium text-muted-foreground">
                  Order type
                </label>
                <select
                  id="report-order-type"
                  value={orderType}
                  onChange={(e) => {
                    triggerReload();
                    setOrderType(e.target.value);
                  }}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                >
                  <option value="">All order types</option>
                  <option value="DINE_IN">Dine-in</option>
                  <option value="TAKEAWAY">Takeaway</option>
                  <option value="DELIVERY">Delivery</option>
                </select>
              </div>
            )}
          </div>

          {outlets.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">
                {isMultiOutletOwner ? "Outlets (select one or more)" : "Outlet"}
              </p>
              <div className="flex flex-wrap gap-2">
                {outlets.map((o) => {
                  const active = selectedOutletIds.includes(o.id);
                  return (
                    <Button
                      key={o.id}
                      type="button"
                      size="sm"
                      variant={active ? "secondary" : "outline"}
                      onClick={() => {
                        if (isMultiOutletOwner) {
                          toggleOutlet(o.id);
                        } else {
                          triggerReload();
                          setSelectedOutletIds([o.id]);
                        }
                      }}
                    >
                      {o.name} ({o.code})
                    </Button>
                  );
                })}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Metadata strip */}
      {data && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            Period: <strong>{data.meta.period.fromDate}</strong> to{" "}
            <strong>{data.meta.period.toDate}</strong> ({data.meta.timezone})
          </span>
          <span>Generated: {formatIstTimestamp(data.meta.generatedAt)}</span>
        </div>
      )}

      {/* Charts */}
      {!loading && data && definition.chartType === "daily-line" && (
        <DailySalesChart rows={data.rows} />
      )}
      {!loading && data && definition.chartType === "hourly-bar" && (
        <HourlyBarChart rows={data.rows} />
      )}
      {!loading && data && definition.chartType === "payment-split" && (
        <PaymentSplitChart rows={data.rows} />
      )}

      {/* Error / Loading / Empty / Table */}
      {error && (
        <Card className="border-destructive/50">
          <CardContent className="pt-5 text-sm text-destructive">{error}</CardContent>
        </Card>
      )}

      {loading ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            Loading report data...
          </CardContent>
        </Card>
      ) : !data || data.rows.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">No data for this period</CardTitle>
            <CardDescription>
              Try selecting a different date range or outlet.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0 overflow-x-auto">
            <Table data-testid="report-table">
              <TableHeader>
                <TableRow>
                  {data.columns.map((col) => (
                    <TableHead
                      key={col.key}
                      className={col.type !== "string" ? "text-right" : ""}
                    >
                      {col.label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.rows.map((row, idx) => (
                  <TableRow key={idx}>
                    {data.columns.map((col) => (
                      <TableCell
                        key={col.key}
                        className={col.type !== "string" ? "text-right font-mono" : ""}
                      >
                        {formatReportCell(col, row[col.key])}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
              {Object.keys(data.totals).length > 0 && (
                <TableFooter>
                  <TableRow data-testid="report-totals-row">
                    {data.columns.map((col) => (
                      <TableCell
                        key={col.key}
                        className={
                          col.type !== "string"
                            ? "text-right font-mono font-bold"
                            : "font-bold"
                        }
                      >
                        {formatReportCell(col, data.totals[col.key])}
                      </TableCell>
                    ))}
                  </TableRow>
                </TableFooter>
              )}
            </Table>
          </CardContent>
        </Card>
      )}

      {/* GST Summary extra sections: HSN-wise + Document summary */}
      {!loading && data?.sections?.hsnSummary && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">HSN-wise Summary</CardTitle>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>HSN Code</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Taxable Value</TableHead>
                  <TableHead className="text-right">CGST</TableHead>
                  <TableHead className="text-right">SGST</TableHead>
                  <TableHead className="text-right">Total Tax</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.sections.hsnSummary.map((h) => (
                  <TableRow key={h.hsnCode}>
                    <TableCell className="font-mono">{h.hsnCode}</TableCell>
                    <TableCell className="text-right font-mono">{h.qty}</TableCell>
                    <TableCell className="text-right font-mono">
                      {formatSignedRupees(h.taxablePaise)}
                    </TableCell>
                    <TableCell className="text-right font-mono">
                      {formatSignedRupees(h.cgstPaise)}
                    </TableCell>
                    <TableCell className="text-right font-mono">
                      {formatSignedRupees(h.sgstPaise)}
                    </TableCell>
                    <TableCell className="text-right font-mono">
                      {formatSignedRupees(h.taxPaise)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {!loading && data?.sections?.documentSummary && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Document Summary</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
            <div>
              <p className="text-xs text-muted-foreground">Invoices Issued</p>
              <p className="font-mono font-semibold">
                {data.sections.documentSummary.totalIssued} (
                {data.sections.documentSummary.cancelledCount} cancelled)
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Invoice Range</p>
              <p className="font-mono text-xs">
                {data.sections.documentSummary.firstInvoiceNumber ?? "—"} to{" "}
                {data.sections.documentSummary.lastInvoiceNumber ?? "—"}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Credit Notes</p>
              <p className="font-mono font-semibold">
                {data.sections.documentSummary.totalCreditNotes}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Credit Note Range</p>
              <p className="font-mono text-xs">
                {data.sections.documentSummary.firstCreditNoteNumber ?? "—"} to{" "}
                {data.sections.documentSummary.lastCreditNoteNumber ?? "—"}
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {!loading &&
        data?.sections?.itemsWithoutRecipes &&
        data.sections.itemsWithoutRecipes.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Items Sold Without Recipes ({data.sections.itemsWithoutRecipes.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Item</TableHead>
                    <TableHead>Variant</TableHead>
                    <TableHead className="text-right">Qty Sold</TableHead>
                    <TableHead className="text-right">Net Sales</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.sections.itemsWithoutRecipes.map((item) => (
                    <TableRow key={item.variantId}>
                      <TableCell className="font-medium">{item.itemName}</TableCell>
                      <TableCell>{item.variantName}</TableCell>
                      <TableCell className="text-right font-mono">{item.qtySold}</TableCell>
                      <TableCell className="text-right font-mono">
                        {formatSignedRupees(item.netSalesPaise)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}
    </div>
  );
}
