"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { GripVertical } from "lucide-react";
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
import type { OutletRecord } from "@/lib/types";

interface DiningAreaRecord {
  id: string;
  outletId: string;
  name: string;
  sortOrder: number;
}

interface DiningTableRecord {
  id: string;
  outletId: string;
  areaId: string;
  name: string;
  seats: number;
  sortOrder: number;
  area?: { id: string; name: string };
}

export function TablesSettingsManager({
  initialOutlets,
}: {
  initialOutlets: OutletRecord[];
}) {
  const tableOutlets = useMemo(
    () =>
      initialOutlets.filter(
        (o) => !o.archivedAt && o.businessType !== "CLOUD_KITCHEN"
      ),
    [initialOutlets]
  );

  const [outletId, setOutletId] = useState<string>(tableOutlets[0]?.id ?? "");
  const [areas, setAreas] = useState<DiningAreaRecord[]>([]);
  const [tables, setTables] = useState<DiningTableRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [newAreaName, setNewAreaName] = useState("");
  const [newTableName, setNewTableName] = useState("");
  const [newTableAreaId, setNewTableAreaId] = useState("");
  const [newTableSeats, setNewTableSeats] = useState("4");

  const [dragAreaId, setDragAreaId] = useState<string | null>(null);
  const [dragTableId, setDragTableId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!outletId) return;
    setLoading(true);
    setError(null);
    try {
      const [areasRes, tablesRes] = await Promise.all([
        fetch(`/api/outlets/${outletId}/areas`),
        fetch(`/api/outlets/${outletId}/tables`),
      ]);
      if (!areasRes.ok) {
        setError(await readApiClientError(areasRes, "Failed to load dining areas."));
        return;
      }
      if (!tablesRes.ok) {
        setError(await readApiClientError(tablesRes, "Failed to load dining tables."));
        return;
      }
      const areasJson: unknown = await areasRes.json();
      const tablesJson: unknown = await tablesRes.json();
      const nextAreas = areasJson as DiningAreaRecord[];
      setAreas(nextAreas);
      setTables(tablesJson as DiningTableRecord[]);
      if (nextAreas.length > 0 && !nextAreas.some((a) => a.id === newTableAreaId)) {
        setNewTableAreaId(nextAreas[0].id);
      }
    } catch {
      setError("Network error while loading tables.");
    } finally {
      setLoading(false);
    }
  }, [outletId, newTableAreaId]);

  useEffect(() => {
    if (!outletId) return;
    let cancelled = false;
    void (async () => {
      try {
        const [areasRes, tablesRes] = await Promise.all([
          fetch(`/api/outlets/${outletId}/areas`),
          fetch(`/api/outlets/${outletId}/tables`),
        ]);
        if (!areasRes.ok) {
          setError(await readApiClientError(areasRes, "Failed to load dining areas."));
          return;
        }
        if (!tablesRes.ok) {
          setError(await readApiClientError(tablesRes, "Failed to load dining tables."));
          return;
        }
        const areasJson: unknown = await areasRes.json();
        const tablesJson: unknown = await tablesRes.json();
        const nextAreas = areasJson as DiningAreaRecord[];
        setError(null);
        setAreas(nextAreas);
        setTables(tablesJson as DiningTableRecord[]);
        if (nextAreas.length > 0 && !nextAreas.some((a) => a.id === newTableAreaId)) {
          setNewTableAreaId(nextAreas[0].id);
        }
      } catch {
        if (!cancelled) {
          setError("Network error while loading tables.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [outletId, newTableAreaId]);

  if (tableOutlets.length === 0) {
    return (
      <Card className="mx-auto max-w-3xl">
        <CardHeader>
          <CardTitle>Dining Areas & Tables</CardTitle>
          <CardDescription>
            Tables are only available for Restaurant and Hybrid outlets. None are configured yet.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const handleAddArea = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newAreaName.trim();
    if (!trimmed) {
      setError("Area name is required.");
      return;
    }
    setError(null);
    const res = await fetch(`/api/outlets/${outletId}/areas`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: trimmed, sortOrder: areas.length }),
    });
    if (!res.ok) {
      setError(await readApiClientError(res, "Could not create dining area."));
      return;
    }
    setNewAreaName("");
    await loadData();
  };

  const handleArchiveArea = async (areaId: string) => {
    setError(null);
    const res = await fetch(`/api/outlets/${outletId}/areas/${areaId}/archive`, {
      method: "POST",
    });
    if (!res.ok) {
      setError(await readApiClientError(res, "Could not archive dining area."));
      return;
    }
    await loadData();
  };

  const handleAreaDrop = async (targetAreaId: string) => {
    if (!dragAreaId || dragAreaId === targetAreaId) return;
    const fromIdx = areas.findIndex((a) => a.id === dragAreaId);
    const toIdx = areas.findIndex((a) => a.id === targetAreaId);
    if (fromIdx === -1 || toIdx === -1) return;

    const reordered = [...areas];
    const [moved] = reordered.splice(fromIdx, 1);
    reordered.splice(toIdx, 0, moved);
    const updated = reordered.map((a, idx) => ({ ...a, sortOrder: idx }));
    setAreas(updated);
    setDragAreaId(null);

    await Promise.all(
      updated.map((a) =>
        fetch(`/api/outlets/${outletId}/areas/${a.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sortOrder: a.sortOrder }),
        })
      )
    );
  };

  const handleAddTable = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newTableName.trim();
    const seats = Number(newTableSeats);
    if (!newTableAreaId) {
      setError("Create a dining area before adding tables.");
      return;
    }
    if (!trimmed) {
      setError("Table name is required.");
      return;
    }
    if (!Number.isInteger(seats) || seats < 1 || seats > 100) {
      setError("Seats must be a whole number between 1 and 100.");
      return;
    }

    setError(null);
    const res = await fetch(`/api/outlets/${outletId}/tables`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        areaId: newTableAreaId,
        name: trimmed,
        seats,
        sortOrder: tables.length,
      }),
    });
    if (!res.ok) {
      setError(await readApiClientError(res, "Could not create table."));
      return;
    }
    setNewTableName("");
    await loadData();
  };

  const handleArchiveTable = async (tableId: string) => {
    setError(null);
    const res = await fetch(`/api/outlets/${outletId}/tables/${tableId}/archive`, {
      method: "POST",
    });
    if (!res.ok) {
      setError(await readApiClientError(res, "Could not archive table."));
      return;
    }
    await loadData();
  };

  const handleTableDrop = async (targetTableId: string) => {
    if (!dragTableId || dragTableId === targetTableId) return;
    const fromIdx = tables.findIndex((t) => t.id === dragTableId);
    const toIdx = tables.findIndex((t) => t.id === targetTableId);
    if (fromIdx === -1 || toIdx === -1) return;

    const reordered = [...tables];
    const [moved] = reordered.splice(fromIdx, 1);
    reordered.splice(toIdx, 0, moved);
    const updated = reordered.map((t, idx) => ({ ...t, sortOrder: idx }));
    setTables(updated);
    setDragTableId(null);

    await Promise.all(
      updated.map((t) =>
        fetch(`/api/outlets/${outletId}/tables/${t.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sortOrder: t.sortOrder }),
        })
      )
    );
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Dining Areas & Tables</h1>
          <p className="text-sm text-muted-foreground">
            Drag rows to reorder areas and tables as they appear on the POS floor plan.
          </p>
        </div>

        <select
          aria-label="Select Outlet"
          value={outletId}
          onChange={(e) => setOutletId(e.target.value)}
          className="h-10 w-64 rounded-md border bg-background px-3 text-sm"
        >
          {tableOutlets.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name} ({o.code})
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Dining Areas */}
        <Card>
          <CardHeader>
            <CardTitle>Dining Areas</CardTitle>
            <CardDescription>e.g. Main Hall, Patio, Rooftop.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={handleAddArea} className="flex gap-2">
              <Input
                value={newAreaName}
                onChange={(e) => setNewAreaName(e.target.value)}
                placeholder="New area name"
              />
              <Button type="submit" disabled={loading}>
                Add Area
              </Button>
            </form>

            {areas.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No dining areas yet. Add your first area above.
              </p>
            ) : (
              <div className="space-y-2">
                {areas.map((area) => (
                  <div
                    key={area.id}
                    draggable
                    onDragStart={() => setDragAreaId(area.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => void handleAreaDrop(area.id)}
                    className="flex items-center justify-between rounded-lg border px-3 py-2.5 bg-background cursor-grab"
                  >
                    <div className="flex items-center gap-2">
                      <GripVertical className="h-4 w-4 text-muted-foreground" />
                      <span className="font-medium text-sm">{area.name}</span>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleArchiveArea(area.id)}
                    >
                      Archive
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Dining Tables */}
        <Card>
          <CardHeader>
            <CardTitle>Tables</CardTitle>
            <CardDescription>Assign each table to an area and seat count.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={handleAddTable} className="grid grid-cols-12 gap-2">
              <div className="col-span-5">
                <Label htmlFor="new-table-area" className="sr-only">
                  Area
                </Label>
                <select
                  id="new-table-area"
                  value={newTableAreaId}
                  onChange={(e) => setNewTableAreaId(e.target.value)}
                  className="h-10 w-full rounded-md border bg-background px-2 text-sm"
                >
                  <option value="">Select area</option>
                  {areas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-span-4">
                <Input
                  value={newTableName}
                  onChange={(e) => setNewTableName(e.target.value)}
                  placeholder="Table (e.g. T1)"
                />
              </div>
              <div className="col-span-3">
                <Input
                  type="number"
                  min={1}
                  max={100}
                  value={newTableSeats}
                  onChange={(e) => setNewTableSeats(e.target.value)}
                  placeholder="Seats"
                />
              </div>
              <div className="col-span-12">
                <Button type="submit" disabled={loading || areas.length === 0} className="w-full">
                  Add Table
                </Button>
              </div>
            </form>

            {tables.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No tables yet. Add an area and then create tables.
              </p>
            ) : (
              <div className="space-y-2">
                {tables.map((table) => (
                  <div
                    key={table.id}
                    draggable
                    onDragStart={() => setDragTableId(table.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => void handleTableDrop(table.id)}
                    className="flex items-center justify-between rounded-lg border px-3 py-2.5 bg-background cursor-grab"
                  >
                    <div className="flex items-center gap-2">
                      <GripVertical className="h-4 w-4 text-muted-foreground" />
                      <div>
                        <p className="font-medium text-sm">{table.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {table.area?.name ?? "Area"} · {table.seats} seats
                        </p>
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleArchiveTable(table.id)}
                    >
                      Archive
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
