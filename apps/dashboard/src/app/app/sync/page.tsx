import {
  SyncManager,
  type PosDeviceRow,
  type SyncReviewRow,
} from "@/components/sync/sync-manager";
import { PlaceholderPage } from "@/components/placeholder-page";
import { requireServerPermissions } from "@/lib/server-auth";

export default async function SyncPage() {
  const { me, runner } = await requireServerPermissions([
    "report.view",
    "settings.manage",
  ]);

  const initialOutlet = me.outlets[0];
  if (!initialOutlet) {
    return (
      <PlaceholderPage
        title="No Outlets Available"
        description="Create an outlet first to manage POS devices and offline sync."
      />
    );
  }

  const [devRes, revRes] = await Promise.all([
    runner.call<PosDeviceRow[]>(
      `/outlets/${initialOutlet.id}/pos-devices`,
      { method: "GET" },
      "Unable to load POS devices.",
    ),
    runner.call<SyncReviewRow[]>(
      `/sync/review?outletId=${initialOutlet.id}`,
      { method: "GET" },
      "Unable to load sync reviews.",
    ),
  ]);

  return (
    <SyncManager
      outlets={me.outlets}
      initialOutletId={initialOutlet.id}
      initialDevices={devRes.status === "ok" ? devRes.data : []}
      initialReviews={revRes.status === "ok" ? revRes.data : []}
      canManageDevices={me.permissions.includes("settings.manage")}
    />
  );
}
