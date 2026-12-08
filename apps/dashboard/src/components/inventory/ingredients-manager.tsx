"use client";

import { useCallback, useEffect, useState } from "react";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type {
  IngredientBaseUnit,
  IngredientRecord,
} from "@/lib/inventory-types";
import type { OutletSummary } from "@/lib/types";

interface IngredientsManagerProps {
  outlets: OutletSummary[];
  canManage: boolean;
}

export function IngredientsManager({ outlets, canManage }: IngredientsManagerProps) {
  const [ingredients, setIngredients] = useState<IngredientRecord[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create / Edit dialog
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<IngredientRecord | null>(null);
  const [name, setName] = useState("");
  const [sku, setSku] = useState("");
  const [baseUnit, setBaseUnit] = useState<IngredientBaseUnit>("G");
  const [category, setCategory] = useState("General");

  // Extra unit dialog
  const [unitTarget, setUnitTarget] = useState<IngredientRecord | null>(null);
  const [unitName, setUnitName] = useState("");
  const [unitFactor, setUnitFactor] = useState("");

  // Outlet reorder dialog
  const [reorderTarget, setReorderTarget] = useState<IngredientRecord | null>(null);
  const [reorderOutletId, setReorderOutletId] = useState(outlets[0]?.id ?? "");
  const [reorderLevel, setReorderLevel] = useState("0");
  const [parLevel, setParLevel] = useState("");

  // Import state
  const [importJobId, setImportJobId] = useState<string | null>(null);
  const [importSummary, setImportSummary] = useState<{
    totalRows: number;
    validRows: number;
    errorCount: number;
  } | null>(null);
  const [importErrors, setImportErrors] = useState<Array<{ row: number; message: string }>>([]);

  const loadIngredients = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const q = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : "";
      const res = await fetch(`/api/inventory/ingredients${q}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? "Failed to load ingredients");
      setIngredients(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load ingredients");
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    let active = true;
    const q = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : "";
    fetch(`/api/inventory/ingredients${q}`, { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.message ?? "Failed to load ingredients");
        if (active) {
          setIngredients(Array.isArray(data) ? data : []);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load ingredients");
        }
      });
    return () => {
      active = false;
    };
  }, [search]);

  const openCreate = () => {
    setEditing(null);
    setName("");
    setSku("");
    setBaseUnit("G");
    setCategory("General");
    setFormOpen(true);
  };

  const openEdit = (ing: IngredientRecord) => {
    setEditing(ing);
    setName(ing.name);
    setSku(ing.sku ?? "");
    setBaseUnit(ing.baseUnit);
    setCategory(ing.category);
    setFormOpen(true);
  };

  const saveIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const url = editing
      ? `/api/inventory/ingredients/${editing.id}`
      : "/api/inventory/ingredients";
    const method = editing ? "PATCH" : "POST";
    const body = editing
      ? { name: name.trim(), sku: sku.trim() || null, category: category.trim() }
      : { name: name.trim(), sku: sku.trim() || undefined, baseUnit, category: category.trim() };

    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Could not save ingredient");
      return;
    }
    setFormOpen(false);
    setNotice(editing ? "Ingredient updated." : "Ingredient created.");
    await loadIngredients();
  };

  const archiveIngredient = async (id: string) => {
    const res = await fetch(`/api/inventory/ingredients/${id}/archive`, { method: "POST" });
    if (!res.ok) {
      const data = await res.json();
      setError(data.message ?? "Could not archive ingredient");
      return;
    }
    setNotice("Ingredient archived.");
    await loadIngredients();
  };

  const addUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unitTarget) return;
    const res = await fetch(`/api/inventory/ingredients/${unitTarget.id}/units`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: unitName.trim(), factor: unitFactor.trim() }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Could not add unit");
      return;
    }
    setUnitTarget(null);
    setUnitName("");
    setUnitFactor("");
    setNotice("Unit added.");
    await loadIngredients();
  };

  const saveReorder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reorderTarget || !reorderOutletId) return;
    const res = await fetch(
      `/api/inventory/ingredients/${reorderTarget.id}/outlets/${reorderOutletId}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reorderLevel: reorderLevel.trim() || "0",
          ...(parLevel.trim() ? { parLevel: parLevel.trim() } : {}),
          isTracked: true,
        }),
      },
    );
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Could not save reorder level");
      return;
    }
    setReorderTarget(null);
    setNotice("Reorder level updated.");
    await loadIngredients();
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch("/api/inventory/ingredients/import/preview", {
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
    const res = await fetch(`/api/inventory/ingredients/import/${importJobId}/confirm`, {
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
    setNotice("Ingredients imported.");
    await loadIngredients();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Ingredients</h1>
          <p className="text-sm text-muted-foreground">
            Manage raw materials, conversion units, outlet reorder levels, and bulk import/export.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            type="button"
            onClick={() => {
              window.location.href = "/api/inventory/ingredients/export?format=xlsx";
            }}
          >
            Export Excel
          </Button>
          <Button
            variant="outline"
            type="button"
            onClick={() => {
              window.location.href = "/api/inventory/ingredients/export?format=csv";
            }}
          >
            Export CSV
          </Button>
          {canManage && (
            <Button onClick={openCreate}>New ingredient</Button>
          )}
        </div>
      </div>

      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
      )}
      {notice && (
        <p className="rounded-md bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700">{notice}</p>
      )}

      {canManage && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Import ingredients (Excel / CSV)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <Input type="file" accept=".xlsx,.csv" onChange={handleImportFile} className="max-w-sm" />
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onClick={() => {
                  window.location.href = "/api/inventory/ingredients/import/template?format=csv";
                }}
              >
                Download template
              </Button>
            </div>
            {importSummary && (
              <div className="flex flex-wrap items-center gap-3 text-sm">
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

      <div className="flex items-center gap-3">
        <Input
          placeholder="Search ingredients..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-xs"
        />
      </div>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Base Unit</TableHead>
                <TableHead>Units</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                    Loading ingredients...
                  </TableCell>
                </TableRow>
              ) : ingredients.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                    No ingredients yet.
                  </TableCell>
                </TableRow>
              ) : (
                ingredients.map((ing) => (
                  <TableRow key={ing.id}>
                    <TableCell className="font-medium">
                      <div>{ing.name}</div>
                      {ing.sku && <div className="text-xs text-muted-foreground">{ing.sku}</div>}
                    </TableCell>
                    <TableCell>{ing.category}</TableCell>
                    <TableCell>
                      <Badge variant="outline">{ing.baseUnit}</Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {ing.units.map((u) => `${u.name} (${u.factor})`).join(", ")}
                    </TableCell>
                    <TableCell className="text-right">
                      {canManage && (
                        <div className="flex justify-end gap-1">
                          <Button variant="ghost" size="sm" onClick={() => openEdit(ing)}>
                            Edit
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setUnitTarget(ing)}
                          >
                            + Unit
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setReorderTarget(ing);
                              const existing = ing.outletConfigs.find(
                                (c) => c.outletId === reorderOutletId,
                              );
                              setReorderLevel(existing?.reorderLevel ?? "0");
                              setParLevel(existing?.parLevel ?? "");
                            }}
                          >
                            Reorder
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive"
                            onClick={() => void archiveIngredient(ing.id)}
                          >
                            Archive
                          </Button>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "Edit ingredient" : "New ingredient"}</DialogTitle>
          </DialogHeader>
          <form onSubmit={saveIngredient} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="ing-name">Name</Label>
              <Input
                id="ing-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="ing-cat">Category</Label>
                <Input
                  id="ing-cat"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ing-sku">SKU (optional)</Label>
                <Input id="ing-sku" value={sku} onChange={(e) => setSku(e.target.value)} />
              </div>
            </div>
            {!editing && (
              <div className="space-y-1.5">
                <Label htmlFor="ing-base">Base Unit</Label>
                <select
                  id="ing-base"
                  value={baseUnit}
                  onChange={(e) => setBaseUnit(e.target.value as IngredientBaseUnit)}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                >
                  <option value="G">Grams (G)</option>
                  <option value="ML">Millilitres (ML)</option>
                  <option value="PC">Pieces (PC)</option>
                </select>
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">{editing ? "Save changes" : "Create ingredient"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(unitTarget)} onOpenChange={(o) => !o && setUnitTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add unit for {unitTarget?.name}</DialogTitle>
          </DialogHeader>
          <form onSubmit={addUnit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="unit-name">Unit name (e.g. box, tin)</Label>
              <Input
                id="unit-name"
                value={unitName}
                onChange={(e) => setUnitName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="unit-factor">
                Conversion factor (in {unitTarget?.baseUnit})
              </Label>
              <Input
                id="unit-factor"
                type="number"
                step="0.001"
                value={unitFactor}
                onChange={(e) => setUnitFactor(e.target.value)}
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setUnitTarget(null)}>
                Cancel
              </Button>
              <Button type="submit">Add unit</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(reorderTarget)} onOpenChange={(o) => !o && setReorderTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reorder level — {reorderTarget?.name}</DialogTitle>
          </DialogHeader>
          <form onSubmit={saveReorder} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="reorder-outlet">Outlet</Label>
              <select
                id="reorder-outlet"
                value={reorderOutletId}
                onChange={(e) => setReorderOutletId(e.target.value)}
                className="h-9 w-full rounded-md border bg-background px-3 text-sm"
              >
                {outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="reorder-lvl">
                  Reorder level ({reorderTarget?.baseUnit})
                </Label>
                <Input
                  id="reorder-lvl"
                  type="number"
                  step="0.001"
                  value={reorderLevel}
                  onChange={(e) => setReorderLevel(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="par-lvl">Par level (optional)</Label>
                <Input
                  id="par-lvl"
                  type="number"
                  step="0.001"
                  value={parLevel}
                  onChange={(e) => setParLevel(e.target.value)}
                />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setReorderTarget(null)}>
                Cancel
              </Button>
              <Button type="submit">Save</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
