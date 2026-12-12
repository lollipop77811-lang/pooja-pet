"use client";

import { useState } from "react";
import Link from "next/link";
import { formatRupees } from "@restaurant-saas/pricing";
import { AlertTriangle, ArrowUpRight, ArrowDownRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { HOME_ALERT_SLOTS, hasAnyPermission } from "@/lib/permissions";
import { formatSignedRupees } from "@/lib/reports-config";

export interface OutletHomeOverview {
  outletId: string;
  outletName: string;
  outletCode: string;
  todayNetSalesPaise: number;
  todayBills: number;
  todayAvgBillPaise: number;
  lastWeekNetSalesPaise: number;
  lastWeekBills: number;
  openOrdersCount: number;
  dayStatus: "NOT_OPENED" | "OPEN" | "CLOSED";
  dayDifferencePaise: number | null;
  paymentSplit: Array<{ method: string; amountPaise: number }>;
  topItems: Array<{ itemName: string; variantName: string; qtySold: number; netPaise: number }>;
}

export interface InventoryAlertsSummary {
  lowStockCount: number;
  negativeStockCount: number;
  failedOutboxEvents: Array<{
    id: string;
    type: string;
    lastError: string | null;
  }>;
}

export interface SyncAlertsSummary {
  staleDevicesCount: number;
  pendingReviewsCount: number;
}

interface DashboardHomeProps {
  todayDate: string;
  lastWeekDate: string;
  userPermissions: readonly string[];
  overviews: OutletHomeOverview[];
  inventoryAlerts?: InventoryAlertsSummary;
  syncAlerts?: SyncAlertsSummary;
}

function DeltaBadge({ current, previous }: { current: number; previous: number }) {
  if (previous <= 0) {
    return (
      <span className="text-xs text-muted-foreground">No sales on {`same day`} last week</span>
    );
  }
  const pct = (((current - previous) / previous) * 100).toFixed(1);
  const up = current >= previous;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-xs font-medium ${
        up ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
      }`}
    >
      {up ? <ArrowUpRight className="size-3.5" /> : <ArrowDownRight className="size-3.5" />}
      {up ? "+" : ""}
      {pct}% vs last week
    </span>
  );
}

export function DashboardHome({
  todayDate,
  lastWeekDate,
  userPermissions,
  overviews,
  inventoryAlerts,
  syncAlerts,
}: DashboardHomeProps) {
  const [failedEvents, setFailedEvents] = useState(
    inventoryAlerts?.failedOutboxEvents ?? [],
  );
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const retryFailedEvent = async (id: string) => {
    setRetryingId(id);
    try {
      const res = await fetch(`/api/inventory/outbox/${id}/retry`, {
        method: "POST",
      });
      if (res.ok) {
        const updated = await res.json();
        if (updated.status === "DONE") {
          setFailedEvents((prev) => prev.filter((e) => e.id !== id));
        }
      }
    } finally {
      setRetryingId(null);
    }
  };

  const visibleAlertSlots = HOME_ALERT_SLOTS.filter((slot) =>
    hasAnyPermission(userPermissions, slot.requiredAnyPermissions),
  );

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Today&apos;s Overview</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Business date <span className="font-mono font-medium">{todayDate}</span> (IST) compared
            with <span className="font-mono">{lastWeekDate}</span>.
          </p>
        </div>
        <Link
          href="/app/reports"
          className="text-sm font-medium text-primary hover:underline"
        >
          View all reports →
        </Link>
      </div>

      {/* Alerts Slot (Low stock, negative stock, and failed stock events) */}
      {visibleAlertSlots.length > 0 && (
        <section aria-label="Alerts" className="space-y-2">
          {visibleAlertSlots.map((slot) => (
            <Card key={slot.id} className="border-amber-500/30 bg-amber-500/5">
              <CardContent className="flex flex-col gap-3 py-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5 text-sm">
                    <AlertTriangle className="size-4 text-amber-600" />
                    <span className="font-medium">{slot.title}:</span>
                    {inventoryAlerts ? (
                      <>
                        <Badge className="bg-amber-500/20 text-amber-700 hover:bg-amber-500/20">
                          {inventoryAlerts.lowStockCount} low stock
                        </Badge>
                        <Badge variant={inventoryAlerts.negativeStockCount > 0 ? "destructive" : "secondary"}>
                          {inventoryAlerts.negativeStockCount} negative stock
                        </Badge>
                        <Badge variant={failedEvents.length > 0 ? "destructive" : "secondary"}>
                          {failedEvents.length} failed stock event(s)
                        </Badge>
                      </>
                    ) : (
                      <span className="text-muted-foreground">{slot.placeholderMessage}</span>
                    )}
                  </div>
                  <Link href={slot.href} className="text-xs font-medium text-primary hover:underline">
                    View stock →
                  </Link>
                </div>
                {failedEvents.length > 0 && (
                  <div className="space-y-1 border-t pt-2">
                    {failedEvents.map((evt) => (
                      <div key={evt.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-destructive">
                          {evt.type}: {evt.lastError ?? "Processing failed"}
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={retryingId === evt.id}
                          onClick={() => void retryFailedEvent(evt.id)}
                        >
                          {retryingId === evt.id ? "Retrying..." : "Retry"}
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </section>
      )}

      {syncAlerts &&
        (syncAlerts.staleDevicesCount > 0 || syncAlerts.pendingReviewsCount > 0) && (
          <Card
            data-testid="home-sync-alerts"
            className="border-amber-500/60 bg-amber-50/40 dark:bg-amber-950/20"
          >
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <AlertTriangle className="size-4 text-amber-600" />
                Offline Sync Attention Needed
              </CardTitle>
              <CardDescription>
                {syncAlerts.staleDevicesCount > 0 && (
                  <span className="mr-3">
                    <strong>{syncAlerts.staleDevicesCount}</strong> POS device(s) have not synced in
                    over 2 hours during business hours.
                  </span>
                )}
                {syncAlerts.pendingReviewsCount > 0 && (
                  <span>
                    <strong>{syncAlerts.pendingReviewsCount}</strong> offline sync item(s) awaiting
                    review.
                  </span>
                )}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Link href="/app/sync">
                <Button type="button" size="sm" variant="outline">
                  Open Offline Sync &amp; Devices
                </Button>
              </Link>
            </CardContent>
          </Card>
        )}

      {overviews.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>No outlets available</CardTitle>
            <CardDescription>
              Create or assign an outlet to see today&apos;s sales pulse.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <div className="space-y-8">
          {overviews.map((o) => {
            const totalPayments = o.paymentSplit.reduce((s, p) => s + Math.max(0, p.amountPaise), 0);
            return (
              <section key={o.outletId} className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2 className="text-lg font-semibold">
                      {o.outletName} ({o.outletCode})
                    </h2>
                    <Badge
                      variant={
                        o.dayStatus === "OPEN"
                          ? "default"
                          : o.dayStatus === "CLOSED"
                            ? "secondary"
                            : "outline"
                      }
                    >
                      Day: {o.dayStatus.replace("_", " ")}
                    </Badge>
                    {o.dayStatus === "CLOSED" && o.dayDifferencePaise !== null && o.dayDifferencePaise !== 0 && (
                      <Badge variant="destructive">
                        Cash diff: {formatSignedRupees(o.dayDifferencePaise)}
                      </Badge>
                    )}
                  </div>
                  <span className="text-xs text-muted-foreground">
                    Open orders: <strong className="font-mono">{o.openOrdersCount}</strong>
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <Card>
                    <CardHeader className="pb-2">
                      <CardDescription>Net Sales (Today)</CardDescription>
                      <CardTitle className="text-2xl font-mono">
                        {formatSignedRupees(o.todayNetSalesPaise)}
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <DeltaBadge
                        current={o.todayNetSalesPaise}
                        previous={o.lastWeekNetSalesPaise}
                      />
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader className="pb-2">
                      <CardDescription>Bills (Today)</CardDescription>
                      <CardTitle className="text-2xl font-mono">{o.todayBills}</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <DeltaBadge current={o.todayBills} previous={o.lastWeekBills} />
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader className="pb-2">
                      <CardDescription>Average Bill</CardDescription>
                      <CardTitle className="text-2xl font-mono">
                        {formatRupees(Math.max(0, o.todayAvgBillPaise))}
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <span className="text-xs text-muted-foreground">
                        Last week: {formatRupees(
                          o.lastWeekBills > 0
                            ? Math.max(0, Math.round(o.lastWeekNetSalesPaise / o.lastWeekBills))
                            : 0,
                        )}
                      </span>
                    </CardContent>
                  </Card>
                </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {/* Payment-method split */}
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base">Payment-Method Split</CardTitle>
                    </CardHeader>
                    <CardContent>
                      {o.paymentSplit.length === 0 ? (
                        <p className="text-sm text-muted-foreground">No payments recorded today.</p>
                      ) : (
                        <div className="space-y-2">
                          {o.paymentSplit.map((pm) => {
                            const pct =
                              totalPayments > 0
                                ? ((Math.max(0, pm.amountPaise) / totalPayments) * 100).toFixed(1)
                                : "0.0";
                            return (
                              <div key={pm.method} className="flex items-center justify-between text-sm">
                                <span className="font-medium">{pm.method}</span>
                                <span className="font-mono">
                                  {formatSignedRupees(pm.amountPaise)}{" "}
                                  <span className="text-xs text-muted-foreground">({pct}%)</span>
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </CardContent>
                  </Card>

                  {/* Top 5 items */}
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base">Top 5 Items Today</CardTitle>
                    </CardHeader>
                    <CardContent>
                      {o.topItems.length === 0 ? (
                        <p className="text-sm text-muted-foreground">No items sold today.</p>
                      ) : (
                        <div className="space-y-2">
                          {o.topItems.map((it, idx) => (
                            <div
                              key={`${it.itemName}-${it.variantName}-${idx}`}
                              className="flex items-center justify-between text-sm"
                            >
                              <span className="truncate pr-3">
                                {it.itemName}{" "}
                                <span className="text-xs text-muted-foreground">
                                  ({it.variantName}) × {it.qtySold}
                                </span>
                              </span>
                              <span className="font-mono font-medium">
                                {formatSignedRupees(it.netPaise)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
