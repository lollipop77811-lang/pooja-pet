"use client";

import { useMemo, useState, type FormEvent } from "react";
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

type GstScheme = "REGULAR" | "COMPOSITION" | "UNREGISTERED";

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const FSSAI_REGEX = /^[0-9]{14}$/;

const GST_SCHEME_INFO: Record<GstScheme, { label: string; help: string }> = {
  REGULAR: {
    label: "Regular GST",
    help: "Issues a Tax Invoice with CGST/SGST split (5% food, 18% beverages, etc.).",
  },
  COMPOSITION: {
    label: "Composition Scheme",
    help: "Issues a Bill of Supply without charging GST to the customer; prints the composition declaration.",
  },
  UNREGISTERED: {
    label: "Unregistered",
    help: "Issues a Bill of Supply with no GST charged.",
  },
};

interface BillingFormState {
  gstScheme: GstScheme;
  legalName: string;
  gstin: string;
  fssaiNumber: string;
  invoicePrefix: string;
  pricesIncludeGst: boolean;
  roundOff: boolean;
  serviceChargeEnabled: boolean;
  serviceChargeRatePct: string;
  serviceChargeTaxPct: string;
  maxDiscountPct: string;
  businessDayStartHour: string;
  receiptFooter: string;
}

function toFormState(outlet: OutletRecord): BillingFormState {
  const s = outlet.settings ?? {};
  const sc =
    s.serviceCharge && typeof s.serviceCharge === "object" && !Array.isArray(s.serviceCharge)
      ? (s.serviceCharge as Record<string, unknown>)
      : {};

  const gstScheme =
    s.gstScheme === "COMPOSITION" || s.gstScheme === "UNREGISTERED"
      ? s.gstScheme
      : "REGULAR";

  const scRateBp = typeof sc.rateBp === "number" ? sc.rateBp : 0;
  const scTaxBp = typeof sc.taxRateBp === "number" ? sc.taxRateBp : 0;
  const maxDiscBp =
    typeof s.maxDiscountBpWithoutApproval === "number"
      ? s.maxDiscountBpWithoutApproval
      : 1000;

  return {
    gstScheme,
    legalName: typeof s.legalName === "string" ? s.legalName : outlet.name,
    gstin: outlet.gstin ?? "",
    fssaiNumber: typeof s.fssaiNumber === "string" ? s.fssaiNumber : "",
    invoicePrefix:
      typeof s.invoicePrefix === "string" && s.invoicePrefix.trim()
        ? s.invoicePrefix
        : outlet.code.slice(0, 3),
    pricesIncludeGst: s.pricesIncludeGst === true,
    roundOff: typeof s.roundOff === "boolean" ? s.roundOff : true,
    serviceChargeEnabled: sc.enabled === true,
    serviceChargeRatePct: String(Math.floor(scRateBp / 100)),
    serviceChargeTaxPct: String(Math.floor(scTaxBp / 100)),
    maxDiscountPct: String(Math.floor(maxDiscBp / 100)),
    businessDayStartHour: String(
      typeof s.businessDayStartHour === "number" ? s.businessDayStartHour : 4
    ),
    receiptFooter: typeof s.receiptFooter === "string" ? s.receiptFooter : "",
  };
}

