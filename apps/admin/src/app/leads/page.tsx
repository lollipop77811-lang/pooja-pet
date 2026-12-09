import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AdminShell } from "@/components/admin-shell";
import {
  LeadsManager,
  type AdminLeadItem,
} from "@/components/leads-manager";
import { ADMIN_TOKEN_COOKIE, fetchAdminApi } from "@/lib/admin-auth";

interface AdminLeadsResponse {
  items: AdminLeadItem[];
  total: number;
}

export default async function AdminLeadsPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_TOKEN_COOKIE)?.value;

  const result = await fetchAdminApi<AdminLeadsResponse>(
    "/admin/leads?limit=100",
    token,
    "Unable to load leads."
  );

  if (result.status === "unauthorized") {
    redirect("/login?expired=1");
  }

  return (
    <AdminShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-neutral-900">Leads</h1>
          <p className="mt-1 text-sm text-neutral-500">
            Demo requests submitted from the public website.
          </p>
        </div>

        {result.status === "error" ? (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {result.message}
          </div>
        ) : (
          <LeadsManager initialItems={result.data.items} />
        )}
      </div>
    </AdminShell>
  );
}
