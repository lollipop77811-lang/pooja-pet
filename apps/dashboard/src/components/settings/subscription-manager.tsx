"use client";

import { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

interface PlanItem {
  id: string;
  code: string;
  name: string;
  pricePerOutletPaise: number;
  priceMonthlyPaise: number;
  billingPeriod: "MONTHLY" | "YEARLY";
  maxOutlets: number;
  maxUsersPerOutlet: number;
  modules: string[] | Record<string, boolean>;
}

interface PlatformInvoiceItem {
  id: string;
  number: string;
  financialYear: string;
  issuedAt: string;
  plan: string;
  outlets: number;
  period: string;
  totalPaise: number;
}

interface SubscriptionStatusResponse {
  status: string;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  graceEndsAt: string | null;
  outletsPurchased: number | null;
  outletsUsed: number;
  cancelAtPeriodEnd: boolean;
  pendingPlanId: string | null;
  pendingOutlets: number | null;
  billingLegalName: string | null;
  billingGstin: string | null;
  billingState: string | null;
  plan: PlanItem | null;
  availablePlans: PlanItem[];
  invoices: PlatformInvoiceItem[];
}

interface RazorpayCheckoutInstance {
  open: () => void;
}

interface RazorpayWindow extends Window {
  Razorpay?: new (options: Record<string, unknown>) => RazorpayCheckoutInstance;
}

function formatRupees(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function daysRemaining(iso: string | null): number | null {
  if (!iso) return null;
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));
}

async function ensureRazorpayScript(): Promise<void> {
  const w = window as RazorpayWindow;
  if (w.Razorpay) return;
  await new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Failed to load Razorpay Checkout"));
    document.body.appendChild(script);
  });
}

