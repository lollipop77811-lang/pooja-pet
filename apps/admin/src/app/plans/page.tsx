import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AdminShell } from "@/components/admin-shell";
import { ADMIN_TOKEN_COOKIE, fetchAdminApi } from "@/lib/admin-auth";
import type { AdminPlanItem } from "@/lib/types";

function formatMonthlyRupees(paise: number): string {
  if (paise === 0) {
    return "Free";
  }
  const rupees = Math.round(paise / 100);
  return `₹${rupees.toLocaleString("en-IN")}/mo`;
}

function formatModules(modules: unknown): string {
  if (Array.isArray(modules)) {
    const items = modules.filter((m): m is string => typeof m === "string");
    return items.length > 0 ? items.join(", ") : "Standard";
  }
  if (modules && typeof modules === "object") {
    const keys = Object.entries(modules as Record<string, unknown>)
      .filter(([, enabled]) => Boolean(enabled))
      .map(([key]) => key);
    return keys.length > 0 ? keys.join(", ") : "Standard";
  }
  return "Standard";
}

export default async function AdminPlansPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_TOKEN_COOKIE)?.value;

  const result = await fetchAdminApi<AdminPlanItem[]>(
    "/admin/plans",
    token,
    "Unable to load plans."
  );

  if (result.status === "unauthorized") {
    redirect("/login?expired=1");
  }

  return (
    <AdminShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-neutral-900">Plans</h1>
          <p className="mt-1 text-sm text-neutral-500">
            Read-only catalog of available subscription tiers and limits.
          </p>
        </div>

        {result.status === "error" ? (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {result.message}
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-3">
            {result.data.map((plan) => (
              <div
                key={plan.id}
                className="flex flex-col justify-between rounded-xl border border-neutral-200 bg-white p-5 shadow-xs"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-lg font-semibold text-neutral-900">
                      {plan.name}
                    </h2>
                    <span className="rounded-md border border-neutral-200 bg-neutral-50 px-2 py-0.5 font-mono text-xs text-neutral-600">
                      {plan.code}
                    </span>
                  </div>

                  <p className="text-2xl font-bold text-neutral-900">
                    {formatMonthlyRupees(plan.priceMonthlyPaise)}
                  </p>

                  <dl className="space-y-1.5 border-t border-neutral-100 pt-3 text-sm">
                    <div className="flex justify-between">
                      <dt className="text-neutral-500">Max outlets</dt>
                      <dd className="font-medium text-neutral-900">
                        {plan.maxOutlets}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-neutral-500">Max users</dt>
                      <dd className="font-medium text-neutral-900">
                        {plan.maxUsers}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="shrink-0 text-neutral-500">Modules</dt>
                      <dd className="text-right text-neutral-700">
                        {formatModules(plan.modules)}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </AdminShell>
  );
}
