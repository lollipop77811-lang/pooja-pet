import Link from "next/link";
import { OutletAvailabilityManager } from "@/components/menu/outlet-availability-manager";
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
  MenuCategoryRecord,
  OutletAvailabilityResponse,
  PaginatedItemsResponse,
} from "@/lib/types";

export default async function OutletAvailabilityPage() {
  const { me, runner } = await requireServerPermissions([
    "menu.edit",
    "item.toggle",
  ]);

  const activeOutlets = me.outlets.filter((o) => o.archivedAt === null);
  const firstOutletId = activeOutlets[0]?.id ?? null;

  const [categoriesResult, itemsResult, availabilityResult] = await Promise.all([
    runner.call<MenuCategoryRecord[]>(
      "/categories",
      { method: "GET" },
      "Unable to load categories."
    ),
    runner.call<PaginatedItemsResponse>(
      "/items?limit=100",
      { method: "GET" },
      "Unable to load menu items."
    ),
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
  ]);

  if (categoriesResult.status !== "ok" || itemsResult.status !== "ok") {
    const firstError =
      categoriesResult.status === "error"
        ? categoriesResult.message
        : itemsResult.status === "error"
          ? itemsResult.message
          : "Please sign in again.";

    return (
      <div className="mx-auto max-w-4xl">
        <Card>
          <CardHeader>
            <CardTitle>Unable to load stock availability</CardTitle>
            <CardDescription>{firstError}</CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/app/menu/availability">
              <Button type="button">Try again</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <OutletAvailabilityManager
      categories={categoriesResult.data}
      items={itemsResult.data.items}
      outlets={activeOutlets}
      initialOutletId={firstOutletId}
      initialUnavailableItemIds={
        availabilityResult.status === "ok"
          ? availabilityResult.data.unavailableItemIds
          : []
      }
    />
  );
}
