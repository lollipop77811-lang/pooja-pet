import { AdjustmentsManager } from "@/components/inventory/adjustments-manager";
import { requireServerPermissions } from "@/lib/server-auth";

export default async function InventoryAdjustmentsPage() {
  const { me } = await requireServerPermissions(["stock.manage"]);

  return <AdjustmentsManager outlets={me.outlets} />;
}
