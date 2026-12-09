import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AdminShell } from "@/components/admin-shell";
import { ADMIN_TOKEN_COOKIE, fetchAdminApi } from "@/lib/admin-auth";

interface PlatformDashboardData {
  totalTenants: number;
  activePaidTenants: number;
  trialTenants: number;
  activeOutlets: number;
  mrrPaise: number;
  trialToPaidConversionPercent: number;
  churnedThisMonth: number;
  failedPayments: number;
  signupsPerWeek: Array<{ weekStart: string; count: number }>;
  activationFunnel?: {
    signup: number;
    wizardFinished: number;
    firstBill: number;
    firstDayClosed: number;
  };
}

function formatRupees(paise: number): string {
  return `₹${Math.round(paise / 100).toLocaleString("en-IN")}`;
}

export default async function AdminDashboardPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_TOKEN_COOKIE)?.value;

  const result = await fetchAdminApi<PlatformDashboardData>(
    "/admin/dashboard",
    token,
    "Unable to load platform dashboard."
  );

  if (result.status === "unauthorized") {
    redirect("/login?expired=1");
  }

  return (
    <AdminShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-neutral-900">
            Platform Dashboard
          </h1>
          <p className="mt-1 text-sm text-neutral-500">
            SaaS growth, MRR, active outlets, conversion, and payment health.
          </p>
        </div>

        {result.status === "error" ? (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {result.message}
          </div>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-xl border border-neutral-200 bg-white p-5">
                <p className="text-xs font-medium text-neutral-500">
                  Monthly Recurring Revenue (MRR)
                </p>
                <p className="mt-2 text-2xl font-bold text-neutral-900">
                  {formatRupees(result.data.mrrPaise)}
                </p>
              </div>
              <div className="rounded-xl border border-neutral-200 bg-white p-5">
                <p className="text-xs font-medium text-neutral-500">
                  Active Outlets
                </p>
                <p className="mt-2 text-2xl font-bold text-neutral-900">
                  {result.data.activeOutlets}
                </p>
              </div>
              <div className="rounded-xl border border-neutral-200 bg-white p-5">
                <p className="text-xs font-medium text-neutral-500">
                  Trial-to-Paid Conversion
                </p>
                <p className="mt-2 text-2xl font-bold text-neutral-900">
                  {result.data.trialToPaidConversionPercent}%
                </p>
              </div>
              <div className="rounded-xl border border-neutral-200 bg-white p-5">
                <p className="text-xs font-medium text-neutral-500">
                  Active Paid / Trial Tenants
                </p>
                <p className="mt-2 text-2xl font-bold text-neutral-900">
                  {result.data.activePaidTenants} / {result.data.trialTenants}
                </p>
              </div>
              <div className="rounded-xl border border-neutral-200 bg-white p-5">
                <p className="text-xs font-medium text-neutral-500">
                  Churned This Month
                </p>
                <p className="mt-2 text-2xl font-bold text-neutral-900">
                  {result.data.churnedThisMonth}
                </p>
              </div>
              <div className="rounded-xl border border-neutral-200 bg-white p-5">
                <p className="text-xs font-medium text-neutral-500">
                  Failed Payments
                </p>
                <p className="mt-2 text-2xl font-bold text-red-600">
                  {result.data.failedPayments}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200 bg-white p-5">
              <h2 className="text-base font-semibold text-neutral-900">
                Signups per Week (Last 8 Weeks)
              </h2>
              {result.data.signupsPerWeek.length === 0 ? (
                <p className="mt-3 text-sm text-neutral-500">No recent signups.</p>
              ) : (
                <div className="mt-3 grid gap-2 sm:grid-cols-4">
                  {result.data.signupsPerWeek.map((w) => (
                    <div
                      key={w.weekStart}
                      className="rounded-lg border border-neutral-100 bg-neutral-50 px-3 py-2 text-sm"
                    >
                      <p className="text-xs text-neutral-500">Week of {w.weekStart}</p>
                      <p className="font-semibold text-neutral-900">{w.count} signups</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {result.data.activationFunnel ? (
              <div className="rounded-xl border border-neutral-200 bg-white p-5">
                <h2 className="text-base font-semibold text-neutral-900">
                  Activation Funnel
                </h2>
                <div className="mt-3 grid gap-3 sm:grid-cols-4">
                  <div className="rounded-lg border border-neutral-100 bg-neutral-50 p-3">
                    <p className="text-xs text-neutral-500">1. Signup</p>
                    <p className="mt-1 text-xl font-bold text-neutral-900">
                      {result.data.activationFunnel.signup}
                    </p>
                  </div>
                  <div className="rounded-lg border border-neutral-100 bg-neutral-50 p-3">
                    <p className="text-xs text-neutral-500">2. Wizard Finished</p>
                    <p className="mt-1 text-xl font-bold text-neutral-900">
                      {result.data.activationFunnel.wizardFinished}
                    </p>
                  </div>
                  <div className="rounded-lg border border-neutral-100 bg-neutral-50 p-3">
                    <p className="text-xs text-neutral-500">3. First Bill</p>
                    <p className="mt-1 text-xl font-bold text-neutral-900">
                      {result.data.activationFunnel.firstBill}
                    </p>
                  </div>
                  <div className="rounded-lg border border-neutral-100 bg-neutral-50 p-3">
                    <p className="text-xs text-neutral-500">4. First Day Closed</p>
                    <p className="mt-1 text-xl font-bold text-neutral-900">
                      {result.data.activationFunnel.firstDayClosed}
                    </p>
                  </div>
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
    </AdminShell>
  );
}
