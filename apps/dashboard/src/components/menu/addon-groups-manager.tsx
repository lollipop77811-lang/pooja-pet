"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Loader2,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { formatRupees, rupeesToPaise } from "@restaurant-saas/pricing";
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
import { readApiClientError } from "@/lib/client-error";
import type { AddonGroupRecord, FoodType } from "@/lib/types";

function paiseToRupeesInput(paise: number): string {
  const safe = Math.max(0, Math.trunc(paise));
  const padded = String(safe).padStart(3, "0");
  return `${padded.slice(0, -2)}.${padded.slice(-2)}`;
}

interface AddonDraft {
  key: string;
  id?: string;
  name: string;
  priceRs: string;
  foodType: FoodType;
}

interface AddonGroupsManagerProps {
  initialGroups: AddonGroupRecord[];
}

export function AddonGroupsManager({ initialGroups }: AddonGroupsManagerProps) {
  const router = useRouter();
  const [groups, setGroups] = useState<AddonGroupRecord[]>(initialGroups);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageNotice, setPageNotice] = useState<string | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<AddonGroupRecord | null>(
    null
  );
  const [nameInput, setNameInput] = useState("");
  const [minSelectInput, setMinSelectInput] = useState("0");
  const [maxSelectInput, setMaxSelectInput] = useState("1");
  const [addonsDraft, setAddonsDraft] = useState<AddonDraft[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [archiveTarget, setArchiveTarget] = useState<AddonGroupRecord | null>(
    null
  );
  const [isArchiving, setIsArchiving] = useState(false);

  function openCreateDialog() {
    setEditingGroup(null);
    setNameInput("");
    setMinSelectInput("0");
    setMaxSelectInput("1");
    setAddonsDraft([
      { key: `a-${Date.now()}`, name: "", priceRs: "0.00", foodType: "VEG" },
    ]);
    setFormError(null);
    setDialogOpen(true);
  }

  function openEditDialog(group: AddonGroupRecord) {
    setEditingGroup(group);
    setNameInput(group.name);
    setMinSelectInput(String(group.minSelect));
    setMaxSelectInput(String(group.maxSelect));
    setAddonsDraft(
      group.addons.map((a, idx) => ({
        key: a.id || `a-${idx}`,
        id: a.id,
        name: a.name,
        priceRs: paiseToRupeesInput(a.pricePaise),
        foodType: a.foodType,
      }))
    );
    setFormError(null);
    setDialogOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    const trimmedName = nameInput.trim();
    if (!trimmedName) {
      setFormError("Please enter an add-on group name.");
      return;
    }

    const minSelect = Number.parseInt(minSelectInput, 10);
    const maxSelect = Number.parseInt(maxSelectInput, 10);
    if (
      !Number.isInteger(minSelect) ||
      minSelect < 0 ||
      !Number.isInteger(maxSelect) ||
      maxSelect < 0
    ) {
      setFormError("Min and max selection must be non-negative whole numbers.");
      return;
    }
    if (minSelect > maxSelect) {
      setFormError("Minimum selection cannot be greater than maximum selection.");
      return;
    }

    const seenNames = new Set<string>();
    const addonsPayload: Array<{
      id?: string;
      name: string;
      pricePaise: number;
      foodType: FoodType;
    }> = [];

    for (const a of addonsDraft) {
      const aName = a.name.trim();
      if (!aName) {
        setFormError("Every add-on must have a name.");
        return;
      }
      const lower = aName.toLowerCase();
      if (seenNames.has(lower)) {
        setFormError(`Duplicate add-on name "${aName}".`);
        return;
      }
      seenNames.add(lower);

      let pricePaise: number;
      try {
        pricePaise = rupeesToPaise(a.priceRs);
      } catch {
        setFormError(
          `Enter a valid rupee price (0 or more, up to 2 decimals) for "${aName}".`
        );
        return;
      }

      addonsPayload.push({
        ...(a.id ? { id: a.id } : {}),
        name: aName,
        pricePaise,
        foodType: a.foodType,
      });
    }

    setIsSaving(true);
    setFormError(null);
    setPageError(null);
    setPageNotice(null);

    try {
      const url = editingGroup
        ? `/api/menu/addon-groups/${editingGroup.id}`
        : "/api/menu/addon-groups";
      const method = editingGroup ? "PATCH" : "POST";

      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          minSelect,
          maxSelect,
          addons: addonsPayload,
        }),
      });

      if (!response.ok) {
        setFormError(
          await readApiClientError(response, "Could not save add-on group.")
        );
        return;
      }

      const saved = (await response.json()) as AddonGroupRecord;
      if (editingGroup) {
        setGroups((prev) => prev.map((g) => (g.id === saved.id ? saved : g)));
        setPageNotice(`Updated add-on group "${saved.name}".`);
      } else {
        setGroups((prev) => [...prev, saved]);
        setPageNotice(`Created add-on group "${saved.name}".`);
      }
      setDialogOpen(false);
      router.refresh();
    } catch {
      setFormError("Unable to reach the server. Please try again.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleConfirmArchive() {
    if (!archiveTarget) return;
    setIsArchiving(true);
    setPageError(null);
    setPageNotice(null);

    try {
      const response = await fetch(
        `/api/menu/addon-groups/${archiveTarget.id}/archive`,
        { method: "POST" }
      );
      if (!response.ok) {
        setPageError(
          await readApiClientError(response, "Could not archive add-on group.")
        );
        return;
      }
      const archivedName = archiveTarget.name;
      setGroups((prev) => prev.filter((g) => g.id !== archiveTarget.id));
      setArchiveTarget(null);
      setPageNotice(`Archived "${archivedName}".`);
    } catch {
      setPageError("Unable to reach the server. Please try again.");
    } finally {
      setIsArchiving(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Add-on groups
          </h1>
          <p className="text-sm text-muted-foreground">
            Create customizable toppings, crusts, or sides and attach them to
            menu items.
          </p>
        </div>

        <Button type="button" size="sm" onClick={openCreateDialog}>
          <Plus className="mr-1.5 size-4" />
          Add add-on group
        </Button>
      </div>

      {pageError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>{pageError}</span>
        </div>
      )}

      {pageNotice && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300"
        >
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
          <span>{pageNotice}</span>
        </div>
      )}

      {groups.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center">
            <p className="text-sm font-medium">No add-on groups yet</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Add groups like Toppings, Extra Dips, or Spice Level to attach to
              your items.
            </p>
            <Button
              type="button"
              size="sm"
              className="mt-4"
              onClick={openCreateDialog}
            >
              <Plus className="mr-1.5 size-4" />
              Add add-on group
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {groups.map((group) => (
            <Card key={group.id}>
              <CardHeader className="flex flex-row items-start justify-between gap-2 pb-3">
                <div>
                  <CardTitle className="text-base">{group.name}</CardTitle>
                  <CardDescription>
                    Select {group.minSelect} to {group.maxSelect} ·{" "}
                    {group.addons.length}{" "}
                    {group.addons.length === 1 ? "option" : "options"}
                  </CardDescription>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => openEditDialog(group)}
                  >
                    <Pencil className="mr-1 size-3.5" />
                    Edit
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-destructive hover:text-destructive"
                    onClick={() => setArchiveTarget(group)}
                  >
                    <Archive className="mr-1 size-3.5" />
                    Archive
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-1.5">
                {group.addons.length === 0 ? (
                  <span className="text-xs text-muted-foreground">
                    No options added yet
                  </span>
                ) : (
                  group.addons.map((addon) => (
                    <Badge key={addon.id} variant="secondary">
                      {addon.name} ·{" "}
                      {addon.pricePaise === 0
                        ? "Free"
                        : formatRupees(addon.pricePaise)}
                    </Badge>
                  ))
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Create / Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {editingGroup ? `Edit ${editingGroup.name}` : "Add add-on group"}
            </DialogTitle>
            <DialogDescription>
              Set selection limits and add-on options (price may be 0.00).
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-4">
            {formError && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {formError}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="group-name">Group name</Label>
              <Input
                id="group-name"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="e.g. Pizza Toppings"
                disabled={isSaving}
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="min-select">Min selection</Label>
                <Input
                  id="min-select"
                  type="number"
                  min={0}
                  value={minSelectInput}
                  onChange={(e) => setMinSelectInput(e.target.value)}
                  disabled={isSaving}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="max-select">Max selection</Label>
                <Input
                  id="max-select"
                  type="number"
                  min={0}
                  value={maxSelectInput}
                  onChange={(e) => setMaxSelectInput(e.target.value)}
                  disabled={isSaving}
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Add-on options</Label>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    setAddonsDraft((prev) => [
                      ...prev,
                      {
                        key: `a-${Date.now()}-${prev.length}`,
                        name: "",
                        priceRs: "0.00",
                        foodType: "VEG",
                      },
                    ])
                  }
                >
                  <Plus className="mr-1 size-3.5" />
                  Add option
                </Button>
              </div>

              <div className="space-y-2">
                {addonsDraft.map((addon, idx) => (
                  <div
                    key={addon.key}
                    className="grid grid-cols-[1fr_96px_110px_32px] items-center gap-2"
                  >
                    <Input
                      aria-label={`Option ${idx + 1} name`}
                      value={addon.name}
                      onChange={(e) =>
                        setAddonsDraft((prev) =>
                          prev.map((a, i) =>
                            i === idx ? { ...a, name: e.target.value } : a
                          )
                        )
                      }
                      placeholder="e.g. Extra Cheese"
                      className="h-8 text-xs"
                    />
                    <Input
                      aria-label={`Option ${idx + 1} price`}
                      value={addon.priceRs}
                      onChange={(e) =>
                        setAddonsDraft((prev) =>
                          prev.map((a, i) =>
                            i === idx ? { ...a, priceRs: e.target.value } : a
                          )
                        )
                      }
                      placeholder="0.00"
                      className="h-8 text-xs"
                    />
                    <select
                      aria-label={`Option ${idx + 1} food type`}
                      value={addon.foodType}
                      onChange={(e) =>
                        setAddonsDraft((prev) =>
                          prev.map((a, i) =>
                            i === idx
                              ? { ...a, foodType: e.target.value as FoodType }
                              : a
                          )
                        )
                      }
                      className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                    >
                      <option value="VEG">Veg</option>
                      <option value="NON_VEG">Non-veg</option>
                      <option value="EGG">Egg</option>
                      <option value="NONE">None</option>
                    </select>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Remove option ${idx + 1}`}
                      onClick={() =>
                        setAddonsDraft((prev) =>
                          prev.filter((_, i) => i !== idx)
                        )
                      }
                    >
                      <Trash2 className="size-3.5 text-destructive" />
                    </Button>
                  </div>
                ))}
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
                disabled={isSaving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSaving}>
                {isSaving && (
                  <Loader2 className="mr-1.5 size-4 animate-spin" />
                )}
                {editingGroup ? "Save changes" : "Create group"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Archive Confirmation */}
      <AlertDialog
        open={archiveTarget !== null}
        onOpenChange={(open) => {
          if (!open) setArchiveTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive add-on group?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{archiveTarget?.name}&rdquo; will be hidden from active
              items. Past bills will still keep their add-on history.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isArchiving}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void handleConfirmArchive();
              }}
              disabled={isArchiving}
            >
              {isArchiving && (
                <Loader2 className="mr-1.5 size-4 animate-spin" />
              )}
              Archive group
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