export function BillingSettingsManager({
  initialOutlets,
}: {
  initialOutlets: OutletRecord[];
}) {
  const activeOutlets = useMemo(
    () => initialOutlets.filter((o) => !o.archivedAt),
    [initialOutlets]
  );

  const [outlets, setOutlets] = useState<OutletRecord[]>(activeOutlets);
  const [selectedId, setSelectedId] = useState<string>(activeOutlets[0]?.id ?? "");
  const selectedOutlet = outlets.find((o) => o.id === selectedId) ?? null;

  const [form, setForm] = useState<BillingFormState>(() =>
    selectedOutlet
      ? toFormState(selectedOutlet)
      : {
          gstScheme: "REGULAR",
          legalName: "",
          gstin: "",
          fssaiNumber: "",
          invoicePrefix: "",
          pricesIncludeGst: false,
          roundOff: true,
          serviceChargeEnabled: false,
          serviceChargeRatePct: "0",
          serviceChargeTaxPct: "0",
          maxDiscountPct: "10",
          businessDayStartHour: "4",
          receiptFooter: "",
        }
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  if (!selectedOutlet) {
    return (
      <Card className="mx-auto max-w-3xl">
        <CardHeader>
          <CardTitle>Billing & Tax Settings</CardTitle>
          <CardDescription>
            No active outlets found. Create an outlet first before configuring billing.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const cleanPrefix = form.invoicePrefix.trim().toUpperCase();
  const exampleInvoiceNumber = `${cleanPrefix || "INV"}/26-27/000001`;
  const prefixExceeds16 = exampleInvoiceNumber.length > 16;

  const handleOutletChange = (nextId: string) => {
    setSelectedId(nextId);
    setError(null);
    setSuccess(null);
    const next = outlets.find((o) => o.id === nextId);
    if (next) {
      setForm(toFormState(next));
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const cleanGstin = form.gstin.trim().toUpperCase();
    if (cleanGstin && !GSTIN_REGEX.test(cleanGstin)) {
      setError("GSTIN must be a valid 15-character Indian GSTIN (e.g. 29ABCDE1234F1Z5).");
      return;
    }

    const cleanFssai = form.fssaiNumber.trim();
    if (cleanFssai && !FSSAI_REGEX.test(cleanFssai)) {
      setError("FSSAI licence number must be 14 digits.");
      return;
    }

    if (!cleanPrefix || cleanPrefix.length > 5) {
      setError("Invoice prefix must be between 1 and 5 characters.");
      return;
    }
    if (prefixExceeds16) {
      setError(
        `Invoice number "${exampleInvoiceNumber}" is ${exampleInvoiceNumber.length} characters; keep prefix <= 3 chars so it fits in 16 characters.`
      );
      return;
    }

    const scRatePct = Number(form.serviceChargeRatePct);
    const scTaxPct = Number(form.serviceChargeTaxPct);
    const maxDiscPct = Number(form.maxDiscountPct);
    const startHour = Number(form.businessDayStartHour);

    if (!Number.isInteger(scRatePct) || scRatePct < 0 || scRatePct > 40) {
      setError("Service charge rate must be a whole percentage between 0 and 40.");
      return;
    }
    if (!Number.isInteger(scTaxPct) || scTaxPct < 0 || scTaxPct > 40) {
      setError("Service charge tax rate must be a whole percentage between 0 and 40.");
      return;
    }
    if (!Number.isInteger(maxDiscPct) || maxDiscPct < 0 || maxDiscPct > 100) {
      setError("Max discount without approval must be a whole percentage between 0 and 100.");
      return;
    }
    if (!Number.isInteger(startHour) || startHour < 0 || startHour > 23) {
      setError("Business day start hour must be between 0 and 23 (IST).");
      return;
    }

    setSaving(true);
    try {
      const response = await fetch(`/api/outlets/${selectedOutlet.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gstin: cleanGstin || undefined,
          settings: {
            gstScheme: form.gstScheme,
            legalName: form.legalName.trim() || undefined,
            fssaiNumber: cleanFssai || undefined,
            invoicePrefix: cleanPrefix,
            pricesIncludeGst: form.pricesIncludeGst,
            roundOff: form.roundOff,
            serviceCharge: {
              enabled: form.serviceChargeEnabled,
              rateBp: scRatePct * 100,
              taxRateBp: scTaxPct * 100,
            },
            maxDiscountBpWithoutApproval: maxDiscPct * 100,
            businessDayStartHour: startHour,
            receiptFooter: form.receiptFooter.trim() || undefined,
          },
        }),
      });

      if (!response.ok) {
        setError(await readApiClientError(response, "Failed to save billing settings."));
        return;
      }

      const payload: unknown = await response.json();

      const updated = payload as OutletRecord;
      setOutlets((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
      setSuccess(`Saved billing settings for ${updated.name}.`);
    } catch {
      setError("Network error while saving billing settings.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Billing & Tax Settings</h1>
          <p className="text-sm text-muted-foreground">
            Configure GST scheme, invoice numbering, and receipt preferences per outlet.
          </p>
        </div>

        <div className="w-64">
          <Label htmlFor="billing-outlet-select" className="sr-only">
            Select Outlet
          </Label>
          <select
            id="billing-outlet-select"
            value={selectedOutlet.id}
            onChange={(e) => handleOutletChange(e.target.value)}
            className="h-10 w-full rounded-md border bg-background px-3 text-sm"
          >
            {outlets.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name} ({o.code})
              </option>
            ))}
          </select>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Tax & Registration</CardTitle>
            <CardDescription>
              Printed on invoices and used to determine Tax Invoice vs Bill of Supply.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>GST Scheme</Label>
              <div className="grid gap-3 md:grid-cols-3">
                {(Object.keys(GST_SCHEME_INFO) as GstScheme[]).map((scheme) => {
                  const info = GST_SCHEME_INFO[scheme];
                  const active = form.gstScheme === scheme;
                  return (
                    <button
                      key={scheme}
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, gstScheme: scheme }))}
                      className={`rounded-lg border p-3 text-left transition-colors ${
                        active
                          ? "border-primary bg-primary/5"
                          : "border-border hover:border-muted-foreground/40"
                      }`}
                    >
                      <p className="text-sm font-semibold">{info.label}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{info.help}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="legal-name">Legal Name</Label>
                <Input
                  id="legal-name"
                  value={form.legalName}
                  onChange={(e) => setForm((f) => ({ ...f, legalName: e.target.value }))}
                  placeholder="e.g. Spice Garden Hospitality Pvt Ltd"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="gstin">GSTIN (15 characters)</Label>
                <Input
                  id="gstin"
                  value={form.gstin}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, gstin: e.target.value.toUpperCase() }))
                  }
                  placeholder="29ABCDE1234F1Z5"
                  maxLength={15}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="fssai">FSSAI Licence Number (14 digits)</Label>
                <Input
                  id="fssai"
                  value={form.fssaiNumber}
                  onChange={(e) => setForm((f) => ({ ...f, fssaiNumber: e.target.value }))}
                  placeholder="11223344556677"
                  maxLength={14}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="invoice-prefix">Invoice Prefix (max 5 chars)</Label>
                <Input
                  id="invoice-prefix"
                  value={form.invoicePrefix}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      invoicePrefix: e.target.value.toUpperCase().slice(0, 5),
                    }))
                  }
                  maxLength={5}
                  placeholder="KOR"
                />
                <p
                  className={`text-xs ${
                    prefixExceeds16 ? "text-destructive font-medium" : "text-muted-foreground"
                  }`}
                >
                  Example: <code className="font-mono">{exampleInvoiceNumber}</code> (
                  {exampleInvoiceNumber.length}/16 chars)
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Pricing, Service Charge & Operations</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <label className="flex items-center gap-3 rounded-lg border p-3 text-sm">
                <input
                  type="checkbox"
                  checked={form.pricesIncludeGst}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, pricesIncludeGst: e.target.checked }))
                  }
                />
                <span>Menu prices include GST</span>
              </label>

              <label className="flex items-center gap-3 rounded-lg border p-3 text-sm">
                <input
                  type="checkbox"
                  checked={form.roundOff}
                  onChange={(e) => setForm((f) => ({ ...f, roundOff: e.target.checked }))}
                />
                <span>Round off grand total to nearest ₹1</span>
              </label>
            </div>

            <div className="rounded-lg border p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-sm font-semibold">
                  <input
                    type="checkbox"
                    checked={form.serviceChargeEnabled}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        serviceChargeEnabled: e.target.checked,
                      }))
                    }
                  />
                  <span>Enable Service Charge (off by default)</span>
                </label>
                <span className="text-xs text-amber-600 dark:text-amber-400">
                  Confirm service charge applicability and GST treatment with your CA.
                </span>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="sc-rate">Service Charge Rate (%)</Label>
                  <Input
                    id="sc-rate"
                    type="number"
                    min={0}
                    max={40}
                    value={form.serviceChargeRatePct}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, serviceChargeRatePct: e.target.value }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="sc-tax">Service Charge GST Rate (%)</Label>
                  <Input
                    id="sc-tax"
                    type="number"
                    min={0}
                    max={40}
                    value={form.serviceChargeTaxPct}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, serviceChargeTaxPct: e.target.value }))
                    }
                  />
                </div>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="discount-limit">
                  Max Discount Without Manager Approval (%)
                </Label>
                <Input
                  id="discount-limit"
                  type="number"
                  min={0}
                  max={100}
                  value={form.maxDiscountPct}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, maxDiscountPct: e.target.value }))
                  }
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="day-start">Business Day Start Hour (0–23 IST)</Label>
                <Input
                  id="day-start"
                  type="number"
                  min={0}
                  max={23}
                  value={form.businessDayStartHour}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, businessDayStartHour: e.target.value }))
                  }
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="receipt-footer">Bill Footer Text</Label>
              <Input
                id="receipt-footer"
                value={form.receiptFooter}
                onChange={(e) =>
                  setForm((f) => ({ ...f, receiptFooter: e.target.value }))
                }
                placeholder="Thank you for dining with us! Visit again."
                maxLength={300}
              />
            </div>
          </CardContent>
        </Card>

        {error && (
          <div className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}
        {success && (
          <div className="rounded-lg border border-emerald-600/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">
            {success}
          </div>
        )}

        <Button type="submit" disabled={saving || prefixExceeds16}>
          {saving ? "Saving..." : "Save Billing Settings"}
        </Button>
      </form>
    </div>
  );
}
