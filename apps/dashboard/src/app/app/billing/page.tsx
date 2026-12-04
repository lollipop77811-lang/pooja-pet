import { BillingConsole } from "@/components/billing/billing-console";
import { requireServerPermissions } from "@/lib/server-auth";
import type { OutletRecord } from "@/lib/types";

export default async function BillingPage() {
  const { me, runner } = await requireServerPermissions(["report.view"]);
  const outletsRes = await runner.call<OutletRecord[]>(
    "/outlets",
    { method: "GET" },
    "Unable to load outlets."
  );

  const outlets = outletsRes.status === "ok" ? outletsRes.data : [];

  return (
    <BillingConsole
      initialOutlets={outlets}
      permissions={me.permissions}
    />
  );
}
