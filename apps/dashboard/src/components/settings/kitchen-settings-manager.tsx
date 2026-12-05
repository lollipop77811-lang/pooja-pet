"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, ChefHat, Printer } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { readApiClientError } from "@/lib/client-error";
import type {
  MenuCategoryRecord,
  MenuItemRecord,
  OutletRecord,
} from "@/lib/types";

interface StationPrinterLink {
  id: string;
  printerId: string;
  printer: {
    id: string;
    name: string;
    role: "RECEIPT" | "KOT";
    connection: string;
    paperWidth: number;
  };
}

interface KitchenStationRecord {
  id: string;
  outletId: string;
  name: string;
  isDefault: boolean;
  sortOrder: number;
  archivedAt: string | null;
  printers?: StationPrinterLink[];
}

interface StationRouteRecord {
  id: string;
  outletId: string;
  stationId: string;
  categoryId: string | null;
  itemId: string | null;
}

interface PrinterRecord {
  id: string;
  outletId: string;
  name: string;
  role: "RECEIPT" | "KOT";
  connection: "LAN" | "AGENT_USB" | "BROWSER";
  host: string | null;
  port: number;
  paperWidth: number;
  isDefault: boolean;
}

function readKitchenOptions(outlet: OutletRecord | null) {
  const s = (outlet?.settings ?? {}) as Record<string, unknown>;
  const defaultKotMode =
    outlet?.businessType === "CLOUD_KITCHEN" ? "AUTO_ON_SAVE" : "MANUAL";
  const kotMode =
    s.kotMode === "AUTO_ON_SAVE" || s.kotMode === "MANUAL"
      ? s.kotMode
      : defaultKotMode;
  const autoSendOnlineOrders =
    typeof s.autoSendOnlineOrders === "boolean" ? s.autoSendOnlineOrders : true;
  const kdsWarnMinutes =
    typeof s.kdsWarnMinutes === "number" && s.kdsWarnMinutes > 0
      ? s.kdsWarnMinutes
      : 10;
  const kdsLateMinutes =
    typeof s.kdsLateMinutes === "number" && s.kdsLateMinutes > 0
      ? s.kdsLateMinutes
      : 20;

  return {
    kotMode,
    autoSendOnlineOrders,
    kdsWarnMinutes: String(kdsWarnMinutes),
    kdsLateMinutes: String(kdsLateMinutes),
  };
}

