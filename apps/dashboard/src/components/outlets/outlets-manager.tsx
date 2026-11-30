"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Archive,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Store,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { readApiClientError } from "@/lib/client-error";
import type {
  BusinessType,
  MePlanSummary,
  OutletRecord,
} from "@/lib/types";

const BUSINESS_TYPE_META: Record<
  BusinessType,
  { label: string; variant: "default" | "secondary" | "outline" }
> = {
  RESTAURANT: { label: "Restaurant", variant: "default" },
  CLOUD_KITCHEN: { label: "Cloud kitchen", variant: "secondary" },
  HYBRID: { label: "Hybrid", variant: "outline" },
};

const GSTIN_REGEX =
  /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

interface OutletsManagerProps {
  initialOutlets: OutletRecord[];
  permissions: string[];
  plan: MePlanSummary | null;
}

interface OutletFormState {
  name: string;
  businessType: BusinessType;
  gstin: string;
  address: string;
}

const EMPTY_FORM: OutletFormState = {
  name: "",
  businessType: "RESTAURANT",
  gstin: "",
  address: "",
};

export function OutletsManager({
  initialOutlets,
  permissions,
  plan,
}: OutletsManagerProps) {
  const router = useRouter();
  const [outlets, setOutlets] = useState<OutletRecord[]>(initialOutlets);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingOutlet, setEditingOutlet] = useState<OutletRecord | null>(null);
  const [form, setForm] = useState<OutletFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [archiveTarget, setArchiveTarget] = useState<OutletRecord | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [isArchiving, setIsArchiving] = useState(false);

  const canManageOutlets = permissions.includes("outlet.manage");
  const atPlanLimit = Boolean(plan && outlets.length >= plan.maxOutlets);

  async function reloadOutlets() {
    setIsRefreshing(true);
    setPageError(null);
    try {
      const response = await fetch("/api/outlets", { cache: "no-store" });
      if (response.status === 401) {
        router.replace("/login?expired=1");
        return;
      }
      if (!response.ok) {
        setPageError(
          await readApiClientError(response, "Could not refresh outlets.")
        );
        return;
      }
      const rows = (await response.json()) as OutletRecord[];
      setOutlets(rows);
    } catch {
      setPageError("Network error while loading outlets.");
    } finally {
      setIsRefreshing(false);
    }
  }

  function openAddDialog() {
    setEditingOutlet(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setFormOpen(true);
  }

  function openEditDialog(outlet: OutletRecord) {
    setEditingOutlet(outlet);
    setForm({
      name: outlet.name,
      businessType: outlet.businessType,
      gstin: outlet.gstin ?? "",
      address: outlet.address ?? "",
    });
    setFormError(null);
    setFormOpen(true);
  }

  async function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSaving) {
      return;
    }
    setFormError(null);

    const trimmedName = form.name.trim();
    const trimmedGstin = form.gstin.trim().toUpperCase();
    const trimmedAddress = form.address.trim();

    if (trimmedName.length < 2) {
      setFormError("Outlet name must be at least 2 characters.");
      return;
    }

    if (trimmedGstin.length > 0 && !GSTIN_REGEX.test(trimmedGstin)) {
      setFormError("GSTIN must be a valid 15-character code, or leave blank.");
      return;
    }

    setIsSaving(true);
    try {
      const url = editingOutlet
        ? `/api/outlets/${editingOutlet.id}`
        : "/api/outlets";
      const method = editingOutlet ? "PATCH" : "POST";

      const payload = editingOutlet
        ? {
            name: trimmedName,
            businessType: form.businessType,
            gstin: trimmedGstin.length > 0 ? trimmedGstin : null,
            address: trimmedAddress.length > 0 ? trimmedAddress : null,
          }
        : {
            name: trimmedName,
            businessType: form.businessType,
            ...(trimmedGstin.length > 0 ? { gstin: trimmedGstin } : {}),
            ...(trimmedAddress.length > 0 ? { address: trimmedAddress } : {}),
          };

      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (response.status === 401) {
        router.replace("/login?expired=1");
        return;
      }

      if (!response.ok) {
        setFormError(
          await readApiClientError(
            response,
            editingOutlet
              ? "Could not update outlet."
              : "Could not create outlet."
          )
        );
        return;
      }

      const saved = (await response.json()) as OutletRecord;
      setOutlets((prev) =>
        editingOutlet
          ? prev.map((row) => (row.id === saved.id ? saved : row))
          : [...prev, saved]
      );
      setFormOpen(false);
    } catch {
      setFormError("Network error. Please check your connection and try again.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleConfirmArchive() {
    if (!archiveTarget || isArchiving) {
      return;
    }
    setIsArchiving(true);
    setArchiveError(null);
    try {
      const response = await fetch(
        `/api/outlets/${archiveTarget.id}/archive`,
        {
          method: "POST",
        }
      );

      if (response.status === 401) {
        router.replace("/login?expired=1");
        return;
      }

      if (!response.ok) {
        setArchiveError(
          await readApiClientError(response, "Could not archive outlet.")
        );
        return;
      }

      setOutlets((prev) => prev.filter((row) => row.id !== archiveTarget.id));
      setArchiveTarget(null);
    } catch {
      setArchiveError("Network error while archiving outlet.");
    } finally {
      setIsArchiving(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Outlets</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage restaurant locations, business types, and outlet codes.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void reloadOutlets()}
            disabled={isRefreshing}
          >
            <RefreshCw
              className={`mr-1.5 size-4 ${isRefreshing ? "animate-spin" : ""}`}
            />
            {isRefreshing ? "Refreshing..." : "Refresh"}
          </Button>

          {canManageOutlets ? (
            <Button type="button" onClick={openAddDialog}>
              <Plus className="mr-1.5 size-4" />
              Add outlet
            </Button>
          ) : null}
        </div>
      </div>

      {atPlanLimit && plan ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <div>
            <p className="font-medium">
              Outlet limit reached ({outlets.length} of {plan.maxOutlets})
            </p>
            <p className="text-xs opacity-90">
              Your {plan.name} plan allows up to {plan.maxOutlets}{" "}
              {plan.maxOutlets === 1 ? "outlet" : "outlets"}. Archive an unused
              outlet or upgrade your plan to add another location.
            </p>
          </div>
        </div>
      ) : null}

      {pageError ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {pageError}
        </div>
      ) : null}

      {outlets.length === 0 ? (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2 text-muted-foreground">
              <Store className="size-5" />
              <CardTitle>No outlets yet</CardTitle>
            </div>
            <CardDescription>
              Add your first kitchen or dining location to start taking orders.
            </CardDescription>
          </CardHeader>
          {canManageOutlets ? (
            <CardContent>
              <Button type="button" onClick={openAddDialog}>
                <Plus className="mr-1.5 size-4" />
                Add your first outlet
              </Button>
            </CardContent>
          ) : null}
        </Card>
      ) : (
        <Card>
          <CardContent className="pt-4">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Code</TableHead>
                  <TableHead>Business type</TableHead>
                  <TableHead>Address</TableHead>
                  <TableHead>GSTIN</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {outlets.map((outlet) => {
                  const typeMeta = BUSINESS_TYPE_META[outlet.businessType];
                  return (
                    <TableRow key={outlet.id}>
                      <TableCell className="font-medium">
                        {outlet.name}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="font-mono">
                          {outlet.code}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant={typeMeta.variant}>
                          {typeMeta.label}
                        </Badge>
                      </TableCell>
                      <TableCell className="max-w-xs truncate text-muted-foreground">
                        {outlet.address || "—"}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {outlet.gstin || "—"}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => openEditDialog(outlet)}
                          >
                            <Pencil className="mr-1 size-3.5" />
                            Edit
                          </Button>
                          {canManageOutlets ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setArchiveError(null);
                                setArchiveTarget(outlet);
                              }}
                            >
                              <Archive className="mr-1 size-3.5" />
                              Archive
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Add / Edit Outlet Dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingOutlet ? "Edit outlet" : "Add outlet"}
            </DialogTitle>
            <DialogDescription>
              {editingOutlet
                ? "Update location details and business type."
                : "Create a new restaurant, cloud kitchen, or hybrid outlet."}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleFormSubmit} className="space-y-4" noValidate>
            <div className="space-y-2">
              <Label htmlFor="outlet-name">Outlet name</Label>
              <Input
                id="outlet-name"
                value={form.name}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, name: event.target.value }))
                }
                placeholder="Koramangala Kitchen"
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="outlet-type">Business type</Label>
              <select
                id="outlet-type"
                value={form.businessType}
                onChange={(event) =>
                  setForm((prev) => ({
                    ...prev,
                    businessType: event.target.value as BusinessType,
                  }))
                }
                className="flex h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <option value="RESTAURANT">Restaurant</option>
                <option value="CLOUD_KITCHEN">Cloud kitchen</option>
                <option value="HYBRID">Hybrid</option>
              </select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="outlet-address">Address (optional)</Label>
              <Input
                id="outlet-address"
                value={form.address}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, address: event.target.value }))
                }
                placeholder="80 Feet Road, Koramangala"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="outlet-gstin">GSTIN (optional)</Label>
              <Input
                id="outlet-gstin"
                value={form.gstin}
                maxLength={15}
                onChange={(event) =>
                  setForm((prev) => ({
                    ...prev,
                    gstin: event.target.value.toUpperCase(),
                  }))
                }
                placeholder="29ABCDE1234F1Z5"
              />
            </div>

            {formError ? (
              <div
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {formError}
              </div>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setFormOpen(false)}
                disabled={isSaving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSaving}>
                {isSaving ? (
                  <>
                    <Loader2 className="mr-2 size-4 animate-spin" />
                    Saving...
                  </>
                ) : editingOutlet ? (
                  "Save changes"
                ) : (
                  "Create outlet"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Archive Confirmation Dialog */}
      <AlertDialog
        open={archiveTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setArchiveTarget(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Archive {archiveTarget?.name ?? "outlet"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Archived outlets are hidden from active operations, while past
              orders and audit records remain preserved.
            </AlertDialogDescription>
          </AlertDialogHeader>

          {archiveError ? (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {archiveError}
            </div>
          ) : null}

          <AlertDialogFooter>
            <AlertDialogCancel disabled={isArchiving}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => void handleConfirmArchive()}
              disabled={isArchiving}
            >
              {isArchiving ? (
                <>
                  <Loader2 className="mr-2 size-4 animate-spin" />
                  Archiving...
                </>
              ) : (
                "Archive outlet"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
