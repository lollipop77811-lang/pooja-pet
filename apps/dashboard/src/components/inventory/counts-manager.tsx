"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  formatFriendlyQty,
  type StockCountRecord,
} from "@/lib/inventory-types";
import type { OutletSummary } from "@/lib/types";

interface StockCountsManagerProps {
  outlets: OutletSummary[];
  canManage: boolean;
}

export function StockCountsManager({ outlets, canManage }: StockCountsManagerProps) {
  const [outletId, setOutletId] = useState(outlets[0]?.id ?? "");
  const [counts, setCounts] = useState<StockCountRecord[]>([]);
  const [activeCount, setActiveCount] = useState<StockCountRecord | null>(null);
  const [editedQty, setEditedQty] = useState<Record<string, { qty: string; unitId: string }>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadCounts = useCallback(async () => {
    if (!outletId) return;
    setError(null);
    const res = await fetch(`/api/inventory/stock-counts?outletId=${outletId}`, {
      cache: "no-store",
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Failed to load stock counts");
      return;
    }
    const list: StockCountRecord[] = Array.isArray(data) ? data : [];
    setCounts(list);
    if (activeCount) {
      const refreshed = list.find((c) => c.id === activeCount.id) ?? null;
      setActiveCount(refreshed);
    }
  }, [outletId, activeCount]);

  useEffect(() => {
    if (!outletId) return;
    let active = true;
    fetch(`/api/inventory/stock-counts?outletId=${outletId}`, { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.message ?? "Failed to load stock counts");
        if (active) {
          setCounts(Array.isArray(data) ? data : []);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load stock counts");
        }
      });
    return () => {
      active = false;
    };
  }, [outletId]);

  const startNewCount = async () => {
    setError(null);
    setNotice(null);
    const res = await fetch("/api/inventory/stock-counts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outletId }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Could not start stock count");
      return;
    }
    openCountSheet(data as StockCountRecord);
    setNotice("Draft count sheet created.");
    await loadCounts();
  };

  const openCountSheet = (count: StockCountRecord) => {
    setActiveCount(count);
    const initial: Record<string, { qty: string; unitId: string }> = {};
    for (const line of count.lines) {
      const baseUnitObj =
        line.ingredient.units.find(
          (u) => u.name.toUpperCase() === line.ingredient.baseUnit,
        ) ?? line.ingredient.units[0];
      initial[line.ingredientId] = {
        qty: line.countedQty,
        unitId: baseUnitObj?.id ?? "",
      };
    }
    setEditedQty(initial);
  };

  const saveDraftCounts = async () => {
    if (!activeCount) return;
    setError(null);
    const lines = Object.entries(editedQty).map(([ingredientId, v]) => ({
      ingredientId,
      unitId: v.unitId,
      countedQty: v.qty || "0",
    }));
    const res = await fetch(`/api/inventory/stock-counts/${activeCount.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lines }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Could not save counts");
      return;
    }
    setActiveCount(data as StockCountRecord);
    setNotice("Count quantities saved.");
    await loadCounts();
  };

  const postCount = async () => {
    if (!activeCount) return;
    await saveDraftCounts();
    const res = await fetch(`/api/inventory/stock-counts/${activeCount.id}/post`, {
      method: "POST",
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Could not post stock count");
      return;
    }
    setNotice("Stock count posted and differences applied.");
    setActiveCount(null);
    await loadCounts();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Stock counts</h1>
          <p className="text-sm text-muted-foreground">
            Physical inventory count sheet — optimized for phone and tablet entry.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Outlet"
            value={outletId}
            onChange={(e) => {
              setOutletId(e.target.value);
              setActiveCount(null);
            }}
            className="h-10 rounded-md border bg-background px-3 text-sm"
          >
            {outlets.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          {canManage && (
            <Button className="h-10" onClick={() => void startNewCount()}>
              Start count
            </Button>
          )}
        </div>
      </div>

      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
      )}
      {notice && (
        <p className="rounded-md bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700">{notice}</p>
      )}

      {activeCount ? (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-lg">
                Count sheet ({activeCount.businessDate})
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                Status: {activeCount.status} — compares against live system stock at posting time.
              </p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setActiveCount(null)}>
                Back to list
              </Button>
              {canManage && activeCount.status === "DRAFT" && (
                <>
                  <Button variant="secondary" onClick={() => void saveDraftCounts()}>
                    Save draft
                  </Button>
                  <Button onClick={() => void postCount()}>Post count</Button>
                </>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {activeCount.lines.map((line) => {
              const entry = editedQty[line.ingredientId];
              return (
                <div
                  key={line.id}
                  className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <div className="text-base font-medium">{line.ingredient.name}</div>
                    <div className="text-xs text-muted-foreground">
                      System:{" "}
                      <span className="font-mono">
                        {formatFriendlyQty(line.systemQty, line.ingredient.baseUnit)}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      inputMode="decimal"
                      step="0.001"
                      disabled={activeCount.status !== "DRAFT" || !canManage}
                      value={entry?.qty ?? line.countedQty}
                      onChange={(e) =>
                        setEditedQty((prev) => ({
                          ...prev,
                          [line.ingredientId]: {
                            qty: e.target.value,
                            unitId:
                              prev[line.ingredientId]?.unitId ??
                              line.ingredient.units[0]?.id ??
                              "",
                          },
                        }))
                      }
                      className="h-12 w-36 text-right text-lg font-mono"
                    />
                    <select
                      aria-label={`Unit for ${line.ingredient.name}`}
                      disabled={activeCount.status !== "DRAFT" || !canManage}
                      value={entry?.unitId ?? ""}
                      onChange={(e) =>
                        setEditedQty((prev) => ({
                          ...prev,
                          [line.ingredientId]: {
                            qty: prev[line.ingredientId]?.qty ?? line.countedQty,
                            unitId: e.target.value,
                          },
                        }))
                      }
                      className="h-12 rounded-md border bg-background px-3 text-base"
                    >
                      {line.ingredient.units.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {counts.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center text-sm text-muted-foreground">
                No stock counts yet. Tap &ldquo;Start count&rdquo; to begin.
              </CardContent>
            </Card>
          ) : (
            counts.map((c) => (
              <Card
                key={c.id}
                className="cursor-pointer transition-colors hover:border-primary/60"
                onClick={() => openCountSheet(c)}
              >
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <CardTitle className="text-base">{c.businessDate}</CardTitle>
                  <Badge variant={c.status === "POSTED" ? "default" : "secondary"}>
                    {c.status}
                  </Badge>
                </CardHeader>
                <CardContent className="text-xs text-muted-foreground">
                  {c.lines.length} tracked ingredient(s)
                </CardContent>
              </Card>
            ))
          )}
        </div>
      )}
    </div>
  );
}
