import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AdminShell } from "@/components/admin-shell";
import { TenantsTable } from "@/components/tenants-table";
import { ADMIN_TOKEN_COOKIE, fetchAdminApi } from "@/lib/admin-auth";
import type { PaginatedAdminTenantsResponse } from "@/lib/types";

export default async function AdminTenantsPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_TOKEN_COOKIE)?.value;

  const result = await fetchAdminApi<PaginatedAdminTenantsResponse>(
    "/admin/tenants?page=1&limit=20",
    token,
    "Unable to load tenants."
  );

  if (result.status === "unauthorized") {
    redirect("/login?expired=1");
  }

  return (
    <AdminShell>
      {result.status === "error" ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {result.message}
        </div>
      ) : (
        <TenantsTable initialData={result.data} />
      )}
    </AdminShell>
  );
}
