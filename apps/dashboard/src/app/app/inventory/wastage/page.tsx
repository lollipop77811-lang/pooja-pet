import { WastageManager } from "@/components/inventory/wastage-manager";
import { requireServerPermissions } from "@/lib/server-auth";

export default async function InventoryWastagePage() {
  const { me } = await requireServerPermissions(["stock.view", "stock.manage"]);

  return (
    <WastageManager
      outlets={me.outlets}
      canManage={me.permissions.includes("stock.manage")}
    />
  );
}
