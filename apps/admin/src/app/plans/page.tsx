import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AdminShell } from "@/components/admin-shell";
import { PlansManager } from "@/components/plans-manager";
import { ADMIN_TOKEN_COOKIE, fetchAdminApi } from "@/lib/admin-auth";
import type { AdminPlanItem } from "@/lib/types";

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
            Create, edit, publish/hide plans, and sync them to Razorpay.
          </p>
        </div>

        {result.status === "error" ? (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {result.message}
          </div>
        ) : (
          <PlansManager initialPlans={result.data} />
        )}
      </div>
    </AdminShell>
  );
}
