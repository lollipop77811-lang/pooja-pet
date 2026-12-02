"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  GripVertical,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Star,
} from "lucide-react";
import { rupeesToPaise } from "@restaurant-saas/pricing";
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
  MenuCategoryRecord,
  SalesChannelRecord,
  TaxRuleRecord,
} from "@/lib/types";
import { cn } from "@/lib/utils";

type MenuSettingsTab = "categories" | "tax-rules" | "sales-channels";

const DEFAULT_CHANNEL_CODES = new Set(["DINE_IN", "TAKEAWAY", "ONLINE"]);

function formatBasisPointsAsPercent(rateBp: number): string {
  const safe = Math.max(0, Math.trunc(rateBp));
  const padded = String(safe).padStart(3, "0");
  const whole = padded.slice(0, -2);
  const frac = padded.slice(-2);
  if (frac === "00") {
    return `${whole}%`;
  }
  return `${whole}.${frac.replace(/0+$/, "")}%`;
}

function formatBasisPointsInput(rateBp: number): string {
  return formatBasisPointsAsPercent(rateBp).replace(/%$/, "");
}

function parsePercentToBasisPoints(text: string): number {
  const cleaned = text.trim().replace(/%$/, "").trim();
  // rupeesToPaise multiplies a 2-decimal string by 100 using BigInt (no floats),
  // which maps percentage to basis points (e.g. "5" -> 500, "12.5" -> 1250).
  const bp = rupeesToPaise(cleaned);
  if (bp > 4000) {
    throw new RangeError("GST rate cannot exceed 40%.");
  }
  return bp;
}

interface MenuSettingsManagerProps {
  initialCategories: MenuCategoryRecord[];
  initialTaxRules: TaxRuleRecord[];
  initialSalesChannels: SalesChannelRecord[];
  permissions: string[];
}