export function SubscriptionManager() {
  const [data, setData] = useState<SubscriptionStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [outletsCount, setOutletsCount] = useState("1");

  const [legalName, setLegalName] = useState("");
  const [gstin, setGstin] = useState("");
  const [billingState, setBillingState] = useState("");

  const loadStatus = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/subscription", { cache: "no-store" });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to load subscription status");
        return;
      }
      const json = (await res.json()) as SubscriptionStatusResponse;
      setData(json);
      setLegalName(json.billingLegalName ?? "");
      setGstin(json.billingGstin ?? "");
      setBillingState(json.billingState ?? "");
      if (json.availablePlans.length > 0) {
        setSelectedPlanId((prev) => prev || json.plan?.id || json.availablePlans[0].id);
      }
      setOutletsCount(String(json.outletsPurchased ?? json.outletsUsed ?? 1));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadStatus(false);
    }, 0);
    return () => clearTimeout(timer);
  }, [loadStatus]);

  const handleCheckout = async (planId: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const outlets = Math.max(1, Number(outletsCount) || 1);
      const res = await fetch("/api/subscription/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId, outlets }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to start checkout");
        return;
      }
      const checkout = (await res.json()) as {
        subscriptionId: string;
        keyId: string;
      };
      await ensureRazorpayScript();
      const RazorpayCtor = (window as RazorpayWindow).Razorpay;
      if (!RazorpayCtor) {
        setError("Razorpay Checkout unavailable");
        return;
      }
      const rzp = new RazorpayCtor({
        key: checkout.keyId,
        subscription_id: checkout.subscriptionId,
        name: "Pooja POS",
        description: "Subscription Plan",
        handler: () => {
          setNotice("Payment submitted. Confirming subscription status...");
          void loadStatus(false);
        },
      });
      rzp.open();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Checkout failed");
    } finally {
      setBusy(false);
    }
  };

  const handleChangePlan = async (planId: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const outlets = Math.max(1, Number(outletsCount) || 1);
      const res = await fetch("/api/subscription/change", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId, outlets }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to change subscription");
        return;
      }
      const result = (await res.json()) as { mode: string };
      setNotice(
        result.mode === "IMMEDIATE_UPGRADE"
          ? "Subscription upgraded immediately."
          : "Downgrade scheduled for the end of the current billing period.",
      );
      await loadStatus(false);
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/subscription/cancel", { method: "POST" });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to cancel subscription");
        return;
      }
      setNotice("Subscription will cancel at the end of the current billing period.");
      await loadStatus(false);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveBillingDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/subscription/billing-details", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          billingLegalName: legalName.trim() || null,
          billingGstin: gstin.trim() || null,
          billingState: billingState.trim() || null,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to save billing details");
        return;
      }
      setNotice("Billing details saved.");
      await loadStatus(false);
    } finally {
      setBusy(false);
    }
  };

  if (loading || !data) {
    return (
      <div className="py-10 text-center text-sm text-muted-foreground">
        Loading subscription details...
      </div>
    );
  }

  const trialDaysLeft = daysRemaining(data.trialEndsAt);
  const purchasedLimit = data.outletsPurchased ?? data.plan?.maxOutlets ?? 1;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Subscription &amp; Billing</h1>
        <p className="text-sm text-muted-foreground">
          Manage your plan, outlet count, GST billing details, and platform invoices.
        </p>
      </div>

      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-700">
          {notice}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-3 text-base">
            <span>Current Subscription</span>
            <Badge data-testid="subscription-status-badge">{data.status}</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-4">
          <div>
            <p className="text-xs text-muted-foreground">Current Plan</p>
            <p className="text-lg font-semibold">{data.plan?.name ?? "None"}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Outlets Used / Purchased</p>
            <p className="text-lg font-semibold" data-testid="outlets-usage">
              {data.outletsUsed} / {purchasedLimit}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">
              {data.status === "TRIAL" || data.status === "TRIALING"
                ? "Trial Days Left"
                : "Next Charge Date"}
            </p>
            <p className="text-lg font-semibold">
              {data.status === "TRIAL" || data.status === "TRIALING"
                ? `${trialDaysLeft ?? 0} day(s)`
                : data.currentPeriodEnd
                  ? data.currentPeriodEnd.slice(0, 10)
                  : "—"}
            </p>
          </div>
          <div className="flex items-end justify-end">
            {data.status === "ACTIVE" && !data.cancelAtPeriodEnd && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleCancel()}
                disabled={busy}
              >
                Cancel at Period End
              </Button>
            )}
            {data.cancelAtPeriodEnd && (
              <Badge variant="secondary">Cancels at period end</Badge>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Plans &amp; Outlets</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="sub-outlets">Outlets Count</Label>
              <Input
                id="sub-outlets"
                type="number"
                min="1"
                className="w-32"
                value={outletsCount}
                onChange={(e) => setOutletsCount(e.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {data.availablePlans.map((plan) => {
              const price = plan.pricePerOutletPaise || plan.priceMonthlyPaise;
              const isCurrent = data.plan?.id === plan.id && data.status === "ACTIVE";
              return (
                <Card key={plan.id} className="flex flex-col justify-between">
                  <CardHeader>
                    <CardTitle className="flex items-center justify-between text-base">
                      <span>{plan.name}</span>
                      {selectedPlanId === plan.id && (
                        <Badge variant="secondary">Selected</Badge>
                      )}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3 text-sm">
                    <p className="text-xl font-bold">
                      {formatRupees(price)}{" "}
                      <span className="text-xs font-normal text-muted-foreground">
                        / outlet / {plan.billingPeriod.toLowerCase()}
                      </span>
                    </p>
                    <p className="text-muted-foreground">
                      Up to {plan.maxOutlets} outlet(s), {plan.maxUsersPerOutlet} users/outlet
                    </p>
                    <div className="flex gap-2 pt-2">
                      {data.status === "ACTIVE" ? (
                        <Button
                          className="w-full"
                          variant={isCurrent ? "outline" : "default"}
                          disabled={busy}
                          onClick={() => void handleChangePlan(plan.id)}
                        >
                          {isCurrent ? "Update Outlets" : `Switch to ${plan.name}`}
                        </Button>
                      ) : (
                        <Button
                          className="w-full"
                          disabled={busy}
                          onClick={() => void handleCheckout(plan.id)}
                        >
                          Choose {plan.name}
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">GST Billing Details</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => void handleSaveBillingDetails(e)}
              className="space-y-3"
            >
              <div className="space-y-1.5">
                <Label htmlFor="bill-legal">Legal Business Name</Label>
                <Input
                  id="bill-legal"
                  placeholder="Pooja Hospitality Pvt Ltd"
                  value={legalName}
                  onChange={(e) => setLegalName(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="bill-gstin">GSTIN (optional)</Label>
                  <Input
                    id="bill-gstin"
                    placeholder="29AABCP1234F1Z5"
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="bill-state">State</Label>
                  <Input
                    id="bill-state"
                    placeholder="Karnataka"
                    value={billingState}
                    onChange={(e) => setBillingState(e.target.value)}
                  />
                </div>
              </div>
              <Button type="submit" disabled={busy}>
                Save Billing Details
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Platform Invoices</CardTitle>
          </CardHeader>
          <CardContent>
            {data.invoices.length === 0 ? (
              <p className="py-4 text-sm text-muted-foreground">
                No platform invoices issued yet.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Invoice #</TableHead>
                    <TableHead>Plan</TableHead>
                    <TableHead>Total</TableHead>
                    <TableHead className="text-right">PDF</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.invoices.map((inv) => (
                    <TableRow key={inv.id}>
                      <TableCell className="font-medium">{inv.number}</TableCell>
                      <TableCell>
                        {inv.plan} ({inv.outlets})
                      </TableCell>
                      <TableCell>{formatRupees(inv.totalPaise)}</TableCell>
                      <TableCell className="text-right">
                        <a
                          className={buttonVariants({ size: "sm", variant: "ghost" })}
                          href={`/api/subscription/invoices/${inv.id}/pdf`}
                          download={`platform-invoice-${inv.number}.pdf`}
                        >
                          <Download className="mr-1 size-3.5" />
                          PDF
                        </a>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
