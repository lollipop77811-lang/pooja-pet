"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { AdminPlanItem } from "@/lib/types";

interface TenantDetailPayload {
  tenant: {
    id: string;
    name: string;
    status: string;
    trialEndsAt: string | null;
    currentPeriodEnd: string | null;
    graceEndsAt: string | null;
    outletsPurchased: number | null;
    createdAt: string;
  };
  ownerContact: {
    name: string;
    phoneMasked: string | null;
    emailMasked: string | null;
  } | null;
  outlets: Array<{
    id: string;
    name: string;
    code: string;
    businessType: string;
  }>;
  usersCount: number;
  plan: AdminPlanItem | null;
  subscriptionEvents: Array<{
    id: string;
    eventId: string;
    eventType: string;
    createdAt: string;
  }>;
  platformInvoices: Array<{
    id: string;
    number: string;
    totalPaise: number;
    issuedAt: string;
  }>;
  lastActivityAt: string;
  billsLast7DaysCount: number;
  openTickets: Array<{
    id: string;
    subject: string;
    status: string;
    createdAt: string;
  }>;
  activationEvents?: Array<{
    id: string;
    eventType: string;
    occurredAt: string;
  }>;
}

export function TenantDetailView({
  initialDetail,
  plans,
}: {
  initialDetail: TenantDetailPayload;
  plans: AdminPlanItem[];
}) {
  const router = useRouter();
  const [detail, setDetail] = useState(initialDetail);
  const [revealedContact, setRevealedContact] = useState<{
    phone: string | null;
    email: string | null;
  } | null>(null);
  const [trialDays, setTrialDays] = useState("7");
  const [selectedPlanId, setSelectedPlanId] = useState(
    initialDetail.plan?.id ?? plans[0]?.id ?? ""
  );
  const [planOutlets, setPlanOutlets] = useState(
    String(initialDetail.tenant.outletsPurchased ?? 1)
  );
  const [planNote, setPlanNote] = useState("");
  const [impReason, setImpReason] = useState("");
  const [impMode, setImpMode] = useState<"READ_ONLY" | "FULL">("READ_ONLY");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refreshDetail() {
    const res = await fetch(`/api/admin/tenants/${detail.tenant.id}`, {
      cache: "no-store",
    });
    if (res.ok) {
      setDetail((await res.json()) as TenantDetailPayload);
    }
    router.refresh();
  }

  async function handleRevealContact() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/tenants/${detail.tenant.id}/reveal-contact`,
        { method: "POST" }
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to reveal contact");
        return;
      }
      setRevealedContact(
        (await res.json()) as { phone: string | null; email: string | null }
      );
      setMessage("Owner contact revealed and audit-logged.");
    } finally {
      setBusy(false);
    }
  }

  async function handleExtendTrial() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/admin/tenants/${detail.tenant.id}/extend-trial`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ days: Number(trialDays) || 7 }),
        }
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to extend trial");
        return;
      }
      setMessage("Trial extended.");
      await refreshDetail();
    } finally {
      setBusy(false);
    }
  }

  async function handleChangePlan() {
    if (!planNote.trim()) {
      setError("A note is required when changing plan manually.");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/admin/tenants/${detail.tenant.id}/change-plan`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            planId: selectedPlanId,
            outlets: Number(planOutlets) || 1,
            note: planNote.trim(),
          }),
        }
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to change plan");
        return;
      }
      setMessage("Plan updated.");
      setPlanNote("");
      await refreshDetail();
    } finally {
      setBusy(false);
    }
  }

  async function handleSuspendToggle() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const endpoint =
        detail.tenant.status === "SUSPENDED" ? "unsuspend" : "suspend";
      const res = await fetch(
        `/api/admin/tenants/${detail.tenant.id}/${endpoint}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: "Admin console action" }),
        }
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Action failed");
        return;
      }
      setMessage(
        endpoint === "suspend" ? "Tenant suspended." : "Tenant unsuspended."
      );
      await refreshDetail();
    } finally {
      setBusy(false);
    }
  }

  async function handleResetOtpLockout() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/admin/tenants/${detail.tenant.id}/reset-otp-lockout`,
        { method: "POST" }
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to reset OTP lockout");
        return;
      }
      setMessage("Owner OTP lockout cleared.");
    } finally {
      setBusy(false);
    }
  }

  async function handleImpersonate() {
    if (!impReason.trim()) {
      setError("A reason is required to log in as customer.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/tenants/${detail.tenant.id}/impersonate`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: impReason.trim(), mode: impMode }),
        }
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to start impersonation");
        return;
      }
      const data = (await res.json()) as { accessToken: string };
      const dashUrl =
        process.env.NEXT_PUBLIC_DASHBOARD_URL || "http://localhost:3001";
      window.open(
        `${dashUrl}/impersonate?token=${encodeURIComponent(data.accessToken)}`,
        "_blank",
        "noopener,noreferrer"
      );
      setMessage("Support session started in new tab.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-neutral-900">
            {detail.tenant.name}
          </h1>
          <p className="text-sm text-neutral-500">
            Status: <span className="font-semibold">{detail.tenant.status}</span> ·
            Last activity: {detail.lastActivityAt.slice(0, 10)}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleResetOtpLockout()}
            className="rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-sm font-medium hover:bg-neutral-100"
          >
            Reset OTP Lockout
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSuspendToggle()}
            className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700"
          >
            {detail.tenant.status === "SUSPENDED" ? "Unsuspend" : "Suspend"}
          </button>
          <div className="space-y-2 border-t border-neutral-100 pt-3">
            <p className="text-xs font-medium text-neutral-600">
              Log in as Customer (30 min max, audit-logged)
            </p>
            <div className="flex gap-2">
              <input
                value={impReason}
                onChange={(e) => setImpReason(e.target.value)}
                placeholder="Support reason (required)"
                className="h-9 flex-1 rounded-md border border-neutral-200 px-2 text-sm"
              />
              <select
                value={impMode}
                onChange={(e) =>
                  setImpMode(e.target.value as "READ_ONLY" | "FULL")
                }
                className="h-9 rounded-md border border-neutral-200 px-2 text-sm"
              >
                <option value="READ_ONLY">READ_ONLY</option>
                <option value="FULL">FULL</option>
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleImpersonate()}
                className="h-9 rounded-md border border-neutral-200 px-3 text-sm font-medium hover:bg-neutral-100"
              >
                Log in as Customer
              </button>
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-700">
          {message}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-4">
        <div className="rounded-xl border border-neutral-200 bg-white p-4">
          <p className="text-xs text-neutral-500">Plan &amp; Outlets</p>
          <p className="mt-1 font-semibold">
            {detail.plan?.name ?? "None"} ({detail.outlets.length} /{" "}
            {detail.tenant.outletsPurchased ?? detail.plan?.maxOutlets ?? 1})
          </p>
        </div>
        <div className="rounded-xl border border-neutral-200 bg-white p-4">
          <p className="text-xs text-neutral-500">Active Users</p>
          <p className="mt-1 font-semibold">{detail.usersCount}</p>
        </div>
        <div className="rounded-xl border border-neutral-200 bg-white p-4">
          <p className="text-xs text-neutral-500">Bills (Last 7 Days)</p>
          <p className="mt-1 font-semibold">{detail.billsLast7DaysCount}</p>
        </div>
        <div className="rounded-xl border border-neutral-200 bg-white p-4">
          <p className="text-xs text-neutral-500">Open Support Tickets</p>
          <p className="mt-1 font-semibold">{detail.openTickets.length}</p>
          <div className="space-y-2 border-t border-neutral-100 pt-3">
            <p className="text-xs font-medium text-neutral-600">
              Log in as Customer (30 min max, audit-logged)
            </p>
            <div className="flex gap-2">
              <input
                value={impReason}
                onChange={(e) => setImpReason(e.target.value)}
                placeholder="Support reason (required)"
                className="h-9 flex-1 rounded-md border border-neutral-200 px-2 text-sm"
              />
              <select
                value={impMode}
                onChange={(e) =>
                  setImpMode(e.target.value as "READ_ONLY" | "FULL")
                }
                className="h-9 rounded-md border border-neutral-200 px-2 text-sm"
              >
                <option value="READ_ONLY">READ_ONLY</option>
                <option value="FULL">FULL</option>
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleImpersonate()}
                className="h-9 rounded-md border border-neutral-200 px-3 text-sm font-medium hover:bg-neutral-100"
              >
                Log in as Customer
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <div className="rounded-xl border border-neutral-200 bg-white p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-neutral-900">Owner Contact</h2>
            {!revealedContact && detail.ownerContact && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRevealContact()}
                className="rounded-md border border-neutral-200 px-2.5 py-1 text-xs font-medium hover:bg-neutral-100"
              >
                Reveal Contact (Logged)
              </button>
            )}
          </div>
          {detail.ownerContact ? (
            <div className="text-sm space-y-1">
              <p>Name: {detail.ownerContact.name}</p>
              <p>
                Phone:{" "}
                {revealedContact
                  ? revealedContact.phone ?? "—"
                  : detail.ownerContact.phoneMasked ?? "—"}
              </p>
              <p>
                Email:{" "}
                {revealedContact
                  ? revealedContact.email ?? "—"
                  : detail.ownerContact.emailMasked ?? "—"}
              </p>
            </div>
          ) : (
            <p className="text-sm text-neutral-500">No owner found.</p>
          )}
        </div>

        <div className="rounded-xl border border-neutral-200 bg-white p-5 space-y-4">
          <h2 className="font-semibold text-neutral-900">Actions</h2>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min="1"
              value={trialDays}
              onChange={(e) => setTrialDays(e.target.value)}
              className="h-9 w-24 rounded-md border border-neutral-200 px-2 text-sm"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleExtendTrial()}
              className="h-9 rounded-md border border-neutral-200 px-3 text-sm font-medium hover:bg-neutral-100"
            >
              Extend Trial (Days)
            </button>
          </div>

          <div className="space-y-2 border-t border-neutral-100 pt-3">
            <div className="flex gap-2">
              <select
                value={selectedPlanId}
                onChange={(e) => setSelectedPlanId(e.target.value)}
                className="h-9 flex-1 rounded-md border border-neutral-200 px-2 text-sm"
              >
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.code})
                  </option>
                ))}
              </select>
              <input
                type="number"
                min="1"
                value={planOutlets}
                onChange={(e) => setPlanOutlets(e.target.value)}
                className="h-9 w-20 rounded-md border border-neutral-200 px-2 text-sm"
                placeholder="Outlets"
              />
            </div>
            <div className="flex gap-2">
              <input
                value={planNote}
                onChange={(e) => setPlanNote(e.target.value)}
                placeholder="Reason / note (required)"
                className="h-9 flex-1 rounded-md border border-neutral-200 px-2 text-sm"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleChangePlan()}
                className="h-9 rounded-md bg-neutral-900 px-3 text-sm font-medium text-white hover:bg-neutral-800"
              >
                Change Plan
              </button>
            </div>
          </div>
          <div className="space-y-2 border-t border-neutral-100 pt-3">
            <p className="text-xs font-medium text-neutral-600">
              Log in as Customer (30 min max, audit-logged)
            </p>
            <div className="flex gap-2">
              <input
                value={impReason}
                onChange={(e) => setImpReason(e.target.value)}
                placeholder="Support reason (required)"
                className="h-9 flex-1 rounded-md border border-neutral-200 px-2 text-sm"
              />
              <select
                value={impMode}
                onChange={(e) =>
                  setImpMode(e.target.value as "READ_ONLY" | "FULL")
                }
                className="h-9 rounded-md border border-neutral-200 px-2 text-sm"
              >
                <option value="READ_ONLY">READ_ONLY</option>
                <option value="FULL">FULL</option>
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleImpersonate()}
                className="h-9 rounded-md border border-neutral-200 px-3 text-sm font-medium hover:bg-neutral-100"
              >
                Log in as Customer
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <div className="rounded-xl border border-neutral-200 bg-white p-5">
          <h2 className="mb-3 font-semibold text-neutral-900">
            Platform Invoices
          </h2>
          {detail.platformInvoices.length === 0 ? (
            <p className="text-sm text-neutral-500">No invoices yet.</p>
          ) : (
            <ul className="space-y-1.5 text-sm">
              {detail.platformInvoices.map((inv) => (
                <li key={inv.id} className="flex justify-between">
                  <span>{inv.number}</span>
                  <span>₹{(inv.totalPaise / 100).toFixed(2)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-neutral-200 bg-white p-5">
          <h2 className="mb-3 font-semibold text-neutral-900">
            Subscription Events
          </h2>
          {detail.subscriptionEvents.length === 0 ? (
            <p className="text-sm text-neutral-500">No webhook events yet.</p>
          ) : (
            <ul className="space-y-1.5 text-sm">
              {detail.subscriptionEvents.map((e) => (
                <li key={e.id} className="flex justify-between">
                  <span>{e.eventType}</span>
                  <span className="text-neutral-500">
                    {e.createdAt.slice(0, 10)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="space-y-2 border-t border-neutral-100 pt-3">
            <p className="text-xs font-medium text-neutral-600">
              Log in as Customer (30 min max, audit-logged)
            </p>
            <div className="flex gap-2">
              <input
                value={impReason}
                onChange={(e) => setImpReason(e.target.value)}
                placeholder="Support reason (required)"
                className="h-9 flex-1 rounded-md border border-neutral-200 px-2 text-sm"
              />
              <select
                value={impMode}
                onChange={(e) =>
                  setImpMode(e.target.value as "READ_ONLY" | "FULL")
                }
                className="h-9 rounded-md border border-neutral-200 px-2 text-sm"
              >
                <option value="READ_ONLY">READ_ONLY</option>
                <option value="FULL">FULL</option>
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleImpersonate()}
                className="h-9 rounded-md border border-neutral-200 px-3 text-sm font-medium hover:bg-neutral-100"
              >
                Log in as Customer
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-neutral-200 bg-white p-5">
        <h2 className="mb-3 font-semibold text-neutral-900">
          Activation Milestones
        </h2>
        {!detail.activationEvents || detail.activationEvents.length === 0 ? (
          <p className="text-sm text-neutral-500">No activation events recorded yet.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-4">
            {detail.activationEvents.map((ev) => (
              <div
                key={ev.id}
                className="rounded-lg border border-neutral-100 bg-neutral-50 p-3 text-sm"
              >
                <p className="font-medium text-neutral-900">{ev.eventType}</p>
                <p className="mt-1 text-xs text-neutral-500">
                  {new Date(ev.occurredAt).toLocaleString("en-IN")}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
