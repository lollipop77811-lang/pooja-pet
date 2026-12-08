import { IngredientsManager } from "@/components/inventory/ingredients-manager";
import { requireServerPermissions } from "@/lib/server-auth";

export default async function InventoryIngredientsPage() {
  const { me } = await requireServerPermissions(["stock.view", "stock.manage"]);

  return (
    <IngredientsManager
      outlets={me.outlets}
      canManage={me.permissions.includes("stock.manage")}
    />
  );
}
