"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { AdminPlanItem } from "@/lib/types";

function formatModules(modules: unknown): string {
  if (Array.isArray(modules)) {
    return modules.filter((m): m is string => typeof m === "string").join(", ");
  }
  return "";
}

export function PlansManager({
  initialPlans,
}: {
  initialPlans: AdminPlanItem[];
}) {
  const router = useRouter();
  const [plans, setPlans] = useState(initialPlans);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [priceRupees, setPriceRupees] = useState("999");
  const [maxOutlets, setMaxOutlets] = useState("5");
  const [maxUsersPerOutlet, setMaxUsersPerOutlet] = useState("15");
  const [modulesCsv, setModulesCsv] = useState("orders,kds,inventory,payroll,reports");
  const [isPublic, setIsPublic] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function reloadPlans() {
    const res = await fetch("/api/admin/plans", { cache: "no-store" });
    if (res.ok) {
      setPlans((await res.json()) as AdminPlanItem[]);
    }
    router.refresh();
  }

  async function handleCreatePlan(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/plans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: code.trim(),
          name: name.trim(),
          pricePerOutletPaise: Math.round((Number(priceRupees) || 0) * 100),
          maxOutlets: Number(maxOutlets) || 1,
          maxUsersPerOutlet: Number(maxUsersPerOutlet) || 10,
          modules: modulesCsv
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          isPublic,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to create plan");
        return;
      }
      setCode("");
      setName("");
      setMessage("Plan created.");
      await reloadPlans();
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncRazorpay(planId: string) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/plans/${planId}/sync-razorpay`, {
        method: "POST",
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to sync plan to Razorpay");
        return;
      }
      setMessage("Plan synced to Razorpay.");
      await reloadPlans();
    } finally {
      setBusy(false);
    }
  }

  async function handleTogglePublic(plan: AdminPlanItem) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/plans/${plan.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isPublic: !(plan.isPublic ?? true) }),
      });
      if (res.ok) {
        await reloadPlans();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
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

      <form
        onSubmit={(e) => void handleCreatePlan(e)}
        className="rounded-xl border border-neutral-200 bg-white p-5 space-y-4"
      >
        <h2 className="font-semibold text-neutral-900">Create Plan</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <input
            placeholder="Code (e.g. pro)"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="h-9 rounded-md border border-neutral-200 px-3 text-sm"
            required
          />
          <input
            placeholder="Name (e.g. Pro)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="h-9 rounded-md border border-neutral-200 px-3 text-sm"
            required
          />
          <input
            type="number"
            placeholder="Price / outlet (Rs)"
            value={priceRupees}
            onChange={(e) => setPriceRupees(e.target.value)}
            className="h-9 rounded-md border border-neutral-200 px-3 text-sm"
            required
          />
          <input
            type="number"
            placeholder="Max outlets"
            value={maxOutlets}
            onChange={(e) => setMaxOutlets(e.target.value)}
            className="h-9 rounded-md border border-neutral-200 px-3 text-sm"
            required
          />
          <input
            type="number"
            placeholder="Max users/outlet"
            value={maxUsersPerOutlet}
            onChange={(e) => setMaxUsersPerOutlet(e.target.value)}
            className="h-9 rounded-md border border-neutral-200 px-3 text-sm"
            required
          />
          <input
            placeholder="Modules (comma-separated)"
            value={modulesCsv}
            onChange={(e) => setModulesCsv(e.target.value)}
            className="h-9 rounded-md border border-neutral-200 px-3 text-sm"
          />
        </div>
        <div className="flex items-center justify-between">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={isPublic}
              onChange={(e) => setIsPublic(e.target.checked)}
            />
            Publicly visible
          </label>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
          >
            Create Plan
          </button>
        </div>
      </form>

      <div className="grid gap-4 md:grid-cols-3">
        {plans.map((plan) => {
          const price = plan.pricePerOutletPaise ?? plan.priceMonthlyPaise;
          return (
            <div
              key={plan.id}
              className="flex flex-col justify-between rounded-xl border border-neutral-200 bg-white p-5 shadow-xs space-y-4"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-semibold text-neutral-900">
                    {plan.name}
                  </h3>
                  <span className="rounded-md border border-neutral-200 bg-neutral-50 px-2 py-0.5 font-mono text-xs">
                    {plan.code}
                  </span>
                </div>
                <p className="text-2xl font-bold">
                  {price === 0 ? "Free" : `₹${Math.round(price / 100)}/outlet`}
                </p>
                <p className="text-xs text-neutral-500">
                  Max outlets: {plan.maxOutlets} · Users/outlet:{" "}
                  {plan.maxUsersPerOutlet ?? plan.maxUsers} ·{" "}
                  {plan.isPublic === false ? "Hidden" : "Public"}
                </p>
                <p className="text-xs text-neutral-700">
                  Modules: {formatModules(plan.modules) || "Standard"}
                </p>
                <p className="text-xs text-neutral-500 font-mono">
                  Razorpay: {plan.razorpayPlanId ?? "Not synced"}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleTogglePublic(plan)}
                  className="flex-1 rounded-md border border-neutral-200 px-2.5 py-1.5 text-xs font-medium hover:bg-neutral-100"
                >
                  {plan.isPublic === false ? "Make Public" : "Hide"}
                </button>
                <button
                  type="button"
                  disabled={busy || price === 0}
                  onClick={() => void handleSyncRazorpay(plan.id)}
                  className="flex-1 rounded-md bg-neutral-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50"
                >
                  Sync Razorpay
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
