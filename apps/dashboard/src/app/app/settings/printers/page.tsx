import { PrintersSettingsManager } from "@/components/settings/printers-settings-manager";
import { requireServerPermissions } from "@/lib/server-auth";
import type { OutletRecord } from "@/lib/types";

export default async function PrintersSettingsPage() {
  const { runner } = await requireServerPermissions(["settings.manage"]);
  const outletsRes = await runner.call<OutletRecord[]>(
    "/outlets",
    { method: "GET" },
    "Unable to load outlets."
  );

  const outlets = outletsRes.status === "ok" ? outletsRes.data : [];

  return <PrintersSettingsManager initialOutlets={outlets} />;
}
