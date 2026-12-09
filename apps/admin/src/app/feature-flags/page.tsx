"use client";

import { useCallback, useEffect, useState } from "react";
import { AdminShell } from "@/components/admin-shell";

interface FeatureFlagRow {
  id: string;
  module: string;
  targetTenantId: string | null;
  businessType: string | null;
  enabled: boolean;
  createdAt: string;
}

export default function AdminFeatureFlagsPage() {
  const [flags, setFlags] = useState<FeatureFlagRow[]>([]);
  const [moduleName, setModuleName] = useState("payroll");
  const [targetTenantId, setTargetTenantId] = useState("");
  const [businessType, setBusinessType] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadFlags = useCallback(async () => {
    const res = await fetch("/api/admin/feature-flags", { cache: "no-store" });
    if (res.ok) {
      setFlags((await res.json()) as FeatureFlagRow[]);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void loadFlags(), 0);
    return () => clearTimeout(t);
  }, [loadFlags]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/admin/feature-flags", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        module: moduleName.trim(),
        ...(targetTenantId.trim() ? { targetTenantId: targetTenantId.trim() } : {}),
        ...(businessType ? { businessType } : {}),
        enabled,
      }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { message?: string };
      setError(err.message ?? "Failed to create feature flag");
      return;
    }
    setTargetTenantId("");
    await loadFlags();
  }

  async function handleDelete(id: string) {
    await fetch(`/api/admin/feature-flags/${id}`, { method: "DELETE" });
    await loadFlags();
  }

  return (
    <AdminShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-neutral-900">
            Feature Flags
          </h1>
          <p className="mt-1 text-sm text-neutral-500">
            Override plan modules per tenant or per business type.
          </p>
        </div>

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
            {error}
          </div>
        )}

        <form
          onSubmit={(e) => void handleCreate(e)}
          className="rounded-xl border border-neutral-200 bg-white p-5 flex flex-wrap items-end gap-3"
        >
          <div>
            <label className="block text-xs text-neutral-500 mb-1">Module</label>
            <input
              value={moduleName}
              onChange={(e) => setModuleName(e.target.value)}
              className="h-9 rounded-md border border-neutral-200 px-3 text-sm"
              required
            />
          </div>
          <div>
            <label className="block text-xs text-neutral-500 mb-1">
              Tenant ID (optional)
            </label>
            <input
              placeholder="UUID"
              value={targetTenantId}
              onChange={(e) => setTargetTenantId(e.target.value)}
              className="h-9 w-64 rounded-md border border-neutral-200 px-3 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-neutral-500 mb-1">
              Business Type (optional)
            </label>
            <select
              value={businessType}
              onChange={(e) => setBusinessType(e.target.value)}
              className="h-9 rounded-md border border-neutral-200 px-3 text-sm"
            >
              <option value="">None</option>
              <option value="CLOUD_KITCHEN">CLOUD_KITCHEN</option>
              <option value="RESTAURANT">RESTAURANT</option>
              <option value="HYBRID">HYBRID</option>
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm h-9">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            Enabled
          </label>
          <button
            type="submit"
            className="h-9 rounded-md bg-neutral-900 px-4 text-sm font-medium text-white hover:bg-neutral-800"
          >
            Add Override
          </button>
        </form>

        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-xs uppercase text-neutral-600">
              <tr>
                <th className="px-4 py-3">Module</th>
                <th className="px-4 py-3">Target</th>
                <th className="px-4 py-3">State</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {flags.map((f) => (
                <tr key={f.id}>
                  <td className="px-4 py-3 font-medium">{f.module}</td>
                  <td className="px-4 py-3 font-mono text-xs">
                    {f.targetTenantId ?? f.businessType ?? "—"}
                  </td>
                  <td className="px-4 py-3">
                    {f.enabled ? "Enabled" : "Disabled"}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => void handleDelete(f.id)}
                      className="text-xs text-red-600 hover:underline"
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AdminShell>
  );
}
