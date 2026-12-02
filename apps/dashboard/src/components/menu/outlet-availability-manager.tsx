"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Search,
  ToggleLeft,
  ToggleRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { readApiClientError } from "@/lib/client-error";
import type {
  MenuCategoryRecord,
  MenuItemRecord,
  OutletAvailabilityResponse,
  OutletSummary,
} from "@/lib/types";
import { cn } from "@/lib/utils";

interface OutletAvailabilityManagerProps {
  categories: MenuCategoryRecord[];
  items: MenuItemRecord[];
  outlets: OutletSummary[];
  initialOutletId: string | null;
  initialUnavailableItemIds: string[];
}

export function OutletAvailabilityManager({
  categories,
  items,
  outlets,
  initialOutletId,
  initialUnavailableItemIds,
}: OutletAvailabilityManagerProps) {
  const [selectedOutletId, setSelectedOutletId] = useState<string>(
    initialOutletId ?? ""
  );
  const [unavailableIds, setUnavailableIds] = useState<Set<string>>(
    () => new Set(initialUnavailableItemIds)
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [unavailableOnly, setUnavailableOnly] = useState(false);
  const [isLoadingOutlet, setIsLoadingOutlet] = useState(false);
  const [togglingItemId, setTogglingItemId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const groupedByCategory = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const groups: Array<{
      category: MenuCategoryRecord;
      items: MenuItemRecord[];
    }> = [];

    for (const category of categories) {
      const catItems = items.filter((item) => {
        if (item.categoryId !== category.id) return false;
        if (unavailableOnly && !unavailableIds.has(item.id)) return false;
        if (query && !item.name.toLowerCase().includes(query)) return false;
        return true;
      });
      if (catItems.length > 0) {
        groups.push({ category, items: catItems });
      }
    }
    return groups;
  }, [categories, items, searchQuery, unavailableOnly, unavailableIds]);

  async function handleOutletChange(nextOutletId: string) {
    setSelectedOutletId(nextOutletId);
    setError(null);
    setNotice(null);
    if (!nextOutletId) {
      setUnavailableIds(new Set());
      return;
    }

    setIsLoadingOutlet(true);
    try {
      const response = await fetch(
        `/api/menu/outlets/${nextOutletId}/availability`,
        { cache: "no-store" }
      );
      if (!response.ok) {
        setError(
          await readApiClientError(
            response,
            "Unable to load outlet availability."
          )
        );
        return;
      }
      const data = (await response.json()) as OutletAvailabilityResponse;
      setUnavailableIds(new Set(data.unavailableItemIds));
    } catch {
      setError("Unable to reach the server. Please try again.");
    } finally {
      setIsLoadingOutlet(false);
    }
  }

  async function handleToggle(item: MenuItemRecord) {
    if (!selectedOutletId) return;
    const isCurrentlyAvailable = !unavailableIds.has(item.id);
    const nextAvailable = !isCurrentlyAvailable;

    setTogglingItemId(item.id);
    setError(null);
    setNotice(null);

    try {
      const response = await fetch(`/api/menu/items/${item.id}/availability`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          outletId: selectedOutletId,
          isAvailable: nextAvailable,
        }),
      });
      if (!response.ok) {
        setError(
          await readApiClientError(
            response,
            "Could not update item availability."
          )
        );
        return;
      }

      setUnavailableIds((prev) => {
        const next = new Set(prev);
        if (nextAvailable) {
          next.delete(item.id);
        } else {
          next.add(item.id);
        }
        return next;
      });
      setNotice(
        `"${item.name}" is now ${nextAvailable ? "In stock" : "Out of stock"}.`
      );
    } catch {
      setError("Unable to reach the server. Please try again.");
    } finally {
      setTogglingItemId(null);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Stock & availability
          </h1>
          <p className="text-sm text-muted-foreground">
            Tap an item toggle to mark it out of stock or back in stock for the
            selected outlet.
          </p>
        </div>

        {outlets.length > 0 && (
          <div className="flex items-center gap-2">
            <Label
              htmlFor="availability-outlet-switcher"
              className="text-xs text-muted-foreground"
            >
              Outlet
            </Label>
            <select
              id="availability-outlet-switcher"
              value={selectedOutletId}
              onChange={(e) => void handleOutletChange(e.target.value)}
              disabled={isLoadingOutlet}
              className="h-11 rounded-md border border-input bg-background px-3 text-sm font-medium"
            >
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300"
        >
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      <Card>
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-3.5 left-3 size-4 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search items..."
              aria-label="Search items"
              className="h-11 pl-9 text-base"
            />
          </div>
          <Button
            type="button"
            variant={unavailableOnly ? "default" : "outline"}
            onClick={() => setUnavailableOnly((prev) => !prev)}
            className="h-11 px-4"
          >
            Unavailable ({unavailableIds.size})
          </Button>
        </CardContent>
      </Card>

      {!selectedOutletId ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            No outlets are assigned to your account.
          </CardContent>
        </Card>
      ) : groupedByCategory.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center">
            <p className="text-sm font-medium">No matching items</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {unavailableOnly
                ? "All items are currently in stock for this outlet."
                : "Try clearing your search filter."}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {groupedByCategory.map(({ category, items: catItems }) => (
            <Card key={category.id}>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">{category.name}</CardTitle>
              </CardHeader>
              <CardContent className="divide-y p-0">
                {catItems.map((item) => {
                  const isAvailable = !unavailableIds.has(item.id);
                  const isBusy = togglingItemId === item.id;

                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-4 px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-base font-medium">
                          {item.name}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {item.variants.length}{" "}
                          {item.variants.length === 1 ? "variant" : "variants"}
                        </p>
                      </div>

                      <Button
                        type="button"
                        size="lg"
                        variant={isAvailable ? "secondary" : "destructive"}
                        disabled={isBusy || isLoadingOutlet}
                        aria-pressed={isAvailable}
                        aria-label={`Toggle ${item.name} availability`}
                        onClick={() => void handleToggle(item)}
                        className={cn(
                          "min-h-11 min-w-36 justify-center gap-2 font-semibold"
                        )}
                      >
                        {isBusy ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : isAvailable ? (
                          <ToggleRight className="size-5 text-emerald-600" />
                        ) : (
                          <ToggleLeft className="size-5" />
                        )}
                        {isAvailable ? "In stock" : "Out of stock"}
                      </Button>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
