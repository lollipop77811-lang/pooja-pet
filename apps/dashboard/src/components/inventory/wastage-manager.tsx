"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  type IngredientRecord,
  type StockMovementLedgerRow,
} from "@/lib/inventory-types";
import type { OutletSummary } from "@/lib/types";

interface WastageManagerProps {
  outlets: OutletSummary[];
  canManage: boolean;
}

const WASTAGE_REASONS = ["SPOILED", "EXPIRED", "SPILLED", "STAFF_MEAL", "OTHER"] as const;

export function WastageManager({ outlets, canManage }: WastageManagerProps) {
  const [outletId, setOutletId] = useState(outlets[0]?.id ?? "");
  const [ingredients, setIngredients] = useState<IngredientRecord[]>([]);
  const [movements, setMovements] = useState<StockMovementLedgerRow[]>([]);
  const [ingredientId, setIngredientId] = useState("");
  const [unitId, setUnitId] = useState("");
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState<(typeof WASTAGE_REASONS)[number]>("SPOILED");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!outletId) return;
    const [ingRes, movRes] = await Promise.all([
      fetch("/api/inventory/ingredients", { cache: "no-store" }),
      fetch(`/api/inventory/movements?outletId=${outletId}`, { cache: "no-store" }),
    ]);
    const [ingData, movData] = await Promise.all([ingRes.json(), movRes.json()]);
    if (Array.isArray(ingData)) {
      setIngredients(ingData);
      if (!ingredientId && ingData.length > 0) {
        setIngredientId(ingData[0].id);
        setUnitId(ingData[0].units[0]?.id ?? "");
      }
    }
    if (Array.isArray(movData)) {
      setMovements(movData.filter((m: StockMovementLedgerRow) => m.type === "WASTAGE"));
    }
  }, [outletId, ingredientId]);

  useEffect(() => {
    if (!outletId) return;
    let active = true;
    Promise.all([
      fetch("/api/inventory/ingredients", { cache: "no-store" }),
      fetch(`/api/inventory/movements?outletId=${outletId}`, { cache: "no-store" }),
    ])
      .then(async ([ingRes, movRes]) => {
        const [ingData, movData] = await Promise.all([ingRes.json(), movRes.json()]);
        if (!active) return;
        if (Array.isArray(ingData)) {
          setIngredients(ingData);
          if (!ingredientId && ingData.length > 0) {
            setIngredientId(ingData[0].id);
            setUnitId(ingData[0].units[0]?.id ?? "");
          }
        }
        if (Array.isArray(movData)) {
          setMovements(movData.filter((m: StockMovementLedgerRow) => m.type === "WASTAGE"));
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [outletId, ingredientId]);

  const selectedIng = ingredients.find((i) => i.id === ingredientId);

  const submitWastage = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const res = await fetch("/api/inventory/wastage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        outletId,
        lines: [{ ingredientId, unitId, qty, reason, notes: notes.trim() || undefined }],
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Could not record wastage");
      return;
    }
    setQty("");
    setNotes("");
    setNotice("Wastage recorded at current average cost.");
    await loadData();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Wastage</h1>
          <p className="text-sm text-muted-foreground">
            Log spoiled, expired, spilled, or staff meal stock deductions.
          </p>
        </div>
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
      </div>

      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
      )}
      {notice && (
        <p className="rounded-md bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700">{notice}</p>
      )}

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Record wastage</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={submitWastage} className="grid grid-cols-1 gap-3 sm:grid-cols-5">
              <div className="space-y-1">
                <Label>Ingredient</Label>
                <select
                  aria-label="Ingredient"
                  value={ingredientId}
                  onChange={(e) => {
                    const next = ingredients.find((i) => i.id === e.target.value);
                    setIngredientId(e.target.value);
                    setUnitId(next?.units[0]?.id ?? "");
                  }}
                  className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                >
                  {ingredients.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label>Quantity</Label>
                <Input
                  type="number"
                  step="0.001"
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label>Unit</Label>
                <select
                  aria-label="Unit"
                  value={unitId}
                  onChange={(e) => setUnitId(e.target.value)}
                  className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                >
                  {(selectedIng?.units ?? []).map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label>Reason</Label>
                <select
                  aria-label="Reason"
                  value={reason}
                  onChange={(e) =>
                    setReason(e.target.value as (typeof WASTAGE_REASONS)[number])
                  }
                  className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                >
                  {WASTAGE_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-end">
                <Button type="submit" className="w-full">
                  Record wastage
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Recent wastage</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Ingredient</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead className="text-right">Quantity</TableHead>
                <TableHead className="text-right">Value</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {movements.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-6 text-center text-muted-foreground">
                    No wastage movements yet.
                  </TableCell>
                </TableRow>
              ) : (
                movements.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell className="font-mono text-xs">{m.businessDate}</TableCell>
                    <TableCell className="font-medium">{m.ingredient.name}</TableCell>
                    <TableCell className="text-xs">{m.reason ?? "—"}</TableCell>
                    <TableCell className="text-right font-mono">
                      {formatFriendlyQty(m.qtyBase, m.ingredient.baseUnit)}
                    </TableCell>
                    <TableCell className="text-right font-mono">
                      {formatSignedRupees(m.valuePaise)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
