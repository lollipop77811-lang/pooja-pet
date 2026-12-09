"use client";

import { useCallback, useEffect, useState } from "react";
import { AdminShell } from "@/components/admin-shell";

interface AuditRow {
  id: string;
  action: string;
  targetType: string;
  targetId: string | null;
  targetTenantId: string | null;
  ipAddress: string | null;
  createdAt: string;
  admin: { id: string; email: string; role: string };
}

export default function AdminAuditLogsPage() {
  const [items, setItems] = useState<AuditRow[]>([]);
  const [actionFilter, setActionFilter] = useState("");
  const [tenantFilter, setTenantFilter] = useState("");

  const loadLogs = useCallback(async () => {
    const params = new URLSearchParams();
    if (actionFilter.trim()) params.set("action", actionFilter.trim());
    if (tenantFilter.trim()) params.set("tenantId", tenantFilter.trim());
    const res = await fetch(`/api/admin/audit-logs?${params.toString()}`, {
      cache: "no-store",
    });
    if (res.ok) {
      const json = (await res.json()) as { items: AuditRow[] };
      setItems(json.items ?? []);
    }
  }, [actionFilter, tenantFilter]);

  useEffect(() => {
    const t = setTimeout(() => void loadLogs(), 0);
    return () => clearTimeout(t);
  }, [loadLogs]);

  return (
    <AdminShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold text-neutral-900">
              Admin Audit Log
            </h1>
            <p className="mt-1 text-sm text-neutral-500">
              Immutable trail of all Super Admin actions (Rule 55).
            </p>
          </div>
          <div className="flex gap-2">
            <input
              placeholder="Filter action (e.g. TENANT_SUSPENDED)"
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              className="h-9 rounded-md border border-neutral-200 bg-white px-3 text-sm"
            />
            <input
              placeholder="Filter tenant UUID"
              value={tenantFilter}
              onChange={(e) => setTenantFilter(e.target.value)}
              className="h-9 rounded-md border border-neutral-200 bg-white px-3 text-sm"
            />
          </div>
        </div>

        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-xs uppercase text-neutral-600">
              <tr>
                <th className="px-4 py-3">Time (UTC)</th>
                <th className="px-4 py-3">Admin</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Target</th>
                <th className="px-4 py-3">IP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {items.map((row) => (
                <tr key={row.id}>
                  <td className="px-4 py-3 text-xs text-neutral-500">
                    {row.createdAt.slice(0, 19).replace("T", " ")}
                  </td>
                  <td className="px-4 py-3">
                    {row.admin.email} ({row.admin.role})
                  </td>
                  <td className="px-4 py-3 font-mono text-xs font-medium">
                    {row.action}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-neutral-600">
                    {row.targetType}:{row.targetId ?? "—"}
                  </td>
                  <td className="px-4 py-3 text-xs text-neutral-500">
                    {row.ipAddress ?? "—"}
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
