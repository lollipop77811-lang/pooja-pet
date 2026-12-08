"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { rupeesToPaise } from "@restaurant-saas/pricing";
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
import {
  formatFriendlyQty,
  formatSignedRupees,
  type IngredientRecord,
  type PurchaseRecord,
  type SupplierRecord,
} from "@/lib/inventory-types";
import type { OutletSummary } from "@/lib/types";

interface PurchasesManagerProps {
  outlets: OutletSummary[];
  canManage: boolean;
}

interface DraftPurchaseLine {
  ingredientId: string;
  unitId: string;
  qty: string;
  unitPriceRupees: string;
  taxRatePercent: string;
}

export function PurchasesManager({ outlets, canManage }: PurchasesManagerProps) {
  const [tab, setTab] = useState<"purchases" | "suppliers">("purchases");
  const [outletId, setOutletId] = useState(outlets[0]?.id ?? "");
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [ingredients, setIngredients] = useState<IngredientRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // New purchase modal
  const [purchaseOpen, setPurchaseOpen] = useState(false);
  const [supplierId, setSupplierId] = useState("");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(() =>
    new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10),
  );
  const [otherChargesRupees, setOtherChargesRupees] = useState("0");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<DraftPurchaseLine[]>([]);

  // Supplier modal
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<SupplierRecord | null>(null);
  const [supName, setSupName] = useState("");
  const [supPhone, setSupPhone] = useState("");
  const [supGstin, setSupGstin] = useState("");
  const [supAddress, setSupAddress] = useState("");

  const loadAll = useCallback(async () => {
    if (!outletId) return;
    setLoading(true);
    setError(null);
    try {
      const [pRes, sRes, iRes] = await Promise.all([
        fetch(`/api/inventory/purchases?outletId=${outletId}`, { cache: "no-store" }),
        fetch("/api/inventory/suppliers", { cache: "no-store" }),
        fetch("/api/inventory/ingredients", { cache: "no-store" }),
      ]);
      const [pData, sData, iData] = await Promise.all([
        pRes.json(),
        sRes.json(),
        iRes.json(),
      ]);
      if (!pRes.ok) throw new Error(pData.message ?? "Failed to load purchases");
      setPurchases(Array.isArray(pData) ? pData : []);
      setSuppliers(Array.isArray(sData) ? sData : []);
      setIngredients(Array.isArray(iData) ? iData : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load inventory data");
    } finally {
      setLoading(false);
    }
  }, [outletId]);

  useEffect(() => {
    if (!outletId) return;
    let active = true;
    Promise.all([
      fetch(`/api/inventory/purchases?outletId=${outletId}`, { cache: "no-store" }),
      fetch("/api/inventory/suppliers", { cache: "no-store" }),
      fetch("/api/inventory/ingredients", { cache: "no-store" }),
    ])
      .then(async ([pRes, sRes, iRes]) => {
        const [pData, sData, iData] = await Promise.all([
          pRes.json(),
          sRes.json(),
          iRes.json(),
        ]);
        if (!pRes.ok) throw new Error(pData.message ?? "Failed to load purchases");
        if (active) {
          setPurchases(Array.isArray(pData) ? pData : []);
          setSuppliers(Array.isArray(sData) ? sData : []);
          setIngredients(Array.isArray(iData) ? iData : []);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load inventory data");
        }
      });
    return () => {
      active = false;
    };
  }, [outletId]);

  const openNewPurchase = () => {
    const firstSup = suppliers[0]?.id ?? "";
    const firstIng = ingredients[0];
    setSupplierId(firstSup);
    setInvoiceNo(`INV-${Date.now().toString().slice(-6)}`);
    setOtherChargesRupees("0");
    setNotes("");
    setLines(
      firstIng
        ? [
            {
              ingredientId: firstIng.id,
              unitId: firstIng.units[0]?.id ?? "",
              qty: "1",
              unitPriceRupees: "100",
              taxRatePercent: "5",
            },
          ]
        : [],
    );
    setPurchaseOpen(true);
  };

  const addLine = () => {
    const firstIng = ingredients[0];
    if (!firstIng) return;
    setLines((prev) => [
      ...prev,
      {
        ingredientId: firstIng.id,
        unitId: firstIng.units[0]?.id ?? "",
        qty: "1",
        unitPriceRupees: "0",
        taxRatePercent: "0",
      },
    ]);
  };

  const liveTotals = useMemo(() => {
    let subtotalPaise = 0;
    let taxPaise = 0;
    for (const l of lines) {
      const qtyNum = Number(l.qty);
      if (!Number.isFinite(qtyNum) || qtyNum <= 0) continue;
      let pricePaise = 0;
      try {
        pricePaise = rupeesToPaise(l.unitPriceRupees || "0");
      } catch {
        pricePaise = 0;
      }
      const lineSub = Math.round(qtyNum * pricePaise);
      const rateBp = Math.round((Number(l.taxRatePercent) || 0) * 100);
      const lineTax = Math.round((lineSub * rateBp) / 10_000);
      subtotalPaise += lineSub;
      taxPaise += lineTax;
    }
    let otherPaise = 0;
    try {
      otherPaise = rupeesToPaise(otherChargesRupees || "0");
    } catch {
      otherPaise = 0;
    }
    return {
      subtotalPaise,
      taxPaise,
      otherPaise,
      totalPaise: subtotalPaise + taxPaise + otherPaise,
    };
  }, [lines, otherChargesRupees]);

  const submitPurchase = async (postImmediately: boolean) => {
    setError(null);
    try {
      const otherChargesPaise = rupeesToPaise(otherChargesRupees || "0");
      const payloadLines = lines.map((l) => ({
        ingredientId: l.ingredientId,
        unitId: l.unitId,
        qty: l.qty,
        unitPricePaise: rupeesToPaise(l.unitPriceRupees || "0"),
        taxRateBp: Math.round((Number(l.taxRatePercent) || 0) * 100),
      }));

      const createRes = await fetch("/api/inventory/purchases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          outletId,
          supplierId,
          invoiceNo: invoiceNo.trim(),
          invoiceDate,
          otherChargesPaise,
          notes: notes.trim() || undefined,
          lines: payloadLines,
        }),
      });
      const created = await createRes.json();
      if (!createRes.ok) {
        throw new Error(created.message ?? "Could not create purchase");
      }

      if (postImmediately) {
        const postRes = await fetch(`/api/inventory/purchases/${created.id}/post`, {
          method: "POST",
        });
        const posted = await postRes.json();
        if (!postRes.ok) {
          throw new Error(posted.message ?? "Draft saved, but posting failed");
        }
        setNotice("Purchase posted and stock updated.");
      } else {
        setNotice("Purchase saved as draft.");
      }
      setPurchaseOpen(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save purchase");
    }
  };

  const postDraft = async (id: string) => {
    const res = await fetch(`/api/inventory/purchases/${id}/post`, { method: "POST" });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Could not post purchase");
      return;
    }
    setNotice("Purchase posted.");
    await loadAll();
  };

  const cancelPurchase = async (id: string) => {
    const res = await fetch(`/api/inventory/purchases/${id}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Cancelled from dashboard" }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Could not cancel purchase");
      return;
    }
    setNotice("Purchase cancelled.");
    await loadAll();
  };

  const saveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    const url = editingSupplier
      ? `/api/inventory/suppliers/${editingSupplier.id}`
      : "/api/inventory/suppliers";
    const res = await fetch(url, {
      method: editingSupplier ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: supName.trim(),
        phone: supPhone.trim() || undefined,
        gstin: supGstin.trim() || undefined,
        address: supAddress.trim() || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Could not save supplier");
      return;
    }
    setSupplierOpen(false);
    setNotice(editingSupplier ? "Supplier updated." : "Supplier created.");
    await loadAll();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Purchases & Suppliers</h1>
          <p className="text-sm text-muted-foreground">
            Record supplier invoices, update weighted average costs, and manage vendors.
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
          {canManage && tab === "purchases" && (
            <Button onClick={openNewPurchase}>New purchase</Button>
          )}
          {canManage && tab === "suppliers" && (
            <Button
              onClick={() => {
                setEditingSupplier(null);
                setSupName("");
                setSupPhone("");
                setSupGstin("");
                setSupAddress("");
                setSupplierOpen(true);
              }}
            >
              New supplier
            </Button>
          )}
        </div>
      </div>

      <div className="flex gap-2">
        <Button
          variant={tab === "purchases" ? "default" : "outline"}
          size="sm"
          onClick={() => setTab("purchases")}
        >
          Purchases
        </Button>
        <Button
          variant={tab === "suppliers" ? "default" : "outline"}
          size="sm"
          onClick={() => setTab("suppliers")}
        >
          Suppliers ({suppliers.length})
        </Button>
      </div>

      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
      )}
      {notice && (
        <p className="rounded-md bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700">{notice}</p>
      )}

      {tab === "purchases" ? (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Invoice #</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Supplier</TableHead>
                  <TableHead>Lines</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                      Loading purchases...
                    </TableCell>
                  </TableRow>
                ) : purchases.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                      No purchases yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  purchases.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="font-mono font-medium">{p.invoiceNo}</TableCell>
                      <TableCell className="font-mono text-xs">{p.invoiceDate}</TableCell>
                      <TableCell>{p.supplier.name}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {p.lines
                          .map((l) => `${l.ingredient.name} (${formatFriendlyQty(l.qtyBase, l.ingredient.baseUnit)})`)
                          .join(", ")}
                      </TableCell>
                      <TableCell className="text-right font-mono">
                        {formatSignedRupees(p.totalPaise)}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            p.status === "POSTED"
                              ? "default"
                              : p.status === "CANCELLED"
                                ? "destructive"
                                : "secondary"
                          }
                        >
                          {p.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        {canManage && (
                          <div className="flex justify-end gap-1">
                            {p.status === "DRAFT" && (
                              <Button size="sm" variant="outline" onClick={() => void postDraft(p.id)}>
                                Post
                              </Button>
                            )}
                            {p.status === "POSTED" && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-destructive"
                                onClick={() => void cancelPurchase(p.id)}
                              >
                                Cancel
                              </Button>
                            )}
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
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead>GSTIN</TableHead>
                  <TableHead>Address</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {suppliers.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="font-medium">{s.name}</TableCell>
                    <TableCell>{s.phone ?? "—"}</TableCell>
                    <TableCell className="font-mono text-xs">{s.gstin ?? "—"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {s.address ?? "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      {canManage && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setEditingSupplier(s);
                            setSupName(s.name);
                            setSupPhone(s.phone ?? "");
                            setSupGstin(s.gstin ?? "");
                            setSupAddress(s.address ?? "");
                            setSupplierOpen(true);
                          }}
                        >
                          Edit
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Dialog open={purchaseOpen} onOpenChange={setPurchaseOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>New purchase invoice</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="pur-sup">Supplier</Label>
                <select
                  id="pur-sup"
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                >
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="pur-inv">Invoice No</Label>
                <Input
                  id="pur-inv"
                  value={invoiceNo}
                  onChange={(e) => setInvoiceNo(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="pur-date">Invoice Date</Label>
                <Input
                  id="pur-date"
                  type="date"
                  value={invoiceDate}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Lines</Label>
                <Button type="button" size="sm" variant="outline" onClick={addLine}>
                  + Add line
                </Button>
              </div>
              {lines.map((line, idx) => {
                const ing = ingredients.find((i) => i.id === line.ingredientId);
                return (
                  <div key={idx} className="grid grid-cols-12 gap-2">
                    <select
                      aria-label="Ingredient"
                      value={line.ingredientId}
                      onChange={(e) => {
                        const nextIng = ingredients.find((i) => i.id === e.target.value);
                        setLines((prev) =>
                          prev.map((row, i) =>
                            i === idx
                              ? {
                                  ...row,
                                  ingredientId: e.target.value,
                                  unitId: nextIng?.units[0]?.id ?? "",
                                }
                              : row,
                          ),
                        );
                      }}
                      className="col-span-4 h-9 rounded-md border bg-background px-2 text-sm"
                    >
                      {ingredients.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.name}
                        </option>
                      ))}
                    </select>
                    <Input
                      aria-label="Quantity"
                      type="number"
                      step="0.001"
                      value={line.qty}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, qty: e.target.value } : row)),
                        )
                      }
                      className="col-span-2"
                    />
                    <select
                      aria-label="Unit"
                      value={line.unitId}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, unitId: e.target.value } : row)),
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
                      aria-label="Unit Price (₹)"
                      placeholder="Price ₹"
                      value={line.unitPriceRupees}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, unitPriceRupees: e.target.value } : row,
                          ),
                        )
                      }
                      className="col-span-2"
                    />
                    <Input
                      aria-label="GST %"
                      placeholder="GST %"
                      value={line.taxRatePercent}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, taxRatePercent: e.target.value } : row,
                          ),
                        )
                      }
                      className="col-span-2"
                    />
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="pur-other">Other charges (₹)</Label>
                <Input
                  id="pur-other"
                  value={otherChargesRupees}
                  onChange={(e) => setOtherChargesRupees(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="pur-notes">Notes</Label>
                <Input
                  id="pur-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
            </div>

            <Card className="bg-muted/40">
              <CardHeader className="py-3">
                <CardTitle className="flex flex-wrap justify-between text-sm font-medium">
                  <span>Subtotal: {formatSignedRupees(liveTotals.subtotalPaise)}</span>
                  <span>GST: {formatSignedRupees(liveTotals.taxPaise)}</span>
                  <span>Other: {formatSignedRupees(liveTotals.otherPaise)}</span>
                  <span className="font-semibold">
                    Total: {formatSignedRupees(liveTotals.totalPaise)}
                  </span>
                </CardTitle>
              </CardHeader>
            </Card>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPurchaseOpen(false)}>
              Cancel
            </Button>
            <Button type="button" variant="secondary" onClick={() => void submitPurchase(false)}>
              Save as draft
            </Button>
            <Button type="button" onClick={() => void submitPurchase(true)}>
              Save &amp; post
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={supplierOpen} onOpenChange={setSupplierOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingSupplier ? "Edit supplier" : "New supplier"}</DialogTitle>
          </DialogHeader>
          <form onSubmit={saveSupplier} className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="sup-name">Name</Label>
              <Input
                id="sup-name"
                value={supName}
                onChange={(e) => setSupName(e.target.value)}
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="sup-phone">Phone</Label>
                <Input id="sup-phone" value={supPhone} onChange={(e) => setSupPhone(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="sup-gstin">GSTIN</Label>
                <Input id="sup-gstin" value={supGstin} onChange={(e) => setSupGstin(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="sup-addr">Address</Label>
              <Input id="sup-addr" value={supAddress} onChange={(e) => setSupAddress(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setSupplierOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Save supplier</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
