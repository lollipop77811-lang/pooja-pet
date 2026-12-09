"use client";

import { useState } from "react";

export type LeadStatus =
  | "NEW"
  | "CONTACTED"
  | "QUALIFIED"
  | "CONVERTED"
  | "ARCHIVED";

export interface AdminLeadItem {
  id: string;
  name: string;
  phone: string;
  businessName: string;
  city: string;
  businessType: string;
  outlets: number;
  preferredTime: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  status: LeadStatus;
  notes: string | null;
  createdAt: string;
}

const LEAD_STATUSES: LeadStatus[] = [
  "NEW",
  "CONTACTED",
  "QUALIFIED",
  "CONVERTED",
  "ARCHIVED",
];

export function LeadsManager({
  initialItems,
}: {
  initialItems: AdminLeadItem[];
}) {
  const [items, setItems] = useState<AdminLeadItem[]>(initialItems);
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const visible =
    statusFilter === "ALL"
      ? items
      : items.filter((item) => item.status === statusFilter);

  async function updateLead(
    id: string,
    patch: { status?: LeadStatus; notes?: string }
  ) {
    setSavingId(id);
    setError(null);
    try {
      const response = await fetch(`/api/admin/leads/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!response.ok) {
        setError("Could not update lead.");
        return;
      }
      const updated = (await response.json()) as AdminLeadItem;
      setItems((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...updated } : item))
      );
    } catch {
      setError("Network error while updating lead.");
    } finally {
      setSavingId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <label
            htmlFor="lead-status-filter"
            className="text-sm font-medium text-neutral-700"
          >
            Status
          </label>
          <select
            id="lead-status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-sm"
          >
            <option value="ALL">All ({items.length})</option>
            {LEAD_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        {error ? (
          <p className="text-sm text-red-600" role="alert">
            {error}
          </p>
        ) : null}
      </div>

      <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
        <table className="min-w-full divide-y divide-neutral-200 text-sm">
          <thead className="bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-neutral-500">
            <tr>
              <th className="px-4 py-3">Business</th>
              <th className="px-4 py-3">Contact</th>
              <th className="px-4 py-3">Type / Outlets</th>
              <th className="px-4 py-3">Preferred Time</th>
              <th className="px-4 py-3">UTM</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Created</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {visible.length === 0 ? (
              <tr>
                <td
                  colSpan={7}
                  className="px-4 py-8 text-center text-neutral-500"
                >
                  No demo requests yet.
                </td>
              </tr>
            ) : (
              visible.map((lead) => (
                <tr key={lead.id} className="hover:bg-neutral-50">
                  <td className="px-4 py-3">
                    <div className="font-medium text-neutral-900">
                      {lead.businessName}
                    </div>
                    <div className="text-xs text-neutral-500">{lead.city}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-neutral-900">
                      {lead.name}
                    </div>
                    <div className="text-xs text-neutral-600">{lead.phone}</div>
                  </td>
                  <td className="px-4 py-3 text-neutral-700">
                    <div>{lead.businessType}</div>
                    <div className="text-xs text-neutral-500">
                      {lead.outlets} {lead.outlets === 1 ? "outlet" : "outlets"}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-neutral-700">
                    {lead.preferredTime || "—"}
                  </td>
                  <td className="px-4 py-3 text-xs text-neutral-500">
                    {[lead.utmSource, lead.utmMedium, lead.utmCampaign]
                      .filter(Boolean)
                      .join(" / ") || "Direct"}
                  </td>
                  <td className="px-4 py-3">
                    <select
                      aria-label={`Status for ${lead.businessName}`}
                      value={lead.status}
                      disabled={savingId === lead.id}
                      onChange={(e) =>
                        void updateLead(lead.id, {
                          status: e.target.value as LeadStatus,
                        })
                      }
                      className="rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs font-medium"
                    >
                      {LEAD_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-4 py-3 text-xs text-neutral-500">
                    {new Date(lead.createdAt).toLocaleDateString("en-IN", {
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                    })}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