export function MenuSettingsManager({
  initialCategories,
  initialTaxRules,
  initialSalesChannels,
  permissions,
}: MenuSettingsManagerProps) {
  const router = useRouter();
  const canEdit = permissions.includes("menu.edit");

  const [activeTab, setActiveTab] = useState<MenuSettingsTab>("categories");
  const [categories, setCategories] =
    useState<MenuCategoryRecord[]>(initialCategories);
  const [taxRules, setTaxRules] = useState<TaxRuleRecord[]>(initialTaxRules);
  const [salesChannels, setSalesChannels] =
    useState<SalesChannelRecord[]>(initialSalesChannels);

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageNotice, setPageNotice] = useState<string | null>(null);

  // Category state
  const [draggedCategoryId, setDraggedCategoryId] = useState<string | null>(
    null
  );
  const [isReordering, setIsReordering] = useState(false);
  const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);
  const [editingCategory, setEditingCategory] =
    useState<MenuCategoryRecord | null>(null);
  const [categoryNameInput, setCategoryNameInput] = useState("");
  const [categoryFormError, setCategoryFormError] = useState<string | null>(null);
  const [isSavingCategory, setIsSavingCategory] = useState(false);
  const [archiveCategoryTarget, setArchiveCategoryTarget] =
    useState<MenuCategoryRecord | null>(null);
  const [archiveCategoryError, setArchiveCategoryError] = useState<
    string | null
  >(null);
  const [isArchivingCategory, setIsArchivingCategory] = useState(false);

  // Tax rule state
  const [taxDialogOpen, setTaxDialogOpen] = useState(false);
  const [editingTaxRule, setEditingTaxRule] = useState<TaxRuleRecord | null>(
    null
  );
  const [taxNameInput, setTaxNameInput] = useState("");
  const [taxRateInput, setTaxRateInput] = useState("");
  const [taxHsnInput, setTaxHsnInput] = useState("");
  const [taxDefaultInput, setTaxDefaultInput] = useState(false);
  const [taxFormError, setTaxFormError] = useState<string | null>(null);
  const [isSavingTax, setIsSavingTax] = useState(false);
  const [settingDefaultTaxId, setSettingDefaultTaxId] = useState<string | null>(
    null
  );
  const [archiveTaxTarget, setArchiveTaxTarget] =
    useState<TaxRuleRecord | null>(null);
  const [archiveTaxError, setArchiveTaxError] = useState<string | null>(null);
  const [isArchivingTax, setIsArchivingTax] = useState(false);

  // Sales channel state
  const [channelDialogOpen, setChannelDialogOpen] = useState(false);
  const [editingChannel, setEditingChannel] =
    useState<SalesChannelRecord | null>(null);
  const [channelCodeInput, setChannelCodeInput] = useState("");
  const [channelNameInput, setChannelNameInput] = useState("");
  const [channelFormError, setChannelFormError] = useState<string | null>(null);
  const [isSavingChannel, setIsSavingChannel] = useState(false);
  const [archiveChannelTarget, setArchiveChannelTarget] =
    useState<SalesChannelRecord | null>(null);
  const [archiveChannelError, setArchiveChannelError] = useState<string | null>(
    null
  );
  const [isArchivingChannel, setIsArchivingChannel] = useState(false);

  async function refreshAll() {
    setIsRefreshing(true);
    setPageError(null);
    try {
      const [catRes, taxRes, chRes] = await Promise.all([
        fetch("/api/menu-setup/categories", { cache: "no-store" }),
        fetch("/api/menu-setup/tax-rules", { cache: "no-store" }),
        fetch("/api/menu-setup/sales-channels", { cache: "no-store" }),
      ]);

      if (!catRes.ok) {
        setPageError(
          await readApiClientError(catRes, "Unable to refresh categories.")
        );
        return;
      }
      if (!taxRes.ok) {
        setPageError(
          await readApiClientError(taxRes, "Unable to refresh tax rules.")
        );
        return;
      }
      if (!chRes.ok) {
        setPageError(
          await readApiClientError(chRes, "Unable to refresh sales channels.")
        );
        return;
      }

      setCategories((await catRes.json()) as MenuCategoryRecord[]);
      setTaxRules((await taxRes.json()) as TaxRuleRecord[]);
      setSalesChannels((await chRes.json()) as SalesChannelRecord[]);
      router.refresh();
    } catch {
      setPageError("Unable to reach the server. Please try again.");
    } finally {
      setIsRefreshing(false);
    }
  }

  // ==================== Categories Handlers ====================

  function openCreateCategory() {
    setEditingCategory(null);
    setCategoryNameInput("");
    setCategoryFormError(null);
    setCategoryDialogOpen(true);
  }

  function openRenameCategory(category: MenuCategoryRecord) {
    setEditingCategory(category);
    setCategoryNameInput(category.name);
    setCategoryFormError(null);
    setCategoryDialogOpen(true);
  }

  async function handleSaveCategory(e: FormEvent) {
    e.preventDefault();
    const trimmed = categoryNameInput.trim();
    if (!trimmed) {
      setCategoryFormError("Please enter a category name.");
      return;
    }

    setIsSavingCategory(true);
    setCategoryFormError(null);
    setPageError(null);
    setPageNotice(null);

    try {
      const url = editingCategory
        ? `/api/menu-setup/categories/${editingCategory.id}`
        : "/api/menu-setup/categories";
      const method = editingCategory ? "PATCH" : "POST";

      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });

      if (!response.ok) {
        setCategoryFormError(
          await readApiClientError(response, "Could not save category.")
        );
        return;
      }

      const saved = (await response.json()) as MenuCategoryRecord;
      if (editingCategory) {
        setCategories((prev) =>
          prev.map((c) => (c.id === saved.id ? saved : c))
        );
        setPageNotice(`Renamed category to "${saved.name}".`);
      } else {
        setCategories((prev) => [...prev, saved]);
        setPageNotice(`Added category "${saved.name}".`);
      }
      setCategoryDialogOpen(false);
    } catch {
      setCategoryFormError("Unable to reach the server. Please try again.");
    } finally {
      setIsSavingCategory(false);
    }
  }

  async function commitCategoryOrder(nextList: MenuCategoryRecord[]) {
    const previous = categories;
    setCategories(nextList);
    setIsReordering(true);
    setPageError(null);
    setPageNotice(null);

    try {
      const response = await fetch("/api/menu-setup/categories/reorder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderedIds: nextList.map((c) => c.id) }),
      });

      if (!response.ok) {
        setCategories(previous);
        setPageError(
          await readApiClientError(response, "Could not save category order.")
        );
        return;
      }

      const updated = (await response.json()) as MenuCategoryRecord[];
      setCategories(updated);
      setPageNotice("Category order updated.");
    } catch {
      setCategories(previous);
      setPageError("Unable to reach the server. Please try again.");
    } finally {
      setIsReordering(false);
    }
  }

  async function handleDropCategory(targetId: string) {
    if (!canEdit || !draggedCategoryId || draggedCategoryId === targetId) {
      setDraggedCategoryId(null);
      return;
    }

    const fromIndex = categories.findIndex((c) => c.id === draggedCategoryId);
    const toIndex = categories.findIndex((c) => c.id === targetId);
    setDraggedCategoryId(null);
    if (fromIndex === -1 || toIndex === -1) {
      return;
    }

    const next = [...categories];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    await commitCategoryOrder(next);
  }

  async function handleMoveCategory(index: number, direction: -1 | 1) {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= categories.length) {
      return;
    }
    const next = [...categories];
    const [moved] = next.splice(index, 1);
    next.splice(targetIndex, 0, moved);
    await commitCategoryOrder(next);
  }

  async function handleConfirmArchiveCategory() {
    if (!archiveCategoryTarget) return;
    setIsArchivingCategory(true);
    setArchiveCategoryError(null);
    setPageError(null);
    setPageNotice(null);

    try {
      const response = await fetch(
        `/api/menu-setup/categories/${archiveCategoryTarget.id}/archive`,
        { method: "POST" }
      );

      if (!response.ok) {
        const message = await readApiClientError(
          response,
          "Could not archive category."
        );
        setArchiveCategoryError(message);
        return;
      }

      const archivedName = archiveCategoryTarget.name;
      setCategories((prev) =>
        prev.filter((c) => c.id !== archiveCategoryTarget.id)
      );
      setArchiveCategoryTarget(null);
      setPageNotice(`Archived category "${archivedName}".`);
    } catch {
      setArchiveCategoryError("Unable to reach the server. Please try again.");
    } finally {
      setIsArchivingCategory(false);
    }
  }

  // ==================== Tax Rules Handlers ====================

  function openCreateTaxRule() {
    setEditingTaxRule(null);
    setTaxNameInput("");
    setTaxRateInput("");
    setTaxHsnInput("");
    setTaxDefaultInput(false);
    setTaxFormError(null);
    setTaxDialogOpen(true);
  }

  function openEditTaxRule(rule: TaxRuleRecord) {
    setEditingTaxRule(rule);
    setTaxNameInput(rule.name);
    setTaxRateInput(formatBasisPointsInput(rule.rateBp));
    setTaxHsnInput(rule.hsnCode ?? "");
    setTaxDefaultInput(rule.isDefault);
    setTaxFormError(null);
    setTaxDialogOpen(true);
  }

  async function handleSaveTaxRule(e: FormEvent) {
    e.preventDefault();
    const trimmedName = taxNameInput.trim();
    if (!trimmedName) {
      setTaxFormError("Please enter a tax rule name.");
      return;
    }

    let rateBp: number;
    try {
      rateBp = parsePercentToBasisPoints(taxRateInput);
    } catch {
      setTaxFormError("Enter a valid percentage between 0 and 40 (up to 2 decimals).");
      return;
    }

    setIsSavingTax(true);
    setTaxFormError(null);
    setPageError(null);
    setPageNotice(null);

    try {
      const url = editingTaxRule
        ? `/api/menu-setup/tax-rules/${editingTaxRule.id}`
        : "/api/menu-setup/tax-rules";
      const method = editingTaxRule ? "PATCH" : "POST";

      const payload: Record<string, unknown> = {
        name: trimmedName,
        rateBp,
        hsnCode: taxHsnInput.trim() || null,
      };
      if (!editingTaxRule || taxDefaultInput !== editingTaxRule.isDefault) {
        payload.isDefault = taxDefaultInput;
      }

      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        setTaxFormError(
          await readApiClientError(response, "Could not save tax rule.")
        );
        return;
      }

      const saved = (await response.json()) as TaxRuleRecord;
      setTaxRules((prev) => {
        const nextList = editingTaxRule
          ? prev.map((r) => (r.id === saved.id ? saved : r))
          : [...prev, saved];
        if (saved.isDefault) {
          return nextList.map((r) =>
            r.id === saved.id ? saved : { ...r, isDefault: false }
          );
        }
        return nextList;
      });
      setPageNotice(
        editingTaxRule
          ? `Updated tax rule "${saved.name}".`
          : `Added tax rule "${saved.name}".`
      );
      setTaxDialogOpen(false);
    } catch {
      setTaxFormError("Unable to reach the server. Please try again.");
    } finally {
      setIsSavingTax(false);
    }
  }

  async function handleSetDefaultTaxRule(rule: TaxRuleRecord) {
    setSettingDefaultTaxId(rule.id);
    setPageError(null);
    setPageNotice(null);

    try {
      const response = await fetch(`/api/menu-setup/tax-rules/${rule.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isDefault: true }),
      });

      if (!response.ok) {
        setPageError(
          await readApiClientError(
            response,
            "Could not set default tax rule."
          )
        );
        return;
      }

      const updated = (await response.json()) as TaxRuleRecord;
      setTaxRules((prev) =>
        prev.map((r) =>
          r.id === updated.id ? updated : { ...r, isDefault: false }
        )
      );
      setPageNotice(`"${updated.name}" is now the default tax rule.`);
    } catch {
      setPageError("Unable to reach the server. Please try again.");
    } finally {
      setSettingDefaultTaxId(null);
    }
  }

  async function handleConfirmArchiveTaxRule() {
    if (!archiveTaxTarget) return;
    setIsArchivingTax(true);
    setArchiveTaxError(null);
    setPageError(null);
    setPageNotice(null);

    try {
      const response = await fetch(
        `/api/menu-setup/tax-rules/${archiveTaxTarget.id}/archive`,
        { method: "POST" }
      );

      if (!response.ok) {
        setArchiveTaxError(
          await readApiClientError(response, "Could not archive tax rule.")
        );
        return;
      }

      const archivedName = archiveTaxTarget.name;
      setTaxRules((prev) =>
        prev.filter((r) => r.id !== archiveTaxTarget.id)
      );
      setArchiveTaxTarget(null);
      setPageNotice(`Archived tax rule "${archivedName}".`);
    } catch {
      setArchiveTaxError("Unable to reach the server. Please try again.");
    } finally {
      setIsArchivingTax(false);
    }
  }

  // ==================== Sales Channels Handlers ====================

  function openCreateChannel() {
    setEditingChannel(null);
    setChannelCodeInput("");
    setChannelNameInput("");
    setChannelFormError(null);
    setChannelDialogOpen(true);
  }

  function openRenameChannel(channel: SalesChannelRecord) {
    setEditingChannel(channel);
    setChannelCodeInput(channel.code);
    setChannelNameInput(channel.name);
    setChannelFormError(null);
    setChannelDialogOpen(true);
  }

  async function handleSaveChannel(e: FormEvent) {
    e.preventDefault();
    const trimmedName = channelNameInput.trim();
    const trimmedCode = channelCodeInput.trim().toUpperCase();

    if (!editingChannel && !trimmedCode) {
      setChannelFormError("Please enter a channel code (e.g. SWIGGY).");
      return;
    }
    if (!trimmedName) {
      setChannelFormError("Please enter a sales channel name.");
      return;
    }

    setIsSavingChannel(true);
    setChannelFormError(null);
    setPageError(null);
    setPageNotice(null);

    try {
      const url = editingChannel
        ? `/api/menu-setup/sales-channels/${editingChannel.id}`
        : "/api/menu-setup/sales-channels";
      const method = editingChannel ? "PATCH" : "POST";
      const payload = editingChannel
        ? { name: trimmedName }
        : { code: trimmedCode, name: trimmedName };

      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        setChannelFormError(
          await readApiClientError(response, "Could not save sales channel.")
        );
        return;
      }

      const saved = (await response.json()) as SalesChannelRecord;
      if (editingChannel) {
        setSalesChannels((prev) =>
          prev.map((c) => (c.id === saved.id ? saved : c))
        );
        setPageNotice(`Renamed sales channel to "${saved.name}".`);
      } else {
        setSalesChannels((prev) => [...prev, saved]);
        setPageNotice(`Added sales channel "${saved.name}".`);
      }
      setChannelDialogOpen(false);
    } catch {
      setChannelFormError("Unable to reach the server. Please try again.");
    } finally {
      setIsSavingChannel(false);
    }
  }

  async function handleConfirmArchiveChannel() {
    if (!archiveChannelTarget) return;
    setIsArchivingChannel(true);
    setArchiveChannelError(null);
    setPageError(null);
    setPageNotice(null);

    try {
      const response = await fetch(
        `/api/menu-setup/sales-channels/${archiveChannelTarget.id}/archive`,
        { method: "POST" }
      );

      if (!response.ok) {
        setArchiveChannelError(
          await readApiClientError(response, "Could not archive sales channel.")
        );
        return;
      }

      const archivedName = archiveChannelTarget.name;
      setSalesChannels((prev) =>
        prev.filter((c) => c.id !== archiveChannelTarget.id)
      );
      setArchiveChannelTarget(null);
      setPageNotice(`Archived sales channel "${archivedName}".`);
    } catch {
      setArchiveChannelError("Unable to reach the server. Please try again.");
    } finally {
      setIsArchivingChannel(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Menu settings
          </h1>
          <p className="text-sm text-muted-foreground">
            Manage menu categories, GST tax rules, and sales channels for all
            outlets.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {!canEdit && (
            <Badge variant="secondary" className="gap-1">
              <Lock className="size-3" />
              View only
            </Badge>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={refreshAll}
            disabled={isRefreshing}
          >
            {isRefreshing ? (
              <Loader2 className="mr-1.5 size-4 animate-spin" />
            ) : (
              <RefreshCw className="mr-1.5 size-4" />
            )}
            Refresh
          </Button>
        </div>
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

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Menu settings sections"
        className="inline-flex rounded-lg border bg-muted p-1"
      >
        {(
          [
            { id: "categories", label: "Categories" },
            { id: "tax-rules", label: "Tax rules" },
            { id: "sales-channels", label: "Sales channels" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={activeTab === tab.id}
            onClick={() => {
              setActiveTab(tab.id);
              setPageError(null);
            }}
            className={cn(
              "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
              activeTab === tab.id
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Categories Tab */}
      {activeTab === "categories" && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-4">
            <div>
              <CardTitle>Categories</CardTitle>
              <CardDescription>
                {canEdit
                  ? "Drag rows to change the display order on your menu and POS."
                  : "Categories appear in this order on your menu and POS."}
              </CardDescription>
            </div>
            {canEdit && (
              <Button type="button" size="sm" onClick={openCreateCategory}>
                <Plus className="mr-1.5 size-4" />
                Add category
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {categories.length === 0 ? (
              <div className="rounded-lg border border-dashed p-8 text-center">
                <p className="text-sm font-medium">No categories yet</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {canEdit
                    ? "Create your first category such as Starters, Mains, or Beverages."
                    : "Ask a manager or owner to add menu categories."}
                </p>
                {canEdit && (
                  <Button
                    type="button"
                    size="sm"
                    className="mt-4"
                    onClick={openCreateCategory}
                  >
                    <Plus className="mr-1.5 size-4" />
                    Add category
                  </Button>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {isReordering && (
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" />
                    Saving new category order...
                  </p>
                )}
                <ul className="divide-y rounded-lg border">
                  {categories.map((category, index) => (
                    <li
                      key={category.id}
                      draggable={canEdit && !isReordering}
                      onDragStart={() => setDraggedCategoryId(category.id)}
                      onDragOver={(e) => {
                        if (canEdit) e.preventDefault();
                      }}
                      onDrop={() => void handleDropCategory(category.id)}
                      className={cn(
                        "flex items-center justify-between gap-3 px-3 py-2.5",
                        canEdit && "cursor-grab active:cursor-grabbing",
                        draggedCategoryId === category.id && "bg-muted/60 opacity-60"
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        {canEdit && (
                          <GripVertical
                            aria-hidden="true"
                            className="size-4 shrink-0 text-muted-foreground"
                          />
                        )}
                        <span className="truncate text-sm font-medium">
                          {category.name}
                        </span>
                      </div>

                      {canEdit && (
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`Move ${category.name} up`}
                            disabled={index === 0 || isReordering}
                            onClick={() => void handleMoveCategory(index, -1)}
                          >
                            <ArrowUp className="size-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`Move ${category.name} down`}
                            disabled={
                              index === categories.length - 1 || isReordering
                            }
                            onClick={() => void handleMoveCategory(index, 1)}
                          >
                            <ArrowDown className="size-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => openRenameCategory(category)}
                          >
                            <Pencil className="mr-1 size-3.5" />
                            Rename
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="text-destructive hover:text-destructive"
                            onClick={() => {
                              setArchiveCategoryError(null);
                              setArchiveCategoryTarget(category);
                            }}
                          >
                            <Archive className="mr-1 size-3.5" />
                            Archive
                          </Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Tax Rules Tab */}
      {activeTab === "tax-rules" && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-4">
            <div>
              <CardTitle>Tax rules</CardTitle>
              <CardDescription>
                Configure GST rates applied to menu items. Exactly one rule is
                marked as the default.
              </CardDescription>
            </div>
            {canEdit && (
              <Button type="button" size="sm" onClick={openCreateTaxRule}>
                <Plus className="mr-1.5 size-4" />
                Add tax rule
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {taxRules.length === 0 ? (
              <div className="rounded-lg border border-dashed p-8 text-center">
                <p className="text-sm font-medium">No tax rules found</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Add a GST tax rule to assign to menu items.
                </p>
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Rate</TableHead>
                    <TableHead>HSN code</TableHead>
                    <TableHead>Status</TableHead>
                    {canEdit && (
                      <TableHead className="text-right">Actions</TableHead>
                    )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {taxRules.map((rule) => (
                    <TableRow key={rule.id}>
                      <TableCell className="font-medium">{rule.name}</TableCell>
                      <TableCell>
                        {formatBasisPointsAsPercent(rule.rateBp)}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {rule.hsnCode || "—"}
                      </TableCell>
                      <TableCell>
                        {rule.isDefault ? (
                          <Badge variant="default">Default</Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            Optional
                          </span>
                        )}
                      </TableCell>
                      {canEdit && (
                        <TableCell className="text-right">
                          <div className="inline-flex items-center gap-1">
                            {!rule.isDefault && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={settingDefaultTaxId === rule.id}
                                onClick={() => void handleSetDefaultTaxRule(rule)}
                              >
                                {settingDefaultTaxId === rule.id ? (
                                  <Loader2 className="mr-1 size-3.5 animate-spin" />
                                ) : (
                                  <Star className="mr-1 size-3.5" />
                                )}
                                Set default
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => openEditTaxRule(rule)}
                            >
                              <Pencil className="mr-1 size-3.5" />
                              Edit
                            </Button>
                            <span
                              title={
                                rule.isDefault
                                  ? "The default tax rule cannot be archived. Set another rule as default first."
                                  : undefined
                              }
                            >
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={rule.isDefault}
                                className="text-destructive hover:text-destructive"
                                onClick={() => {
                                  setArchiveTaxError(null);
                                  setArchiveTaxTarget(rule);
                                }}
                              >
                                <Archive className="mr-1 size-3.5" />
                                Archive
                              </Button>
                            </span>
                          </div>
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      {/* Sales Channels Tab */}
      {activeTab === "sales-channels" && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-4">
            <div>
              <CardTitle>Sales channels</CardTitle>
              <CardDescription>
                Set up channels where items can have custom prices. Built-in
                channels cannot be archived.
              </CardDescription>
            </div>
            {canEdit && (
              <Button type="button" size="sm" onClick={openCreateChannel}>
                <Plus className="mr-1.5 size-4" />
                Add sales channel
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {salesChannels.length === 0 ? (
              <div className="rounded-lg border border-dashed p-8 text-center">
                <p className="text-sm font-medium">No sales channels found</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Add a sales channel to set channel-specific menu pricing.
                </p>
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Code</TableHead>
                    <TableHead>Type</TableHead>
                    {canEdit && (
                      <TableHead className="text-right">Actions</TableHead>
                    )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {salesChannels.map((channel) => {
                    const isDefaultChannel = DEFAULT_CHANNEL_CODES.has(
                      channel.code
                    );
                    return (
                      <TableRow key={channel.id}>
                        <TableCell className="font-medium">
                          {channel.name}
                        </TableCell>
                        <TableCell>
                          <code className="rounded bg-muted px-1.5 py-0.5 text-xs">
                            {channel.code}
                          </code>
                        </TableCell>
                        <TableCell>
                          {isDefaultChannel ? (
                            <Badge variant="secondary">Default</Badge>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              Custom
                            </span>
                          )}
                        </TableCell>
                        {canEdit && (
                          <TableCell className="text-right">
                            <div className="inline-flex items-center gap-1">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => openRenameChannel(channel)}
                              >
                                <Pencil className="mr-1 size-3.5" />
                                Rename
                              </Button>
                              {isDefaultChannel ? (
                                <span
                                  title="Default sales channels (Dine-in, Takeaway, Online) cannot be archived."
                                  className="inline-flex"
                                >
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    disabled
                                    aria-label={`${channel.name} cannot be archived because it is a default channel`}
                                  >
                                    <Lock className="mr-1 size-3.5" />
                                    Locked
                                  </Button>
                                </span>
                              ) : (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="text-destructive hover:text-destructive"
                                  onClick={() => {
                                    setArchiveChannelError(null);
                                    setArchiveChannelTarget(channel);
                                  }}
                                >
                                  <Archive className="mr-1 size-3.5" />
                                  Archive
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      {/* Category Add/Rename Dialog */}
      <Dialog open={categoryDialogOpen} onOpenChange={setCategoryDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingCategory ? "Rename category" : "Add category"}
            </DialogTitle>
            <DialogDescription>
              {editingCategory
                ? "Update the display name for this menu category."
                : "Create a new category to group menu items."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveCategory} className="space-y-4">
            {categoryFormError && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {categoryFormError}
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="category-name">Category name</Label>
              <Input
                id="category-name"
                value={categoryNameInput}
                onChange={(e) => setCategoryNameInput(e.target.value)}
                placeholder="e.g. Starters"
                disabled={isSavingCategory}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCategoryDialogOpen(false)}
                disabled={isSavingCategory}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSavingCategory}>
                {isSavingCategory && (
                  <Loader2 className="mr-1.5 size-4 animate-spin" />
                )}
                {editingCategory ? "Save changes" : "Add category"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Category Archive AlertDialog */}
      <AlertDialog
        open={archiveCategoryTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setArchiveCategoryTarget(null);
            setArchiveCategoryError(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive category?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{archiveCategoryTarget?.name}&rdquo; will be hidden from the
              active menu. Categories that still have active items cannot be
              archived.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {archiveCategoryError && (
            <div
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {archiveCategoryError}
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isArchivingCategory}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void handleConfirmArchiveCategory();
              }}
              disabled={isArchivingCategory}
            >
              {isArchivingCategory && (
                <Loader2 className="mr-1.5 size-4 animate-spin" />
              )}
              Archive category
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Tax Rule Add/Edit Dialog */}
      <Dialog open={taxDialogOpen} onOpenChange={setTaxDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingTaxRule ? "Edit tax rule" : "Add tax rule"}
            </DialogTitle>
            <DialogDescription>
              Enter the GST rate as a percentage (e.g. 5 for 5% GST).
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveTaxRule} className="space-y-4">
            {taxFormError && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {taxFormError}
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="tax-name">Rule name</Label>
              <Input
                id="tax-name"
                value={taxNameInput}
                onChange={(e) => setTaxNameInput(e.target.value)}
                placeholder="e.g. GST 5%"
                disabled={isSavingTax}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="tax-rate">GST rate (%)</Label>
                <Input
                  id="tax-rate"
                  value={taxRateInput}
                  onChange={(e) => setTaxRateInput(e.target.value)}
                  placeholder="e.g. 5"
                  disabled={isSavingTax}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tax-hsn">HSN code (optional)</Label>
                <Input
                  id="tax-hsn"
                  value={taxHsnInput}
                  onChange={(e) => setTaxHsnInput(e.target.value)}
                  placeholder="e.g. 9963"
                  disabled={isSavingTax}
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={taxDefaultInput}
                onChange={(e) => setTaxDefaultInput(e.target.checked)}
                disabled={
                  isSavingTax || Boolean(editingTaxRule && editingTaxRule.isDefault)
                }
                className="size-4 rounded border-input"
              />
              <span>Use as default tax rule for new items</span>
            </label>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setTaxDialogOpen(false)}
                disabled={isSavingTax}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSavingTax}>
                {isSavingTax && (
                  <Loader2 className="mr-1.5 size-4 animate-spin" />
                )}
                {editingTaxRule ? "Save changes" : "Add tax rule"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Tax Rule Archive AlertDialog */}
      <AlertDialog
        open={archiveTaxTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setArchiveTaxTarget(null);
            setArchiveTaxError(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive tax rule?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{archiveTaxTarget?.name}&rdquo; will be removed from active
              tax choices. Rules used by active items cannot be archived.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {archiveTaxError && (
            <div
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {archiveTaxError}
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isArchivingTax}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void handleConfirmArchiveTaxRule();
              }}
              disabled={isArchivingTax}
            >
              {isArchivingTax && (
                <Loader2 className="mr-1.5 size-4 animate-spin" />
              )}
              Archive tax rule
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Sales Channel Add/Rename Dialog */}
      <Dialog open={channelDialogOpen} onOpenChange={setChannelDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingChannel ? "Rename sales channel" : "Add sales channel"}
            </DialogTitle>
            <DialogDescription>
              {editingChannel
                ? "Update the display name for this sales channel."
                : "Add a new sales channel such as Swiggy or Zomato."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveChannel} className="space-y-4">
            {channelFormError && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {channelFormError}
              </div>
            )}
            {!editingChannel && (
              <div className="space-y-1.5">
                <Label htmlFor="channel-code">Channel code</Label>
                <Input
                  id="channel-code"
                  value={channelCodeInput}
                  onChange={(e) => setChannelCodeInput(e.target.value)}
                  placeholder="e.g. SWIGGY"
                  disabled={isSavingChannel}
                />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="channel-name">Channel name</Label>
              <Input
                id="channel-name"
                value={channelNameInput}
                onChange={(e) => setChannelNameInput(e.target.value)}
                placeholder="e.g. Swiggy"
                disabled={isSavingChannel}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setChannelDialogOpen(false)}
                disabled={isSavingChannel}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSavingChannel}>
                {isSavingChannel && (
                  <Loader2 className="mr-1.5 size-4 animate-spin" />
                )}
                {editingChannel ? "Save changes" : "Add sales channel"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Sales Channel Archive AlertDialog */}
      <AlertDialog
        open={archiveChannelTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setArchiveChannelTarget(null);
            setArchiveChannelError(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive sales channel?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{archiveChannelTarget?.name}&rdquo; will be hidden from new
              menu pricing. Existing bills will remain intact.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {archiveChannelError && (
            <div
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {archiveChannelError}
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isArchivingChannel}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void handleConfirmArchiveChannel();
              }}
              disabled={isArchivingChannel}
            >
              {isArchivingChannel && (
                <Loader2 className="mr-1.5 size-4 animate-spin" />
              )}
              Archive channel
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
