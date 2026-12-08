import { PurchasesManager } from "@/components/inventory/purchases-manager";
import { requireServerPermissions } from "@/lib/server-auth";

export default async function InventoryPurchasesPage() {
  const { me } = await requireServerPermissions(["stock.view", "stock.manage"]);

  return (
    <PurchasesManager
      outlets={me.outlets}
      canManage={me.permissions.includes("stock.manage")}
    />
  );
}
