import { TablesSettingsManager } from "@/components/settings/tables-settings-manager";
import { requireServerPermissions } from "@/lib/server-auth";
import type { OutletRecord } from "@/lib/types";

export default async function TablesSettingsPage() {
  const { runner } = await requireServerPermissions(["settings.manage"]);
  const outletsRes = await runner.call<OutletRecord[]>(
    "/outlets",
    { method: "GET" },
    "Unable to load outlets."
  );

  const outlets = outletsRes.status === "ok" ? outletsRes.data : [];

  return <TablesSettingsManager initialOutlets={outlets} />;
}
