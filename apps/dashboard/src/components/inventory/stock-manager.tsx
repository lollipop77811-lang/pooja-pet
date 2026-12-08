"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  formatFriendlyQty,
  formatSignedRupees,
  type StockItemRecord,
  type StockMovementLedgerRow,
} from "@/lib/inventory-types";
import type { OutletSummary } from "@/lib/types";

interface StockManagerProps {
  outlets: OutletSummary[];
}

export function StockManager({ outlets }: StockManagerProps) {
  const [outletId, setOutletId] = useState(outlets[0]?.id ?? "");
  const [items, setItems] = useState<StockItemRecord[]>([]);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [ledgerItem, setLedgerItem] = useState<StockItemRecord | null>(null);
  const [ledgerRows, setLedgerRows] = useState<StockMovementLedgerRow[]>([]);
  const [ledgerLoading, setLedgerLoading] = useState(false);

  const loadStock = useCallback(async (targetOutletId: string) => {
    if (!targetOutletId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/inventory/stock?outletId=${targetOutletId}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message ?? "Failed to load stock");
      }
      setItems(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load stock");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!outletId) return;
    let active = true;
    fetch(`/api/inventory/stock?outletId=${outletId}`, { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.message ?? "Failed to load stock");
        if (active) {
          setItems(Array.isArray(data) ? data : []);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load stock");
        }
      });
    return () => {
      active = false;
    };
  }, [outletId]);

  const openLedger = async (item: StockItemRecord) => {
    setLedgerItem(item);
    setLedgerLoading(true);
    try {
      const res = await fetch(
        `/api/inventory/movements?outletId=${outletId}&ingredientId=${item.ingredientId}`,
        { cache: "no-store" },
      );
      const data = await res.json();
      if (res.ok && Array.isArray(data)) {
        setLedgerRows(data);
      } else {
        setLedgerRows([]);
      }
    } finally {
      setLedgerLoading(false);
    }
  };

  const categories = useMemo(() => {
    const set = new Set(items.map((i) => i.category).filter(Boolean));
    return ["ALL", ...Array.from(set).sort()];
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (categoryFilter !== "ALL" && item.category !== categoryFilter) {
        return false;
      }
      if (
        q &&
        !item.name.toLowerCase().includes(q) &&
        !(item.sku ?? "").toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [items, search, categoryFilter]);

  const totalValuePaise = useMemo(
    () => filteredItems.reduce((sum, item) => sum + (item.valuePaise ?? 0), 0),
    [filteredItems],
  );
  const lowCount = useMemo(
    () => items.filter((i) => i.status === "LOW").length,
    [items],
  );
  const negativeCount = useMemo(
    () => items.filter((i) => i.status === "NEGATIVE").length,
    [items],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Stock on hand</h1>
          <p className="text-sm text-muted-foreground">
            Current stock balances, reorder alerts, valuation, and movement ledger per outlet.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Outlet"
            value={outletId}
            onChange={(e) => setOutletId(e.target.value)}
            className="h-9 rounded-md border bg-background px-3 text-sm"
          >
            {outlets.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          <Button variant="outline" onClick={() => void loadStock(outletId)} disabled={loading}>
            Refresh
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Total Stock Value
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-semibold">{formatSignedRupees(totalValuePaise)}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Low Stock Items
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-semibold text-amber-600">{lowCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Negative Stock Items
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-semibold text-red-600">{negativeCount}</div>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Input
          placeholder="Search ingredient or SKU..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-xs"
        />
        <select
          aria-label="Category filter"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="h-9 rounded-md border bg-background px-3 text-sm"
        >
          {categories.map((c) => (
            <option key={c} value={c}>
              {c === "ALL" ? "All categories" : c}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Ingredient</TableHead>
                <TableHead>Category</TableHead>
                <TableHead className="text-right">In Stock</TableHead>
                <TableHead className="text-right">Reorder Level</TableHead>
                <TableHead className="text-right">Avg Cost / Unit</TableHead>
                <TableHead className="text-right">Value</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Ledger</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                    Loading stock...
                  </TableCell>
                </TableRow>
              ) : filteredItems.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                    No ingredients found.
                  </TableCell>
                </TableRow>
              ) : (
                filteredItems.map((item) => (
                  <TableRow key={item.ingredientId} data-testid={`stock-row-${item.name}`}>
                    <TableCell className="font-medium">
                      <div>{item.name}</div>
                      {item.sku && (
                        <div className="text-xs text-muted-foreground">{item.sku}</div>
                      )}
                    </TableCell>
                    <TableCell>{item.category}</TableCell>
                    <TableCell className="text-right font-mono">
                      {formatFriendlyQty(item.qtyBase, item.baseUnit)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-muted-foreground">
                      {formatFriendlyQty(item.reorderLevel, item.baseUnit)}
                    </TableCell>
                    <TableCell className="text-right font-mono">
                      {formatSignedRupees(Math.round(Number(item.avgCostPaise)))} /{" "}
                      {item.baseUnit.toLowerCase()}
                    </TableCell>
                    <TableCell className="text-right font-mono">
                      {formatSignedRupees(item.valuePaise)}
                    </TableCell>
                    <TableCell>
                      {item.status === "NEGATIVE" ? (
                        <Badge variant="destructive">NEGATIVE</Badge>
                      ) : item.status === "LOW" ? (
                        <Badge className="bg-amber-500/20 text-amber-700 hover:bg-amber-500/20">
                          LOW
                        </Badge>
                      ) : (
                        <Badge variant="secondary">OK</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void openLedger(item)}
                      >
                        Ledger
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Sheet
        open={Boolean(ledgerItem)}
        onOpenChange={(open) => {
          if (!open) setLedgerItem(null);
        }}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
          <SheetHeader>
            <SheetTitle>
              Stock Ledger — {ledgerItem?.name}
            </SheetTitle>
            <SheetDescription>
              Every stock movement with running quantity and value balance.
            </SheetDescription>
          </SheetHeader>
          <div className="mt-4">
            {ledgerLoading ? (
              <p className="text-sm text-muted-foreground">Loading ledger...</p>
            ) : ledgerRows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No movements recorded yet.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead className="text-right">Change</TableHead>
                    <TableHead className="text-right">Value</TableHead>
                    <TableHead className="text-right">Balance</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ledgerRows.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="font-mono text-xs">{row.businessDate}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{row.type}</Badge>
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs">
                        {formatFriendlyQty(row.qtyBase, row.ingredient.baseUnit)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs">
                        {formatSignedRupees(row.valuePaise)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs font-semibold">
                        {formatFriendlyQty(row.runningQtyBase, row.ingredient.baseUnit)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
