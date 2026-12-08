import { RecipesManager } from "@/components/inventory/recipes-manager";
import { requireServerPermissions } from "@/lib/server-auth";

export default async function InventoryRecipesPage() {
  const { me } = await requireServerPermissions(["menu.edit", "stock.manage"]);

  return (
    <RecipesManager
      outlets={me.outlets}
      canEdit={
        me.permissions.includes("menu.edit") ||
        me.permissions.includes("stock.manage")
      }
    />
  );
}
