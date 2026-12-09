"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Loader2, Search } from "lucide-react";
import type { PaginatedAdminTenantsResponse, TenantStatus } from "@/lib/types";

const STATUS_BADGE_CLASS: Record<TenantStatus, string> = {
  TRIAL: "bg-amber-50 text-amber-800 border-amber-200",
  TRIALING: "bg-amber-50 text-amber-800 border-amber-200",
  ACTIVE: "bg-emerald-50 text-emerald-800 border-emerald-200",
  PAST_DUE: "bg-orange-50 text-orange-800 border-orange-200",
  SUSPENDED: "bg-red-50 text-red-800 border-red-200",
  CANCELLED: "bg-neutral-100 text-neutral-700 border-neutral-300",
};

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toISOString().slice(0, 10);
}

export function TenantsTable({
  initialData,
}: {
  initialData: PaginatedAdminTenantsResponse;
}) {
  const router = useRouter();
  const [data, setData] = useState<PaginatedAdminTenantsResponse>(initialData);
  const [searchInput, setSearchInput] = useState("");
  const [activeSearch, setActiveSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadPage(page: number, search: string) {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(data.limit),
      });
      if (search.trim()) {
        params.set("search", search.trim());
      }

      const response = await fetch(`/api/admin/tenants?${params.toString()}`, {
        cache: "no-store",
      });
      if (response.status === 401) {
        router.replace("/login?expired=1");
        return;
      }
      if (!response.ok) {
        let message = "Could not load tenants.";
        try {
          const payload = (await response.json()) as { message?: unknown };
          if (typeof payload.message === "string" && payload.message.trim()) {
            message = payload.message;
          }
        } catch {
          // Keep fallback.
        }
        setError(message);
        return;
      }

      const nextData = (await response.json()) as PaginatedAdminTenantsResponse;
      setData(nextData);
      setActiveSearch(search.trim());
    } catch {
      setError("Network error while loading tenants.");
    } finally {
      setLoading(false);
    }
  }

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void loadPage(1, searchInput);
  }

  function handleClear() {
    setSearchInput("");
    void loadPage(1, "");
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-neutral-900">Tenants</h1>
          <p className="mt-1 text-sm text-neutral-500">
            Read-only directory across all registered restaurant businesses (
            {data.total} total).
          </p>
        </div>

        <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-neutral-400" />
            <input
              type="search"
              aria-label="Search tenants by name or phone"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Search name or phone..."
              className="h-9 w-64 rounded-lg border border-neutral-300 bg-white pr-3 pl-8 text-sm outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/15"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="inline-flex h-9 items-center rounded-lg bg-neutral-900 px-3.5 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-50"
          >
            {loading ? <Loader2 className="size-4 animate-spin" /> : "Search"}
          </button>

          {activeSearch ? (
            <button
              type="button"
              onClick={handleClear}
              disabled={loading}
              className="inline-flex h-9 items-center rounded-lg border border-neutral-300 bg-white px-3 text-sm font-medium text-neutral-700 hover:bg-neutral-100"
            >
              Clear
            </button>
          ) : null}
        </form>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {error}
        </div>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-xs">
        {data.items.length === 0 ? (
          <div className="p-8 text-center text-sm text-neutral-500">
            No tenants match your search.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-neutral-200 bg-neutral-50 text-xs font-medium text-neutral-600 uppercase">
                <tr>
                  <th className="px-4 py-3">Business name</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Plan</th>
                  <th className="px-4 py-3">Outlets</th>
                  <th className="px-4 py-3">Owner phone</th>
                  <th className="px-4 py-3">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {data.items.map((tenant) => (
                  <tr key={tenant.id} className="hover:bg-neutral-50/60">
                    <td className="px-4 py-3 font-medium text-neutral-900">
                      <Link
                        href={`/tenants/${tenant.id}`}
                        className="hover:underline"
                      >
                        {tenant.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${STATUS_BADGE_CLASS[tenant.status]}`}
                      >
                        {tenant.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-neutral-700">
                      {tenant.plan?.name ?? "—"}
                    </td>
                    <td className="px-4 py-3 text-neutral-700">
                      {tenant.outletCount}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-neutral-600">
                      {tenant.ownerPhone ?? "—"}
                    </td>
                    <td className="px-4 py-3 text-neutral-500">
                      {formatDate(tenant.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between text-sm text-neutral-600">
        <span>
          Page {data.page} of {data.totalPages}
        </span>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loading || data.page <= 1}
            onClick={() => void loadPage(data.page - 1, activeSearch)}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-neutral-300 bg-white px-3 text-sm font-medium text-neutral-700 hover:bg-neutral-100 disabled:opacity-40"
          >
            <ChevronLeft className="size-4" />
            Previous
          </button>

          <button
            type="button"
            disabled={loading || data.page >= data.totalPages}
            onClick={() => void loadPage(data.page + 1, activeSearch)}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-neutral-300 bg-white px-3 text-sm font-medium text-neutral-700 hover:bg-neutral-100 disabled:opacity-40"
          >
            Next
            <ChevronRight className="size-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