export function KitchenSettingsManager({
  initialOutlets,
  initialCategories,
  initialItems,
}: {
  initialOutlets: OutletRecord[];
  initialCategories: MenuCategoryRecord[];
  initialItems: MenuItemRecord[];
}) {
  const activeOutlets = useMemo(
    () => initialOutlets.filter((o) => !o.archivedAt),
    [initialOutlets]
  );
  const activeCategories = useMemo(
    () => initialCategories.filter((c) => !c.archivedAt),
    [initialCategories]
  );
  const activeItems = useMemo(
    () => initialItems.filter((i) => !i.archivedAt),
    [initialItems]
  );

  const [outlets, setOutlets] = useState<OutletRecord[]>(activeOutlets);
  const [outletId, setOutletId] = useState<string>(activeOutlets[0]?.id ?? "");
  const selectedOutlet = useMemo(
    () => outlets.find((o) => o.id === outletId) ?? null,
    [outlets, outletId]
  );

  const [stations, setStations] = useState<KitchenStationRecord[]>([]);
  const [printers, setPrinters] = useState<PrinterRecord[]>([]);
  const [categoryRoutes, setCategoryRoutes] = useState<Record<string, string>>({});
  const [itemRoutes, setItemRoutes] = useState<Record<string, string>>({});

  const [newStationName, setNewStationName] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [itemSearch, setItemSearch] = useState("");
  const [previewItemIds, setPreviewItemIds] = useState<string[]>(() =>
    activeItems.slice(0, 2).map((i) => i.id)
  );

  const [options, setOptions] = useState(() =>
    readKitchenOptions(activeOutlets[0] ?? null)
  );

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const applyRoutesResponse = useCallback(
    (data: { stations: KitchenStationRecord[]; routes: StationRouteRecord[] }) => {
      setStations(data.stations);
      const catMap: Record<string, string> = {};
      const itemMap: Record<string, string> = {};
      for (const route of data.routes) {
        if (route.categoryId) {
          catMap[route.categoryId] = route.stationId;
        } else if (route.itemId) {
          itemMap[route.itemId] = route.stationId;
        }
      }
      setCategoryRoutes(catMap);
      setItemRoutes(itemMap);
    },
    []
  );

  const loadOutletKitchen = useCallback(async () => {
    if (!outletId) return;
    setError(null);
    try {
      const [routesRes, printersRes] = await Promise.all([
        fetch(`/api/outlets/${outletId}/station-routes`),
        fetch(`/api/outlets/${outletId}/printers`),
      ]);
      if (!routesRes.ok) {
        setError(
          await readApiClientError(routesRes, "Failed to load kitchen stations.")
        );
        return;
      }
      if (!printersRes.ok) {
        setError(
          await readApiClientError(printersRes, "Failed to load outlet printers.")
        );
        return;
      }
      const routesJson = (await routesRes.json()) as {
        stations: KitchenStationRecord[];
        routes: StationRouteRecord[];
      };
      const printersJson = (await printersRes.json()) as PrinterRecord[];
      applyRoutesResponse(routesJson);
      setPrinters(printersJson);
    } catch {
      setError("Network error while loading kitchen settings.");
    }
  }, [outletId, applyRoutesResponse]);

  useEffect(() => {
    if (!outletId) return;
    let cancelled = false;
    void (async () => {
      try {
        const [routesRes, printersRes] = await Promise.all([
          fetch(`/api/outlets/${outletId}/station-routes`),
          fetch(`/api/outlets/${outletId}/printers`),
        ]);
        if (cancelled) return;
        if (!routesRes.ok) {
          setError(
            await readApiClientError(routesRes, "Failed to load kitchen stations.")
          );
          return;
        }
        if (!printersRes.ok) {
          setError(
            await readApiClientError(printersRes, "Failed to load outlet printers.")
          );
          return;
        }
        const routesJson = (await routesRes.json()) as {
          stations: KitchenStationRecord[];
          routes: StationRouteRecord[];
        };
        const printersJson = (await printersRes.json()) as PrinterRecord[];
        if (cancelled) return;
        setError(null);
        applyRoutesResponse(routesJson);
        setPrinters(printersJson);
      } catch {
        if (!cancelled) {
          setError("Network error while loading kitchen settings.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [outletId, applyRoutesResponse]);

  const defaultStation = useMemo(
    () => stations.find((s) => s.isDefault) ?? stations[0] ?? null,
    [stations]
  );

  const kotPrinters = useMemo(
    () => printers.filter((p) => p.role === "KOT"),
    [printers]
  );

  const resolveItemFinalStation = useCallback(
    (item: MenuItemRecord): KitchenStationRecord | null => {
      const overrideId = itemRoutes[item.id];
      if (overrideId) {
        const found = stations.find((s) => s.id === overrideId);
        if (found) return found;
      }
      const catId = categoryRoutes[item.categoryId];
      if (catId) {
        const found = stations.find((s) => s.id === catId);
        if (found) return found;
      }
      return defaultStation;
    },
    [itemRoutes, categoryRoutes, stations, defaultStation]
  );

  const handleCreateStation = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newStationName.trim();
    if (!trimmed || !outletId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/outlets/${outletId}/stations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmed,
          sortOrder: stations.length,
        }),
      });
      if (!res.ok) {
        setError(await readApiClientError(res, "Could not create station."));
        return;
      }
      setNewStationName("");
      setNotice(`Station "${trimmed}" added.`);
      await loadOutletKitchen();
    } finally {
      setBusy(false);
    }
  };

  const handleRenameStation = async (stationId: string) => {
    const trimmed = renameValue.trim();
    if (!trimmed || !outletId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/outlets/${outletId}/stations/${stationId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      if (!res.ok) {
        setError(await readApiClientError(res, "Could not rename station."));
        return;
      }
      setRenamingId(null);
      setNotice("Station renamed.");
      await loadOutletKitchen();
    } finally {
      setBusy(false);
    }
  };

  const handleMoveStation = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= stations.length || !outletId) return;
    const current = stations[index];
    const swapWith = stations[targetIdx];
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await Promise.all([
        fetch(`/api/outlets/${outletId}/stations/${current.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sortOrder: targetIdx }),
        }),
        fetch(`/api/outlets/${outletId}/stations/${swapWith.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sortOrder: index }),
        }),
      ]);
      await loadOutletKitchen();
    } finally {
      setBusy(false);
    }
  };

  const handleSetDefault = async (stationId: string) => {
    if (!outletId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/outlets/${outletId}/stations/${stationId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isDefault: true }),
      });
      if (!res.ok) {
        setError(
          await readApiClientError(res, "Could not set default station.")
        );
        return;
      }
      setNotice("Default kitchen station updated.");
      await loadOutletKitchen();
    } finally {
      setBusy(false);
    }
  };

  const handleArchiveStation = async (stationId: string) => {
    if (!outletId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/outlets/${outletId}/stations/${stationId}/archive`,
        { method: "POST" }
      );
      if (!res.ok) {
        setError(await readApiClientError(res, "Could not archive station."));
        return;
      }
      setNotice("Station archived.");
      await loadOutletKitchen();
    } finally {
      setBusy(false);
    }
  };

  const handleToggleStationPrinter = async (
    station: KitchenStationRecord,
    printerId: string
  ) => {
    if (!outletId) return;
    const currentIds = (station.printers ?? []).map((p) => p.printerId);
    const nextIds = currentIds.includes(printerId)
      ? currentIds.filter((id) => id !== printerId)
      : [...currentIds, printerId];

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/outlets/${outletId}/stations/${station.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ printerIds: nextIds }),
      });
      if (!res.ok) {
        setError(
          await readApiClientError(res, "Could not update station printers.")
        );
        return;
      }
      setNotice(`Updated printers for ${station.name}.`);
      await loadOutletKitchen();
    } finally {
      setBusy(false);
    }
  };

  const handleTestKotPrint = async (printerId: string, printerName: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/printers/${printerId}/test`, {
        method: "POST",
      });
      if (!res.ok) {
        setError(
          await readApiClientError(res, `Could not print test KOT to ${printerName}.`)
        );
        return;
      }
      setNotice(`Test KOT queued for ${printerName}.`);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRouting = async () => {
    if (!outletId) return;
    const routes: Array<{ categoryId?: string; itemId?: string; stationId: string }> = [];
    for (const [categoryId, stationId] of Object.entries(categoryRoutes)) {
      if (stationId) routes.push({ categoryId, stationId });
    }
    for (const [itemId, stationId] of Object.entries(itemRoutes)) {
      if (stationId) routes.push({ itemId, stationId });
    }

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/outlets/${outletId}/station-routes`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ routes }),
      });
      if (!res.ok) {
        setError(
          await readApiClientError(res, "Could not save station routing.")
        );
        return;
      }
      const json = (await res.json()) as {
        stations: KitchenStationRecord[];
        routes: StationRouteRecord[];
      };
      applyRoutesResponse(json);
      setNotice("Kitchen routing saved.");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveOptions = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedOutlet) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const nextSettings = {
        ...(selectedOutlet.settings ?? {}),
        kotMode: options.kotMode,
        autoSendOnlineOrders: options.autoSendOnlineOrders,
        kdsWarnMinutes: Math.max(1, Number(options.kdsWarnMinutes) || 10),
        kdsLateMinutes: Math.max(1, Number(options.kdsLateMinutes) || 20),
      };
      const res = await fetch(`/api/outlets/${selectedOutlet.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings: nextSettings }),
      });
      if (!res.ok) {
        setError(
          await readApiClientError(res, "Could not save kitchen options.")
        );
        return;
      }
      const updatedOutlet = (await res.json()) as OutletRecord;
      setOutlets((prev) =>
        prev.map((o) => (o.id === updatedOutlet.id ? updatedOutlet : o))
      );
      setNotice("Kitchen options saved.");
    } finally {
      setBusy(false);
    }
  };

  const filteredOverrideItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    return activeItems.filter((item) => {
      if (!q) return Boolean(itemRoutes[item.id]);
      return item.name.toLowerCase().includes(q);
    });
  }, [activeItems, itemSearch, itemRoutes]);

  const previewItems = useMemo(
    () => activeItems.filter((i) => previewItemIds.includes(i.id)),
    [activeItems, previewItemIds]
  );

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <ChefHat className="h-6 w-6 text-primary" />
            Kitchen &amp; Stations
          </h1>
          <p className="text-sm text-muted-foreground">
            Manage kitchen stations, KOT printers, category/item routing, and KDS timings.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Label htmlFor="kitchen-outlet-select">Outlet</Label>
          <select
            id="kitchen-outlet-select"
            value={outletId}
            onChange={(e) => {
              const nextId = e.target.value;
              setOutletId(nextId);
              const nextOutlet = outlets.find((o) => o.id === nextId) ?? null;
              setOptions(readKitchenOptions(nextOutlet));
            }}
            className="h-9 rounded-md border bg-background px-3 text-sm"
          >
            {activeOutlets.map((outlet) => (
              <option key={outlet.id} value={outlet.id}>
                {outlet.name} ({outlet.code})
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          data-testid="kitchen-settings-error"
          className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm font-medium text-destructive"
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          data-testid="kitchen-settings-notice"
          className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm font-medium text-emerald-700 dark:text-emerald-300"
        >
          {notice}
        </div>
      )}

      {/* 1. Stations & Printers per station */}
      <Card>
        <CardHeader>
          <CardTitle>Kitchen Stations &amp; KOT Printers</CardTitle>
          <CardDescription>
            Add, rename, reorder, set the default station, and assign KOT printers to each station.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={(e) => void handleCreateStation(e)} className="flex gap-2">
            <Input
              aria-label="New station name"
              placeholder="e.g. Tandoor, Bar, Dessert"
              value={newStationName}
              onChange={(e) => setNewStationName(e.target.value)}
              className="max-w-xs"
            />
            <Button type="submit" disabled={busy || !newStationName.trim()}>
              Add Station
            </Button>
          </form>

          <div className="space-y-3">
            {stations.map((station, idx) => {
              const linkedPrinterIds = new Set(
                (station.printers ?? []).map((p) => p.printerId)
              );
              return (
                <div
                  key={station.id}
                  data-testid={`station-card-${station.name}`}
                  className="rounded-lg border p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {renamingId === station.id ? (
                        <div className="flex items-center gap-2">
                          <Input
                            aria-label={`Rename ${station.name}`}
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            className="h-8 w-44"
                          />
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={() => void handleRenameStation(station.id)}
                          >
                            Save
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setRenamingId(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <>
                          <span className="font-semibold text-base">{station.name}</span>
                          {station.isDefault && <Badge>Default</Badge>}
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={`Move ${station.name} up`}
                        disabled={busy || idx === 0}
                        onClick={() => void handleMoveStation(idx, -1)}
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={`Move ${station.name} down`}
                        disabled={busy || idx === stations.length - 1}
                        onClick={() => void handleMoveStation(idx, 1)}
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => {
                          setRenamingId(station.id);
                          setRenameValue(station.name);
                        }}
                      >
                        Rename
                      </Button>
                      {!station.isDefault && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => void handleSetDefault(station.id)}
                          >
                            Set Default
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            disabled={busy}
                            onClick={() => void handleArchiveStation(station.id)}
                          >
                            Archive
                          </Button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Printers for this station */}
                  <div className="border-t pt-3 space-y-2">
                    <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                      <Printer className="h-3.5 w-3.5" />
                      KOT Printers for {station.name}
                    </p>
                    {kotPrinters.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        No KOT printers configured for this outlet yet. Add one in Settings → Printers.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-3">
                        {kotPrinters.map((printer) => {
                          const checked = linkedPrinterIds.has(printer.id);
                          return (
                            <div
                              key={printer.id}
                              className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm"
                            >
                              <label className="flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  aria-label={`Link ${printer.name} to ${station.name}`}
                                  checked={checked}
                                  disabled={busy}
                                  onChange={() =>
                                    void handleToggleStationPrinter(station, printer.id)
                                  }
                                />
                                <span>{printer.name}</span>
                              </label>
                              {checked && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  disabled={busy}
                                  onClick={() =>
                                    void handleTestKotPrint(printer.id, printer.name)
                                  }
                                >
                                  Print test KOT
                                </Button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* 2. Category & Item Routing */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <div>
            <CardTitle>Category &amp; Item Routing</CardTitle>
            <CardDescription>
              Route menu categories to stations, or override individual items. Unrouted items go to{" "}
              {defaultStation?.name ?? "Default"}.
            </CardDescription>
          </div>
          <Button
            type="button"
            data-testid="save-routing-btn"
            disabled={busy}
            onClick={() => void handleSaveRouting()}
          >
            Save Routing
          </Button>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="py-2 pr-4 font-medium">Menu Category</th>
                  <th className="py-2 font-medium">Station</th>
                </tr>
              </thead>
              <tbody>
                {activeCategories.map((cat) => (
                  <tr key={cat.id} className="border-b last:border-0">
                    <td className="py-2.5 pr-4 font-medium">{cat.name}</td>
                    <td className="py-2.5">
                      <select
                        aria-label={`Route category ${cat.name}`}
                        value={categoryRoutes[cat.id] ?? ""}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCategoryRoutes((prev) => {
                            const next = { ...prev };
                            if (val) next[cat.id] = val;
                            else delete next[cat.id];
                            return next;
                          });
                        }}
                        className="h-9 rounded-md border bg-background px-3 text-sm"
                      >
                        <option value="">
                          Default ({defaultStation?.name ?? "Kitchen"})
                        </option>
                        {stations.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="border-t pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">Item Overrides</h3>
                <p className="text-xs text-muted-foreground">
                  Search an item to override its category station.
                </p>
              </div>
              <Input
                aria-label="Search items for override"
                placeholder="Search menu item..."
                value={itemSearch}
                onChange={(e) => setItemSearch(e.target.value)}
                className="max-w-xs h-9"
              />
            </div>

            {filteredOverrideItems.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No item overrides set. Search above to pick an item.
              </p>
            ) : (
              <div className="space-y-2">
                {filteredOverrideItems.slice(0, 15).map((item) => {
                  const finalStation = resolveItemFinalStation(item);
                  return (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
                    >
                      <div>
                        <span className="font-medium">{item.name}</span>
                        <span className="ml-2 text-xs text-muted-foreground">
                          Final: <strong>{finalStation?.name ?? "Kitchen"}</strong>
                        </span>
                      </div>
                      <select
                        aria-label={`Override station for ${item.name}`}
                        value={itemRoutes[item.id] ?? ""}
                        onChange={(e) => {
                          const val = e.target.value;
                          setItemRoutes((prev) => {
                            const next = { ...prev };
                            if (val) next[item.id] = val;
                            else delete next[item.id];
                            return next;
                          });
                        }}
                        className="h-8 rounded-md border bg-background px-2 text-sm"
                      >
                        <option value="">Use category routing</option>
                        {stations.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* 3. Kitchen Options */}
      <Card>
        <CardHeader>
          <CardTitle>Kitchen Options</CardTitle>
          <CardDescription>
            Configure when KOTs are sent and KDS timer thresholds.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(e) => void handleSaveOptions(e)} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="kot-mode-select">KOT Mode</Label>
                <select
                  id="kot-mode-select"
                  value={options.kotMode}
                  onChange={(e) =>
                    setOptions((prev) => ({
                      ...prev,
                      kotMode: e.target.value as "MANUAL" | "AUTO_ON_SAVE",
                    }))
                  }
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                >
                  <option value="MANUAL">Send manually</option>
                  <option value="AUTO_ON_SAVE">Automatically on save</option>
                </select>
              </div>

              <div className="flex items-center gap-2 pt-6">
                <input
                  id="auto-send-online"
                  type="checkbox"
                  checked={options.autoSendOnlineOrders}
                  onChange={(e) =>
                    setOptions((prev) => ({
                      ...prev,
                      autoSendOnlineOrders: e.target.checked,
                    }))
                  }
                />
                <Label htmlFor="auto-send-online">Auto-send online orders</Label>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="kds-warn-minutes">KDS Warn Minutes (Amber)</Label>
                <Input
                  id="kds-warn-minutes"
                  type="number"
                  min={1}
                  value={options.kdsWarnMinutes}
                  onChange={(e) =>
                    setOptions((prev) => ({
                      ...prev,
                      kdsWarnMinutes: e.target.value,
                    }))
                  }
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="kds-late-minutes">KDS Late Minutes (Red)</Label>
                <Input
                  id="kds-late-minutes"
                  type="number"
                  min={1}
                  value={options.kdsLateMinutes}
                  onChange={(e) =>
                    setOptions((prev) => ({
                      ...prev,
                      kdsLateMinutes: e.target.value,
                    }))
                  }
                />
              </div>
            </div>

            <Button type="submit" disabled={busy}>
              Save Kitchen Options
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* 4. How KOTs will be routed preview */}
      <Card data-testid="routing-preview-card">
        <CardHeader>
          <CardTitle>How KOTs will be routed</CardTitle>
          <CardDescription>
            Pick a few menu items to preview which station and printer each item will print to.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {activeItems.map((item) => {
              const selected = previewItemIds.includes(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`preview-pick-${item.name}`}
                  onClick={() =>
                    setPreviewItemIds((prev) =>
                      prev.includes(item.id)
                        ? prev.filter((id) => id !== item.id)
                        : [...prev, item.id]
                    )
                  }
                  className={`px-3 py-1.5 rounded-md border text-xs font-medium cursor-pointer ${
                    selected
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-background hover:bg-muted"
                  }`}
                >
                  {item.name}
                </button>
              );
            })}
          </div>

          {previewItems.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Select at least one item above to preview routing.
            </p>
          ) : (
            <div className="space-y-2">
              {previewItems.map((item) => {
                const station = resolveItemFinalStation(item);
                const stationPrinters =
                  station?.printers?.map((p) => p.printer.name) ?? [];
                return (
                  <div
                    key={item.id}
                    data-testid={`preview-row-${item.name}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
                  >
                    <span className="font-medium">{item.name}</span>
                    <div className="flex items-center gap-2">
                      <Badge variant="secondary">
                        Station: {station?.name ?? "Kitchen"}
                      </Badge>
                      <Badge variant="outline">
                        Printers:{" "}
                        {stationPrinters.length > 0
                          ? stationPrinters.join(", ")
                          : "KDS only (no printer)"}
                      </Badge>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
