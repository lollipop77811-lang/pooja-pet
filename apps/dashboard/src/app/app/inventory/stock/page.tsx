import { StockManager } from "@/components/inventory/stock-manager";
import { requireServerPermissions } from "@/lib/server-auth";

export default async function InventoryStockPage() {
  const { me } = await requireServerPermissions(["stock.view", "stock.manage"]);

  return <StockManager outlets={me.outlets} />;
}
