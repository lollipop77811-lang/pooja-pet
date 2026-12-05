import { KitchenSettingsManager } from "@/components/settings/kitchen-settings-manager";
import { requireServerPermissions } from "@/lib/server-auth";
import type {
  MenuCategoryRecord,
  OutletRecord,
  PaginatedItemsResponse,
} from "@/lib/types";

export default async function KitchenSettingsPage() {
  const { runner } = await requireServerPermissions(["settings.manage"]);

  const [outletsRes, categoriesRes, itemsRes] = await Promise.all([
    runner.call<OutletRecord[]>(
      "/outlets",
      { method: "GET" },
      "Unable to load outlets."
    ),
    runner.call<MenuCategoryRecord[]>(
      "/categories",
      { method: "GET" },
      "Unable to load menu categories."
    ),
    runner.call<PaginatedItemsResponse>(
      "/items?limit=100",
      { method: "GET" },
      "Unable to load menu items."
    ),
  ]);

  const outlets = outletsRes.status === "ok" ? outletsRes.data : [];
  const categories = categoriesRes.status === "ok" ? categoriesRes.data : [];
  const items = itemsRes.status === "ok" ? itemsRes.data.items : [];

  return (
    <KitchenSettingsManager
      initialOutlets={outlets}
      initialCategories={categories}
      initialItems={items}
    />
  );
}
