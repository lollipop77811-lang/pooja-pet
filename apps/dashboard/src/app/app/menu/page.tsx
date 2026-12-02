import Link from "next/link";
import { MenuItemsManager } from "@/components/menu/menu-items-manager";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { requireServerPermissions } from "@/lib/server-auth";
import type {
  AddonGroupRecord,
  MenuCategoryRecord,
  OutletAvailabilityResponse,
  OutletRecord,
  PaginatedItemsResponse,
  SalesChannelRecord,
  TaxRuleRecord,
} from "@/lib/types";

export default async function MenuItemsPage() {
  const { me, runner } = await requireServerPermissions([
    "menu.edit",
    "order.create",
    "item.toggle",
  ]);

  const activeOutlets = me.outlets.filter((o) => o.archivedAt === null);
  const firstOutletId = activeOutlets[0]?.id ?? null;
  const canFetchOutletDetails =
    me.permissions.includes("outlet.manage") ||
    me.permissions.includes("staff.manage");

  const [
    categoriesResult,
    taxRulesResult,
    channelsResult,
    itemsResult,
    addonGroupsResult,
    availabilityResult,
    outletsDetailResult,
  ] = await Promise.all([
    runner.call<MenuCategoryRecord[]>(
      "/categories",
      { method: "GET" },
      "Unable to load categories."
    ),
    runner.call<TaxRuleRecord[]>(
      "/tax-rules",
      { method: "GET" },
      "Unable to load tax rules."
    ),
    runner.call<SalesChannelRecord[]>(
      "/sales-channels",
      { method: "GET" },
      "Unable to load sales channels."
    ),
    runner.call<PaginatedItemsResponse>(
      "/items?includeArchived=true&limit=100",
      { method: "GET" },
      "Unable to load menu items."
    ),
    me.permissions.includes("menu.edit") || me.permissions.includes("order.create")
      ? runner.call<AddonGroupRecord[]>(
          "/addon-groups",
          { method: "GET" },
          "Unable to load add-on groups."
        )
      : Promise.resolve({ status: "ok" as const, data: [] as AddonGroupRecord[] }),
    firstOutletId
      ? runner.call<OutletAvailabilityResponse>(
          `/outlets/${firstOutletId}/availability`,
          { method: "GET" },
          "Unable to load outlet availability."
        )
      : Promise.resolve({
          status: "ok" as const,
          data: { outletId: "", unavailableItemIds: [] },
        }),
    canFetchOutletDetails
      ? runner.call<OutletRecord[]>(
          "/outlets",
          { method: "GET" },
          "Unable to load outlet settings."
        )
      : Promise.resolve({ status: "ok" as const, data: [] as OutletRecord[] }),
  ]);

  if (
    categoriesResult.status !== "ok" ||
    taxRulesResult.status !== "ok" ||
    channelsResult.status !== "ok" ||
    itemsResult.status !== "ok"
  ) {
    const firstError =
      categoriesResult.status === "error"
        ? categoriesResult.message
        : taxRulesResult.status === "error"
          ? taxRulesResult.message
          : channelsResult.status === "error"
            ? channelsResult.message
            : itemsResult.status === "error"
              ? itemsResult.message
              : "Please sign in again.";

    return (
      <div className="mx-auto max-w-4xl">
        <Card>
          <CardHeader>
            <CardTitle>Unable to load menu</CardTitle>
            <CardDescription>{firstError}</CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/app/menu">
              <Button type="button">Try again</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  const outletInclusiveMap: Record<string, boolean> = {};
  if (outletsDetailResult.status === "ok") {
    for (const o of outletsDetailResult.data) {
      outletInclusiveMap[o.id] =
        o.settings?.pricesIncludeGst === true ||
        o.settings?.taxInclusive === true;
    }
  }

  const initialUnavailableIds =
    availabilityResult.status === "ok"
      ? availabilityResult.data.unavailableItemIds
      : [];

  return (
    <MenuItemsManager
      initialCategories={categoriesResult.data}
      initialTaxRules={taxRulesResult.data}
      initialSalesChannels={channelsResult.data}
      initialItems={itemsResult.data.items}
      initialAddonGroups={
        addonGroupsResult.status === "ok" ? addonGroupsResult.data : []
      }
      outlets={activeOutlets}
      initialOutletId={firstOutletId}
      initialUnavailableItemIds={initialUnavailableIds}
      outletInclusiveMap={outletInclusiveMap}
      permissions={me.permissions}
    />
  );
}
