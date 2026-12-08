"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  formatSignedRupees,
  getFoodCostTone,
  type IngredientRecord,
  type RecipeItemRecord,
  type StockItemRecord,
} from "@/lib/inventory-types";
import type { OutletSummary } from "@/lib/types";

interface RecipesManagerProps {
  outlets: OutletSummary[];
  canEdit: boolean;
}

interface EditableRecipeLine {
  ingredientId: string;
  unitId: string;
  qty: string;
  wastagePct: string;
}

export function RecipesManager({ outlets, canEdit }: RecipesManagerProps) {
  const [outletId, setOutletId] = useState(outlets[0]?.id ?? "");
  const [recipes, setRecipes] = useState<RecipeItemRecord[]>([]);
  const [ingredients, setIngredients] = useState<IngredientRecord[]>([]);
  const [stockByIng, setStockByIng] = useState<Map<string, StockItemRecord>>(new Map());
  const [missingOnly, setMissingOnly] = useState(false);
  const [treeSearch, setTreeSearch] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  // Editor state
  const [editLines, setEditLines] = useState<EditableRecipeLine[]>([]);
  const [notes, setNotes] = useState("");
  const [ingSearch, setIngSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Copy modal
  const [copyOpen, setCopyOpen] = useState(false);
  const [copyFromVariantId, setCopyFromVariantId] = useState("");
  const [copyMultiplier, setCopyMultiplier] = useState("1");

  // Import state
  const [importJobId, setImportJobId] = useState<string | null>(null);
  const [importErrors, setImportErrors] = useState<Array<{ row: number; message: string }>>([]);
  const [importSummary, setImportSummary] = useState<{
    totalRows: number;
    validRows: number;
    errorCount: number;
  } | null>(null);

  const selectItem = useCallback(
    (item: RecipeItemRecord, ingList: IngredientRecord[]) => {
      setSelectedKey(`${item.targetType}:${item.targetId}`);
      setNotes(item.notes ?? "");
      setEditLines(
        item.lines.map((l) => {
          const ing = ingList.find((i) => i.id === l.ingredientId);
          const baseUnitObj =
            ing?.units.find((u) => u.name.toUpperCase() === l.baseUnit) ?? ing?.units[0];
          return {
            ingredientId: l.ingredientId,
            unitId: baseUnitObj?.id ?? "",
            qty: l.qtyBase,
            wastagePct: String((l.wastageBp / 100).toFixed(2).replace(/\.?0+$/, "") || "0"),
          };
        }),
      );
    },
    [],
  );

  const loadAll = useCallback(async () => {
    if (!outletId) return;
    setError(null);
    const [recRes, ingRes, stkRes] = await Promise.all([
      fetch(`/api/inventory/recipes?outletId=${outletId}`, { cache: "no-store" }),
      fetch("/api/inventory/ingredients", { cache: "no-store" }),
      fetch(`/api/inventory/stock?outletId=${outletId}`, { cache: "no-store" }),
    ]);
    const [recData, ingData, stkData] = await Promise.all([
      recRes.json(),
      ingRes.json(),
      stkRes.json(),
    ]);

    if (!recRes.ok) {
      setError(recData.message ?? "Failed to load recipes");
      return;
    }
    const items: RecipeItemRecord[] = Array.isArray(recData.items) ? recData.items : [];
    const ingList: IngredientRecord[] = Array.isArray(ingData) ? ingData : [];
    setRecipes(items);
    setIngredients(ingList);
    if (Array.isArray(stkData)) {
      setStockByIng(new Map(stkData.map((s: StockItemRecord) => [s.ingredientId, s])));
    }
    if (!selectedKey && items.length > 0) {
      selectItem(items[0], ingList);
    } else if (selectedKey) {
      const updated = items.find((i) => `${i.targetType}:${i.targetId}` === selectedKey);
      if (updated) {
        selectItem(updated, ingList);
      }
    }
  }, [outletId, selectedKey, selectItem]);

  useEffect(() => {
    if (!outletId) return;
    let active = true;
    Promise.all([
      fetch(`/api/inventory/recipes?outletId=${outletId}`, { cache: "no-store" }),
      fetch("/api/inventory/ingredients", { cache: "no-store" }),
      fetch(`/api/inventory/stock?outletId=${outletId}`, { cache: "no-store" }),
    ])
      .then(async ([recRes, ingRes, stkRes]) => {
        const [recData, ingData, stkData] = await Promise.all([
          recRes.json(),
          ingRes.json(),
          stkRes.json(),
        ]);
        if (!recRes.ok) throw new Error(recData.message ?? "Failed to load recipes");
        if (!active) return;
        const items: RecipeItemRecord[] = Array.isArray(recData.items) ? recData.items : [];
        const ingList: IngredientRecord[] = Array.isArray(ingData) ? ingData : [];
        setRecipes(items);
        setIngredients(ingList);
        if (Array.isArray(stkData)) {
          setStockByIng(new Map(stkData.map((s: StockItemRecord) => [s.ingredientId, s])));
        }
        if (items.length > 0) {
          selectItem(items[0], ingList);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load recipes");
        }
      });
    return () => {
      active = false;
    };
  }, [outletId, selectItem]);

  const selectedItem = useMemo(
    () => recipes.find((r) => `${r.targetType}:${r.targetId}` === selectedKey) ?? null,
    [recipes, selectedKey],
  );

  const visibleRecipes = useMemo(() => {
    const q = treeSearch.trim().toLowerCase();
    return recipes.filter((r) => {
      if (missingOnly && r.hasRecipe) return false;
      if (
        q &&
        !r.name.toLowerCase().includes(q) &&
        !(r.itemName ?? "").toLowerCase().includes(q) &&
        !(r.categoryName ?? "").toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [recipes, missingOnly, treeSearch]);

  const groupedTree = useMemo(() => {
    const map = new Map<string, RecipeItemRecord[]>();
    for (const r of visibleRecipes) {
      const cat = r.categoryName ?? "Other";
      const arr = map.get(cat) ?? [];
      arr.push(r);
      map.set(cat, arr);
    }
    return Array.from(map.entries());
  }, [visibleRecipes]);

  const filteredIngredients = useMemo(() => {
    const q = ingSearch.trim().toLowerCase();
    if (!q) return ingredients;
    return ingredients.filter((i) => i.name.toLowerCase().includes(q));
  }, [ingredients, ingSearch]);

  const liveCostPaise = useMemo(() => {
    let total = 0;
    for (const l of editLines) {
      const ing = ingredients.find((i) => i.id === l.ingredientId);
      const unit = ing?.units.find((u) => u.id === l.unitId);
      const stk = stockByIng.get(l.ingredientId);
      const qtyNum = Number(l.qty);
      const factor = Number(unit?.factor ?? 1);
      const avgCost = Number(stk?.avgCostPaise ?? 0);
      const wastageMult = 1 + (Number(l.wastagePct) || 0) / 100;
      if (Number.isFinite(qtyNum) && qtyNum > 0) {
        total += qtyNum * factor * wastageMult * avgCost;
      }
    }
    return Math.round(total);
  }, [editLines, ingredients, stockByIng]);

  const addIngredientLine = (ing: IngredientRecord) => {
    if (editLines.some((l) => l.ingredientId === ing.id)) return;
    setEditLines((prev) => [
      ...prev,
      {
        ingredientId: ing.id,
        unitId: ing.units[0]?.id ?? "",
        qty: "1",
        wastagePct: "0",
      },
    ]);
  };

  const saveRecipe = async () => {
    if (!selectedItem) return;
    setError(null);
    setNotice(null);
    const endpoint =
      selectedItem.targetType === "VARIANT"
        ? `/api/inventory/recipes/variant/${selectedItem.targetId}?outletId=${outletId}`
        : `/api/inventory/recipes/addon/${selectedItem.targetId}?outletId=${outletId}`;

    const res = await fetch(endpoint, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        notes: notes.trim() || undefined,
        lines: editLines.map((l) => ({
          ingredientId: l.ingredientId,
          unitId: l.unitId,
          qty: l.qty,
          wastageBp: Math.round((Number(l.wastagePct) || 0) * 100),
        })),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Could not save recipe");
      return;
    }
    setNotice("Recipe saved.");
    await loadAll();
  };

  const submitCopy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem || selectedItem.targetType !== "VARIANT") return;
    const res = await fetch(`/api/inventory/recipes/copy?outletId=${outletId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fromVariantId: copyFromVariantId,
        toVariantId: selectedItem.targetId,
        multiplier: copyMultiplier,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Could not copy recipe");
      return;
    }
    setCopyOpen(false);
    setNotice("Recipe copied.");
    await loadAll();
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch("/api/inventory/recipes/import/preview", {
      method: "POST",
      body: fd,
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Import preview failed");
      return;
    }
    setImportJobId(data.jobId);
    setImportSummary(data.summary);
    setImportErrors(data.errors ?? []);
  };

  const confirmImport = async () => {
    if (!importJobId) return;
    const res = await fetch(`/api/inventory/recipes/import/${importJobId}/confirm`, {
      method: "POST",
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Import confirm failed");
      return;
    }
    setImportJobId(null);
    setImportSummary(null);
    setImportErrors([]);
    setNotice("Recipes imported.");
    await loadAll();
  };

  const variantsWithRecipes = useMemo(
    () => recipes.filter((r) => r.targetType === "VARIANT" && r.hasRecipe),
    [recipes],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Recipes &amp; Food Cost</h1>
          <p className="text-sm text-muted-foreground">
            Cost dishes from current outlet average ingredient costs and track food cost % per channel.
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

      {canEdit && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Import recipes (Excel / CSV)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <Input type="file" accept=".xlsx,.csv" onChange={handleImportFile} className="max-w-sm" />
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onClick={() => {
                  window.location.href = "/api/inventory/recipes/import/template?format=csv";
                }}
              >
                Download template
              </Button>
            </div>
            {importSummary && (
              <div className="flex items-center gap-3 text-sm">
                <span>
                  Rows: {importSummary.totalRows}, Valid: {importSummary.validRows}, Errors:{" "}
                  {importSummary.errorCount}
                </span>
                {importSummary.errorCount === 0 && (
                  <Button size="sm" onClick={() => void confirmImport()}>
                    Confirm import
                  </Button>
                )}
              </div>
            )}
            {importErrors.length > 0 && (
              <ul className="list-disc pl-5 text-xs text-destructive">
                {importErrors.map((err) => (
                  <li key={`${err.row}-${err.message}`}>
                    Row {err.row}: {err.message}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-4">
          <CardHeader className="space-y-3 pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="text-base">Menu tree</CardTitle>
              <label className="flex items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  checked={missingOnly}
                  onChange={(e) => setMissingOnly(e.target.checked)}
                />
                Missing recipe only
              </label>
            </div>
            <Input
              placeholder="Filter dishes..."
              value={treeSearch}
              onChange={(e) => setTreeSearch(e.target.value)}
            />
          </CardHeader>
          <CardContent className="max-h-[540px] space-y-4 overflow-y-auto">
            {groupedTree.map(([cat, list]) => (
              <div key={cat} className="space-y-1">
                <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {cat}
                </div>
                {list.map((item) => {
                  const key = `${item.targetType}:${item.targetId}`;
                  const active = key === selectedKey;
                  const tone = getFoodCostTone(item.defaultFoodCostPercent);
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => selectItem(item, ingredients)}
                      className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-sm transition-colors ${
                        active ? "bg-primary/10 font-medium" : "hover:bg-muted"
                      }`}
                    >
                      <span className="truncate">
                        {item.itemName} — {item.name}
                      </span>
                      {!item.hasRecipe ? (
                        <Badge variant="outline" className="text-xs">
                          Missing
                        </Badge>
                      ) : (
                        <Badge className={tone.className}>{tone.label}</Badge>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="lg:col-span-8">
          {!selectedItem ? (
            <CardContent className="py-12 text-center text-muted-foreground">
              Select a dish variant or add-on from the menu tree.
            </CardContent>
          ) : (
            <>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-lg">
                    {selectedItem.itemName} — {selectedItem.name}
                  </CardTitle>
                  <p className="text-xs text-muted-foreground">
                    Live theoretical cost: <span className="font-mono font-semibold">{formatSignedRupees(liveCostPaise)}</span>
                  </p>
                </div>
                <div className="flex gap-2">
                  {canEdit && selectedItem.targetType === "VARIANT" && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setCopyFromVariantId(variantsWithRecipes[0]?.targetId ?? "");
                        setCopyMultiplier("1");
                        setCopyOpen(true);
                      }}
                    >
                      Copy from...
                    </Button>
                  )}
                  {canEdit && (
                    <Button size="sm" onClick={() => void saveRecipe()}>
                      Save recipe
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="flex flex-wrap gap-2">
                  {selectedItem.channelPrices.map((cp) => {
                    const pct =
                      cp.netSellingPricePaise > 0
                        ? (liveCostPaise / cp.netSellingPricePaise) * 100
                        : null;
                    const tone = getFoodCostTone(pct);
                    return (
                      <div key={cp.channelCode} className="rounded-md border px-3 py-1.5 text-xs">
                        <div className="font-medium">{cp.channelName}</div>
                        <div className="mt-0.5 flex items-center gap-2">
                          <span className="font-mono text-muted-foreground">
                            Net {formatSignedRupees(cp.netSellingPricePaise)}
                          </span>
                          <Badge className={tone.className}>{tone.label}</Badge>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {canEdit && (
                  <div className="space-y-2 rounded-md border p-3">
                    <Label className="text-xs">Add ingredient to recipe</Label>
                    <Input
                      placeholder="Search ingredient..."
                      value={ingSearch}
                      onChange={(e) => setIngSearch(e.target.value)}
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {filteredIngredients.slice(0, 8).map((ing) => (
                        <Button
                          key={ing.id}
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => addIngredientLine(ing)}
                        >
                          + {ing.name}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  {editLines.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No ingredients in this recipe yet.</p>
                  ) : (
                    editLines.map((line, idx) => {
                      const ing = ingredients.find((i) => i.id === line.ingredientId);
                      return (
                        <div key={line.ingredientId} className="grid grid-cols-12 items-center gap-2">
                          <div className="col-span-4 text-sm font-medium">
                            {ing?.name ?? line.ingredientId}
                          </div>
                          <Input
                            aria-label="Quantity"
                            type="number"
                            step="0.001"
                            disabled={!canEdit}
                            value={line.qty}
                            onChange={(e) =>
                              setEditLines((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, qty: e.target.value } : r)),
                              )
                            }
                            className="col-span-2"
                          />
                          <select
                            aria-label="Unit"
                            disabled={!canEdit}
                            value={line.unitId}
                            onChange={(e) =>
                              setEditLines((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, unitId: e.target.value } : r)),
                              )
                            }
                            className="col-span-2 h-9 rounded-md border bg-background px-2 text-sm"
                          >
                            {(ing?.units ?? []).map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.name}
                              </option>
                            ))}
                          </select>
                          <Input
                            aria-label="Wastage %"
                            type="number"
                            step="0.1"
                            disabled={!canEdit}
                            value={line.wastagePct}
                            onChange={(e) =>
                              setEditLines((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, wastagePct: e.target.value } : r,
                                ),
                              )
                            }
                            placeholder="Wastage %"
                            className="col-span-2"
                          />
                          {canEdit && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="col-span-2 text-destructive"
                              onClick={() =>
                                setEditLines((prev) => prev.filter((_, i) => i !== idx))
                              }
                            >
                              Remove
                            </Button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="space-y-1">
                  <Label htmlFor="rec-notes">Preparation notes</Label>
                  <Input
                    id="rec-notes"
                    disabled={!canEdit}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Optional prep notes..."
                  />
                </div>
              </CardContent>
            </>
          )}
        </Card>
      </div>

      <Dialog open={copyOpen} onOpenChange={setCopyOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Copy recipe to {selectedItem?.itemName} — {selectedItem?.name}</DialogTitle>
          </DialogHeader>
          <form onSubmit={submitCopy} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="copy-src">Source variant</Label>
              <select
                id="copy-src"
                value={copyFromVariantId}
                onChange={(e) => setCopyFromVariantId(e.target.value)}
                className="h-9 w-full rounded-md border bg-background px-3 text-sm"
              >
                {variantsWithRecipes.map((v) => (
                  <option key={v.targetId} value={v.targetId}>
                    {v.itemName} — {v.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="copy-mult">Multiplier (e.g. 2 for Full = Half x 2)</Label>
              <Input
                id="copy-mult"
                type="number"
                step="0.01"
                value={copyMultiplier}
                onChange={(e) => setCopyMultiplier(e.target.value)}
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCopyOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Copy recipe</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
