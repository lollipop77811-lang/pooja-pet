import { StockCountsManager } from "@/components/inventory/counts-manager";
import { requireServerPermissions } from "@/lib/server-auth";

export default async function InventoryCountsPage() {
  const { me } = await requireServerPermissions(["stock.view", "stock.manage"]);

  return (
    <StockCountsManager
      outlets={me.outlets}
      canManage={me.permissions.includes("stock.manage")}
    />
  );
}
