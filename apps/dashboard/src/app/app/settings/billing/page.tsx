import { BillingSettingsManager } from "@/components/settings/billing-settings-manager";
import { requireServerPermissions } from "@/lib/server-auth";
import type { OutletRecord } from "@/lib/types";

export default async function BillingSettingsPage() {
  const { runner } = await requireServerPermissions(["settings.manage"]);
  const outletsRes = await runner.call<OutletRecord[]>(
    "/outlets",
    { method: "GET" },
    "Unable to load outlets."
  );

  const outlets = outletsRes.status === "ok" ? outletsRes.data : [];

  return <BillingSettingsManager initialOutlets={outlets} />;
}
