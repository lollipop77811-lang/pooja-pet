import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AdminShell } from "@/components/admin-shell";
import { TenantDetailView } from "@/components/tenant-detail-view";
import { ADMIN_TOKEN_COOKIE, fetchAdminApi } from "@/lib/admin-auth";
import type { AdminPlanItem } from "@/lib/types";

export default async function AdminTenantDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_TOKEN_COOKIE)?.value;

  const [detailRes, plansRes] = await Promise.all([
    fetchAdminApi<Parameters<typeof TenantDetailView>[0]["initialDetail"]>(
      `/admin/tenants/${id}`,
      token,
      "Unable to load tenant details."
    ),
    fetchAdminApi<AdminPlanItem[]>("/admin/plans", token, "Unable to load plans."),
  ]);

  if (detailRes.status === "unauthorized" || plansRes.status === "unauthorized") {
    redirect("/login?expired=1");
  }

  return (
    <AdminShell>
      {detailRes.status === "error" ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {detailRes.message}
        </div>
      ) : (
        <TenantDetailView
          initialDetail={detailRes.data}
          plans={plansRes.status === "ok" ? plansRes.data : []}
        />
      )}
    </AdminShell>
  );
}
