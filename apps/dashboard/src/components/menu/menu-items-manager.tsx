"use client";

import { useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  GripVertical,
  ImagePlus,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Utensils,
} from "lucide-react";
import {
  formatRupees,
  rupeesToPaise,
  splitTax,
} from "@restaurant-saas/pricing";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { readApiClientError } from "@/lib/client-error";
import type {
  AddonGroupRecord,
  FoodType,
  MenuCategoryRecord,
  MenuItemRecord,
  OutletAvailabilityResponse,
  OutletSummary,
  SalesChannelRecord,
  SignedUploadResponse,
  TaxRuleRecord,
} from "@/lib/types";
import { cn } from "@/lib/utils";

const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

function paiseToRupeesInput(paise: number): string {
  const safe = Math.max(0, Math.trunc(paise));
  const padded = String(safe).padStart(3, "0");
  return `${padded.slice(0, -2)}.${padded.slice(-2)}`;
}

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

function FoodTypeDot({ foodType }: { foodType: FoodType }) {
  if (foodType === "NONE") {
    return null;
  }
  const colorClass =
    foodType === "VEG"
      ? "border-emerald-600 text-emerald-600"
      : foodType === "NON_VEG"
        ? "border-red-600 text-red-600"
        : "border-amber-500 text-amber-500";
  const dotClass =
    foodType === "VEG"
      ? "bg-emerald-600"
      : foodType === "NON_VEG"
        ? "bg-red-600"
        : "bg-amber-500";
  const label =
    foodType === "VEG" ? "Veg" : foodType === "NON_VEG" ? "Non-veg" : "Egg";

  return (
    <span
      title={label}
      aria-label={label}
      className={cn(
        "inline-flex size-4 shrink-0 items-center justify-center rounded-[3px] border",
        colorClass
      )}
    >
      <span className={cn("size-2 rounded-full", dotClass)} />
    </span>
  );
}

interface VariantDraft {
  key: string;
  id?: string;
  name: string;
  priceRs: string;
  channelPricesRs: Record<string, string>;
}

interface ItemFormDraft {
  name: string;
  description: string;
  categoryId: string;
  foodType: FoodType;
  taxRuleId: string;
  imageKey: string | null;
  imagePreviewUrl: string | null;
  variants: VariantDraft[];
  addonGroupIds: string[];
}

interface MenuItemsManagerProps {
  initialCategories: MenuCategoryRecord[];
  initialTaxRules: TaxRuleRecord[];
  initialSalesChannels: SalesChannelRecord[];
  initialItems: MenuItemRecord[];
  initialAddonGroups?: AddonGroupRecord[];
  outlets: OutletSummary[];
  initialOutletId: string | null;
  initialUnavailableItemIds: string[];
  outletInclusiveMap: Record<string, boolean>;
  permissions: string[];
}

export function MenuItemsManager({
  initialCategories,
  initialTaxRules,
  initialSalesChannels,
  initialItems,
  initialAddonGroups = [],
  outlets,
  initialOutletId,
  initialUnavailableItemIds,
  outletInclusiveMap,
  permissions,
}: MenuItemsManagerProps) {
  const router = useRouter();
  const canEdit = permissions.includes("menu.edit");
  const canToggleAvailability =
    canEdit || permissions.includes("item.toggle");

  const [items, setItems] = useState<MenuItemRecord[]>(initialItems);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [foodTypeFilter, setFoodTypeFilter] = useState<FoodType | "ALL">("ALL");
  const [showArchived, setShowArchived] = useState(false);

  const [selectedOutletId, setSelectedOutletId] = useState<string>(
    initialOutletId ?? ""
  );
  const [unavailableIds, setUnavailableIds] = useState<Set<string>>(
    () => new Set(initialUnavailableItemIds)
  );
  const [isLoadingAvailability, setIsLoadingAvailability] = useState(false);
  const [togglingItemId, setTogglingItemId] = useState<string | null>(null);

  const [draggedItemId, setDraggedItemId] = useState<string | null>(null);
  const [isReordering, setIsReordering] = useState(false);

  const [pageError, setPageError] = useState<string | null>(null);
  const [pageNotice, setPageNotice] = useState<string | null>(null);

  // Drawer editor state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItemRecord | null>(null);
  const [draft, setDraft] = useState<ItemFormDraft | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [discardPromptOpen, setDiscardPromptOpen] = useState(false);
  const [previewInclusive, setPreviewInclusive] = useState(
    initialOutletId ? Boolean(outletInclusiveMap[initialOutletId]) : false
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<MenuItemRecord | null>(
    null
  );
  const [isArchiving, setIsArchiving] = useState(false);

  const defaultTaxRuleId = useMemo(() => {
    const def = initialTaxRules.find((t) => t.isDefault);
    return def?.id ?? initialTaxRules[0]?.id ?? "";
  }, [initialTaxRules]);

  const filteredItems = useMemo(() => {
    const searchLower = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (!showArchived && item.archivedAt !== null) {
        return false;
      }
      if (
        selectedCategoryId !== "ALL" &&
        item.categoryId !== selectedCategoryId
      ) {
        return false;
      }
      if (foodTypeFilter !== "ALL" && item.foodType !== foodTypeFilter) {
        return false;
      }
      if (searchLower) {
        const matchesName = item.name.toLowerCase().includes(searchLower);
        const matchesDesc =
          item.description?.toLowerCase().includes(searchLower) ?? false;
        if (!matchesName && !matchesDesc) {
          return false;
        }
      }
      return true;
    });
  }, [
    items,
    showArchived,
    selectedCategoryId,
    foodTypeFilter,
    searchQuery,
  ]);

  const canReorderInCurrentView =
    canEdit &&
    selectedCategoryId !== "ALL" &&
    !searchQuery.trim() &&
    foodTypeFilter === "ALL" &&
    !showArchived &&
    filteredItems.length > 1;

  const activeCategoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      if (item.archivedAt === null) {
        counts.set(item.categoryId, (counts.get(item.categoryId) ?? 0) + 1);
      }
    }
    return counts;
  }, [items]);

  async function handleOutletChange(nextOutletId: string) {
    setSelectedOutletId(nextOutletId);
    setPreviewInclusive(Boolean(outletInclusiveMap[nextOutletId]));
    if (!nextOutletId) {
      setUnavailableIds(new Set());
      return;
    }

    setIsLoadingAvailability(true);
    setPageError(null);
    try {
      const response = await fetch(
        `/api/menu/outlets/${nextOutletId}/availability`,
        { cache: "no-store" }
      );
      if (!response.ok) {
        setPageError(
          await readApiClientError(
            response,
            "Unable to load outlet availability."
          )
        );
        return;
      }
      const data = (await response.json()) as OutletAvailabilityResponse;
      setUnavailableIds(new Set(data.unavailableItemIds));
    } catch {
      setPageError("Unable to reach the server. Please try again.");
    } finally {
      setIsLoadingAvailability(false);
    }
  }

  async function handleToggleAvailability(item: MenuItemRecord) {
    if (!selectedOutletId || !canToggleAvailability) return;
    const currentlyAvailable = !unavailableIds.has(item.id);
    const nextAvailable = !currentlyAvailable;

    setTogglingItemId(item.id);
    setPageError(null);
    setPageNotice(null);

    try {
      const response = await fetch(`/api/menu/items/${item.id}/availability`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          outletId: selectedOutletId,
          isAvailable: nextAvailable,
        }),
      });

      if (!response.ok) {
        setPageError(
          await readApiClientError(
            response,
            "Could not update item availability."
          )
        );
        return;
      }

      setUnavailableIds((prev) => {
        const next = new Set(prev);
        if (nextAvailable) {
          next.delete(item.id);
        } else {
          next.add(item.id);
        }
        return next;
      });
      setPageNotice(
        `"${item.name}" marked ${nextAvailable ? "available" : "out of stock"} for this outlet.`
      );
    } catch {
      setPageError("Unable to reach the server. Please try again.");
    } finally {
      setTogglingItemId(null);
    }
  }

  function openCreateDrawer() {
    const defaultCategoryId =
      selectedCategoryId !== "ALL"
        ? selectedCategoryId
        : initialCategories[0]?.id ?? "";

    setEditingItem(null);
    setDraft({
      name: "",
      description: "",
      categoryId: defaultCategoryId,
      foodType: "VEG",
      taxRuleId: defaultTaxRuleId,
      imageKey: null,
      imagePreviewUrl: null,
      variants: [
        {
          key: `v-${Date.now()}`,
          name: "Regular",
          priceRs: "",
          channelPricesRs: {},
        },
      ],
      addonGroupIds: [],
    });
    setPreviewInclusive(
      selectedOutletId ? Boolean(outletInclusiveMap[selectedOutletId]) : false
    );
    setIsDirty(false);
    setFormError(null);
    setImageError(null);
    setDrawerOpen(true);
  }

  function openEditDrawer(item: MenuItemRecord) {
    setEditingItem(item);
    setDraft({
      name: item.name,
      description: item.description ?? "",
      categoryId: item.categoryId,
      foodType: item.foodType,
      taxRuleId: item.taxRuleId,
      imageKey: item.imageKey,
      imagePreviewUrl: item.imageUrl,
      variants: item.variants.map((v, idx) => {
        const channelMap: Record<string, string> = {};
        for (const cp of v.channelPrices) {
          channelMap[cp.channelId] = paiseToRupeesInput(cp.pricePaise);
        }
        return {
          key: v.id || `v-${idx}`,
          id: v.id,
          name: v.name,
          priceRs: paiseToRupeesInput(v.pricePaise),
          channelPricesRs: channelMap,
        };
      }),
      addonGroupIds: item.addonGroupIds ?? [],
    });
    setPreviewInclusive(
      selectedOutletId ? Boolean(outletInclusiveMap[selectedOutletId]) : false
    );
    setIsDirty(false);
    setFormError(null);
    setImageError(null);
    setDrawerOpen(true);
  }

  function requestCloseDrawer() {
    if (isDirty) {
      setDiscardPromptOpen(true);
      return;
    }
    setDrawerOpen(false);
  }

  function updateDraft(updater: (prev: ItemFormDraft) => ItemFormDraft) {
    setDraft((prev) => (prev ? updater(prev) : prev));
    setIsDirty(true);
  }

  async function handleImageSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setImageError("Only JPEG, PNG, and WebP images are supported.");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setImageError("Image must be 2 MB or smaller.");
      return;
    }

    setIsUploadingImage(true);
    setImageError(null);

    try {
      const signRes = await fetch("/api/menu/uploads/menu-image/sign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentType: file.type,
          sizeBytes: file.size,
        }),
      });

      if (!signRes.ok) {
        setImageError(
          await readApiClientError(signRes, "Could not start image upload.")
        );
        return;
      }

      const { uploadUrl, key } = (await signRes.json()) as SignedUploadResponse;

      const putRes = await fetch(uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      });

      if (!putRes.ok) {
        setImageError("Image upload to storage failed. Please try again.");
        return;
      }

      const localPreview = URL.createObjectURL(file);
      updateDraft((prev) => ({
        ...prev,
        imageKey: key,
        imagePreviewUrl: localPreview,
      }));
    } catch {
      setImageError("Unable to upload image. Please try again.");
    } finally {
      setIsUploadingImage(false);
    }
  }

  async function handleSaveItem(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;

    const trimmedName = draft.name.trim();
    if (!trimmedName) {
      setFormError("Please enter an item name.");
      return;
    }
    if (!draft.categoryId) {
      setFormError("Please select a category.");
      return;
    }
    if (!draft.taxRuleId) {
      setFormError("Please select a tax rule.");
      return;
    }
    if (draft.variants.length === 0) {
      setFormError("At least one variant is required.");
      return;
    }

    const seenNames = new Set<string>();
    const variantsPayload: Array<{
      id?: string;
      name: string;
      pricePaise: number;
      channelPrices: Array<{ channelId: string; pricePaise: number }>;
    }> = [];

    for (const v of draft.variants) {
      const vName = v.name.trim();
      if (!vName) {
        setFormError("Every variant must have a name.");
        return;
      }
      const lower = vName.toLowerCase();
      if (seenNames.has(lower)) {
        setFormError(`Duplicate variant name "${vName}".`);
        return;
      }
      seenNames.add(lower);

      let defaultPaise: number;
      try {
        defaultPaise = rupeesToPaise(v.priceRs);
      } catch {
        setFormError(
          `Enter a valid rupee price (up to 2 decimals) for variant "${vName}".`
        );
        return;
      }

      const channelPrices: Array<{ channelId: string; pricePaise: number }> =
        [];
      for (const ch of initialSalesChannels) {
        const chRaw = (v.channelPricesRs[ch.id] ?? "").trim();
        if (!chRaw) continue;
        try {
          channelPrices.push({
            channelId: ch.id,
            pricePaise: rupeesToPaise(chRaw),
          });
        } catch {
          setFormError(
            `Enter a valid ${ch.name} price (up to 2 decimals) for variant "${vName}".`
          );
          return;
        }
      }

      variantsPayload.push({
        ...(v.id ? { id: v.id } : {}),
        name: vName,
        pricePaise: defaultPaise,
        channelPrices,
      });
    }

    setIsSaving(true);
    setFormError(null);
    setPageError(null);
    setPageNotice(null);

    try {
      const url = editingItem
        ? `/api/menu/items/${editingItem.id}`
        : "/api/menu/items";
      const method = editingItem ? "PATCH" : "POST";

      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          categoryId: draft.categoryId,
          name: trimmedName,
          description: draft.description.trim() || null,
          foodType: draft.foodType,
          taxRuleId: draft.taxRuleId,
          imageKey: draft.imageKey,
          variants: variantsPayload,
          addonGroupIds: draft.addonGroupIds,
        }),
      });

      if (!response.ok) {
        setFormError(
          await readApiClientError(response, "Could not save menu item.")
        );
        return;
      }

      const saved = (await response.json()) as MenuItemRecord;
      if (editingItem) {
        setItems((prev) => prev.map((it) => (it.id === saved.id ? saved : it)));
        setPageNotice(`Updated "${saved.name}".`);
      } else {
        setItems((prev) => [...prev, saved]);
        setPageNotice(`Created "${saved.name}".`);
      }
      setIsDirty(false);
      setDrawerOpen(false);
      router.refresh();
    } catch {
      setFormError("Unable to reach the server. Please try again.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleArchiveConfirm() {
    if (!archiveTarget) return;
    setIsArchiving(true);
    setPageError(null);
    setPageNotice(null);

    try {
      const response = await fetch(
        `/api/menu/items/${archiveTarget.id}/archive`,
        { method: "POST" }
      );
      if (!response.ok) {
        setPageError(
          await readApiClientError(response, "Could not archive item.")
        );
        return;
      }
      const archived = (await response.json()) as MenuItemRecord;
      setItems((prev) =>
        prev.map((it) => (it.id === archived.id ? archived : it))
      );
      setPageNotice(`Archived "${archived.name}".`);
      setArchiveTarget(null);
    } catch {
      setPageError("Unable to reach the server. Please try again.");
    } finally {
      setIsArchiving(false);
    }
  }

  async function handleRestoreItem(item: MenuItemRecord) {
    setPageError(null);
    setPageNotice(null);
    try {
      const response = await fetch(`/api/menu/items/${item.id}/restore`, {
        method: "POST",
      });
      if (!response.ok) {
        setPageError(
          await readApiClientError(response, "Could not restore item.")
        );
        return;
      }
      const restored = (await response.json()) as MenuItemRecord;
      setItems((prev) =>
        prev.map((it) => (it.id === restored.id ? restored : it))
      );
      setPageNotice(`Restored "${restored.name}".`);
    } catch {
      setPageError("Unable to reach the server. Please try again.");
    }
  }

  async function commitItemOrder(nextCategoryItems: MenuItemRecord[]) {
    if (selectedCategoryId === "ALL") return;
    setIsReordering(true);
    setPageError(null);

    try {
      const response = await fetch("/api/menu/items/reorder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          categoryId: selectedCategoryId,
          orderedIds: nextCategoryItems.map((i) => i.id),
        }),
      });
      if (!response.ok) {
        setPageError(
          await readApiClientError(response, "Could not save item order.")
        );
        return;
      }
      const reordered = (await response.json()) as MenuItemRecord[];
      const reorderedMap = new Map(reordered.map((r) => [r.id, r]));
      setItems((prev) => {
        const others = prev.filter((i) => i.categoryId !== selectedCategoryId);
        return [...others, ...reordered].map((i) => reorderedMap.get(i.id) ?? i);
      });
    } catch {
      setPageError("Unable to reach the server. Please try again.");
    } finally {
      setIsReordering(false);
    }
  }

  async function handleDropItem(targetId: string) {
    if (!canReorderInCurrentView || !draggedItemId || draggedItemId === targetId) {
      setDraggedItemId(null);
      return;
    }
    const fromIndex = filteredItems.findIndex((i) => i.id === draggedItemId);
    const toIndex = filteredItems.findIndex((i) => i.id === targetId);
    setDraggedItemId(null);
    if (fromIndex === -1 || toIndex === -1) return;

    const next = [...filteredItems];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    await commitItemOrder(next);
  }

  async function handleMoveItem(index: number, direction: -1 | 1) {
    if (!canReorderInCurrentView) return;
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= filteredItems.length) return;
    const next = [...filteredItems];
    const [moved] = next.splice(index, 1);
    next.splice(targetIndex, 0, moved);
    await commitItemOrder(next);
  }

  const selectedTaxRule = useMemo(() => {
    if (!draft) return null;
    return initialTaxRules.find((t) => t.id === draft.taxRuleId) ?? null;
  }, [draft, initialTaxRules]);

  const livePricePreview = useMemo(() => {
    if (!draft || !selectedTaxRule) return [];
    const rows: Array<{
      variantKey: string;
      variantName: string;
      channelId: string;
      channelName: string;
      valid: boolean;
      basePaise: number;
      taxPaise: number;
      cgstPaise: number;
      sgstPaise: number;
      totalPaise: number;
    }> = [];

    for (const v of draft.variants) {
      const vName = v.name.trim() || "Variant";
      for (const ch of initialSalesChannels) {
        const overrideText = (v.channelPricesRs[ch.id] ?? "").trim();
        const rawText = overrideText || v.priceRs.trim();
        if (!rawText) {
          rows.push({
            variantKey: v.key,
            variantName: vName,
            channelId: ch.id,
            channelName: ch.name,
            valid: false,
            basePaise: 0,
            taxPaise: 0,
            cgstPaise: 0,
            sgstPaise: 0,
            totalPaise: 0,
          });
          continue;
        }
        try {
          const amountPaise = rupeesToPaise(rawText);
          const breakdown = splitTax({
            amountPaise,
            rateBp: selectedTaxRule.rateBp,
            inclusive: previewInclusive,
          });
          rows.push({
            variantKey: v.key,
            variantName: vName,
            channelId: ch.id,
            channelName: ch.name,
            valid: true,
            ...breakdown,
          });
        } catch {
          rows.push({
            variantKey: v.key,
            variantName: vName,
            channelId: ch.id,
            channelName: ch.name,
            valid: false,
            basePaise: 0,
            taxPaise: 0,
            cgstPaise: 0,
            sgstPaise: 0,
            totalPaise: 0,
          });
        }
      }
    }
    return rows;
  }, [draft, selectedTaxRule, initialSalesChannels, previewInclusive]);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Header & Outlet Switcher */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Menu items</h1>
          <p className="text-sm text-muted-foreground">
            Manage dishes, variant prices, channel overrides, and outlet stock
            availability.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {outlets.length > 0 && (
            <div className="flex items-center gap-2">
              <Label
                htmlFor="outlet-switcher"
                className="text-xs text-muted-foreground"
              >
                Outlet
              </Label>
              <select
                id="outlet-switcher"
                value={selectedOutletId}
                onChange={(e) => void handleOutletChange(e.target.value)}
                disabled={isLoadingAvailability}
                className="h-9 rounded-md border border-input bg-background px-2.5 text-sm"
              >
                {outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {canEdit && (
            <Button
              type="button"
              size="sm"
              onClick={openCreateDrawer}
              disabled={initialCategories.length === 0}
            >
              <Plus className="mr-1.5 size-4" />
              Add item
            </Button>
          )}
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

      <div className="grid gap-6 md:grid-cols-[240px_1fr]">
        {/* Categories Sidebar */}
        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Categories</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 p-2 pt-0">
            <button
              type="button"
              onClick={() => setSelectedCategoryId("ALL")}
              className={cn(
                "flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm font-medium transition-colors",
                selectedCategoryId === "ALL"
                  ? "bg-primary text-primary-foreground"
                  : "hover:bg-muted"
              )}
            >
              <span>All items</span>
              <span className="text-xs opacity-80">
                {items.filter((i) => i.archivedAt === null).length}
              </span>
            </button>
            {initialCategories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategoryId(cat.id)}
                className={cn(
                  "flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm font-medium transition-colors",
                  selectedCategoryId === cat.id
                    ? "bg-primary text-primary-foreground"
                    : "hover:bg-muted"
                )}
              >
                <span className="truncate">{cat.name}</span>
                <span className="text-xs opacity-80">
                  {activeCategoryCounts.get(cat.id) ?? 0}
                </span>
              </button>
            ))}
          </CardContent>
        </Card>

        {/* Items Panel */}
        <div className="space-y-4">
          <Card>
            <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search menu items..."
                  aria-label="Search menu items"
                  className="pl-8"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    { id: "ALL", label: "All" },
                    { id: "VEG", label: "Veg" },
                    { id: "NON_VEG", label: "Non-veg" },
                    { id: "EGG", label: "Egg" },
                  ] as const
                ).map((pill) => (
                  <Button
                    key={pill.id}
                    type="button"
                    size="xs"
                    variant={foodTypeFilter === pill.id ? "default" : "outline"}
                    onClick={() => setFoodTypeFilter(pill.id)}
                  >
                    {pill.label}
                  </Button>
                ))}

                <label className="ml-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={showArchived}
                    onChange={(e) => setShowArchived(e.target.checked)}
                    className="size-3.5 rounded border-input"
                  />
                  Show archived
                </label>
              </div>
            </CardContent>
          </Card>

          {filteredItems.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center">
                <p className="text-sm font-medium">No menu items found</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {initialCategories.length === 0
                    ? "Create a category in Menu settings first, then add items."
                    : "Try clearing your filters or add a new item."}
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-2">
              {isReordering && (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" />
                  Saving item order...
                </p>
              )}
              {filteredItems.map((item, index) => {
                const isArchived = item.archivedAt !== null;
                const isAvailable = !unavailableIds.has(item.id);
                const minPrice = Math.min(
                  ...item.variants.map((v) => v.pricePaise)
                );
                const maxPrice = Math.max(
                  ...item.variants.map((v) => v.pricePaise)
                );
                const priceSummary =
                  minPrice === maxPrice
                    ? formatRupees(minPrice)
                    : `${formatRupees(minPrice)} – ${formatRupees(maxPrice)}`;

                return (
                  <Card
                    key={item.id}
                    draggable={canReorderInCurrentView && !isReordering}
                    onDragStart={() => setDraggedItemId(item.id)}
                    onDragOver={(e) => {
                      if (canReorderInCurrentView) e.preventDefault();
                    }}
                    onDrop={() => void handleDropItem(item.id)}
                    className={cn(
                      isArchived && "opacity-70",
                      draggedItemId === item.id && "opacity-50"
                    )}
                  >
                    <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex min-w-0 items-center gap-3">
                        {canReorderInCurrentView && (
                          <GripVertical
                            aria-hidden="true"
                            className="size-4 shrink-0 cursor-grab text-muted-foreground"
                          />
                        )}
                        <div className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted">
                          {item.imageUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={item.imageUrl}
                              alt={item.name}
                              className="size-full object-cover"
                            />
                          ) : (
                            <Utensils className="size-5 text-muted-foreground" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <FoodTypeDot foodType={item.foodType} />
                            <p className="truncate text-sm font-semibold">
                              {item.name}
                            </p>
                            {isArchived && (
                              <Badge variant="outline">Archived</Badge>
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {item.category.name} ·{" "}
                            {item.variants.length}{" "}
                            {item.variants.length === 1
                              ? "variant"
                              : "variants"}{" "}
                            · {priceSummary} · {item.taxRule.name}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {canToggleAvailability &&
                          selectedOutletId &&
                          !isArchived && (
                            <Button
                              type="button"
                              size="xs"
                              variant={isAvailable ? "secondary" : "outline"}
                              disabled={togglingItemId === item.id}
                              onClick={() => void handleToggleAvailability(item)}
                            >
                              {togglingItemId === item.id ? (
                                <Loader2 className="mr-1 size-3 animate-spin" />
                              ) : null}
                              {isAvailable ? "In stock" : "Out of stock"}
                            </Button>
                          )}

                        {canReorderInCurrentView && (
                          <>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              aria-label={`Move ${item.name} up`}
                              disabled={index === 0 || isReordering}
                              onClick={() => void handleMoveItem(index, -1)}
                            >
                              <ArrowUp className="size-3.5" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              aria-label={`Move ${item.name} down`}
                              disabled={
                                index === filteredItems.length - 1 ||
                                isReordering
                              }
                              onClick={() => void handleMoveItem(index, 1)}
                            >
                              <ArrowDown className="size-3.5" />
                            </Button>
                          </>
                        )}

                        {canEdit && (
                          <>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => openEditDrawer(item)}
                            >
                              <Pencil className="mr-1 size-3.5" />
                              Edit
                            </Button>
                            {isArchived ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => void handleRestoreItem(item)}
                              >
                                <RotateCcw className="mr-1 size-3.5" />
                                Restore
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="text-destructive hover:text-destructive"
                                onClick={() => setArchiveTarget(item)}
                              >
                                <Archive className="mr-1 size-3.5" />
                                Archive
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Item Editor Side Drawer */}
      <Sheet
        open={drawerOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            requestCloseDrawer();
          } else {
            setDrawerOpen(true);
          }
        }}
      >
        <SheetContent
          side="right"
          className="w-full overflow-y-auto sm:max-w-2xl"
        >
          <SheetHeader>
            <SheetTitle>
              {editingItem ? `Edit ${editingItem.name}` : "Add menu item"}
            </SheetTitle>
            <SheetDescription>
              Configure item details, variants, channel prices, and review the
              GST breakdown.
            </SheetDescription>
          </SheetHeader>

          {draft && (
            <form onSubmit={handleSaveItem} className="space-y-6 px-4 pb-6">
              {formError && (
                <div
                  role="alert"
                  className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                >
                  {formError}
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="item-name">Item name</Label>
                  <Input
                    id="item-name"
                    value={draft.name}
                    onChange={(e) =>
                      updateDraft((p) => ({ ...p, name: e.target.value }))
                    }
                    placeholder="e.g. Paneer Tikka"
                    disabled={isSaving}
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="item-description">
                    Description (optional)
                  </Label>
                  <Input
                    id="item-description"
                    value={draft.description}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        description: e.target.value,
                      }))
                    }
                    placeholder="Short description shown on menu"
                    disabled={isSaving}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="item-category">Category</Label>
                  <select
                    id="item-category"
                    value={draft.categoryId}
                    onChange={(e) =>
                      updateDraft((p) => ({ ...p, categoryId: e.target.value }))
                    }
                    disabled={isSaving}
                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm"
                  >
                    {initialCategories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="item-food-type">Food type</Label>
                  <select
                    id="item-food-type"
                    value={draft.foodType}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        foodType: e.target.value as FoodType,
                      }))
                    }
                    disabled={isSaving}
                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm"
                  >
                    <option value="VEG">Veg</option>
                    <option value="NON_VEG">Non-veg</option>
                    <option value="EGG">Egg</option>
                    <option value="NONE">None</option>
                  </select>
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="item-tax-rule">Tax rule</Label>
                  <select
                    id="item-tax-rule"
                    value={draft.taxRuleId}
                    onChange={(e) =>
                      updateDraft((p) => ({ ...p, taxRuleId: e.target.value }))
                    }
                    disabled={isSaving}
                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm"
                  >
                    {initialTaxRules.map((rule) => (
                      <option key={rule.id} value={rule.id}>
                        {rule.name} ({formatBasisPointsAsPercent(rule.rateBp)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Image Upload */}
              <div className="space-y-2">
                <Label htmlFor="item-image">Item image (optional)</Label>
                <div className="flex items-center gap-4">
                  <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted">
                    {draft.imagePreviewUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={draft.imagePreviewUrl}
                        alt="Item preview"
                        className="size-full object-cover"
                      />
                    ) : (
                      <ImagePlus className="size-5 text-muted-foreground" />
                    )}
                  </div>
                  <div className="flex-1 space-y-1">
                    <Input
                      id="item-image"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => void handleImageSelected(e)}
                      disabled={isUploadingImage || isSaving}
                    />
                    <p className="text-xs text-muted-foreground">
                      JPEG, PNG, or WebP, max 2 MB.
                    </p>
                    {imageError && (
                      <p className="text-xs text-destructive">{imageError}</p>
                    )}
                  </div>
                </div>
              </div>

              {/* Variants Table */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Variants & channel prices (₹)</Label>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      updateDraft((p) => ({
                        ...p,
                        variants: [
                          ...p.variants,
                          {
                            key: `v-${Date.now()}-${p.variants.length}`,
                            name: "",
                            priceRs: "",
                            channelPricesRs: {},
                          },
                        ],
                      }))
                    }
                  >
                    <Plus className="mr-1 size-3.5" />
                    Add variant
                  </Button>
                </div>

                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full text-xs">
                    <thead className="border-b bg-muted/50">
                      <tr>
                        <th className="px-2.5 py-2 text-left font-medium">
                          Variant
                        </th>
                        <th className="px-2.5 py-2 text-left font-medium">
                          Default (₹)
                        </th>
                        {initialSalesChannels.map((ch) => (
                          <th
                            key={ch.id}
                            className="px-2.5 py-2 text-left font-medium"
                          >
                            {ch.name} (₹)
                          </th>
                        ))}
                        <th className="px-2 py-2" />
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {draft.variants.map((variant, idx) => (
                        <tr key={variant.key}>
                          <td className="p-2">
                            <Input
                              aria-label={`Variant ${idx + 1} name`}
                              value={variant.name}
                              onChange={(e) =>
                                updateDraft((p) => ({
                                  ...p,
                                  variants: p.variants.map((v, i) =>
                                    i === idx
                                      ? { ...v, name: e.target.value }
                                      : v
                                  ),
                                }))
                              }
                              placeholder="e.g. Half"
                              className="h-8 text-xs"
                            />
                          </td>
                          <td className="p-2">
                            <Input
                              aria-label={`Variant ${idx + 1} default price`}
                              value={variant.priceRs}
                              onChange={(e) =>
                                updateDraft((p) => ({
                                  ...p,
                                  variants: p.variants.map((v, i) =>
                                    i === idx
                                      ? { ...v, priceRs: e.target.value }
                                      : v
                                  ),
                                }))
                              }
                              placeholder="200.00"
                              className="h-8 w-24 text-xs"
                            />
                          </td>
                          {initialSalesChannels.map((ch) => (
                            <td key={ch.id} className="p-2">
                              <Input
                                aria-label={`Variant ${idx + 1} ${ch.name} price`}
                                value={variant.channelPricesRs[ch.id] ?? ""}
                                onChange={(e) =>
                                  updateDraft((p) => ({
                                    ...p,
                                    variants: p.variants.map((v, i) =>
                                      i === idx
                                        ? {
                                            ...v,
                                            channelPricesRs: {
                                              ...v.channelPricesRs,
                                              [ch.id]: e.target.value,
                                            },
                                          }
                                        : v
                                    ),
                                  }))
                                }
                                placeholder="Use default"
                                className="h-8 w-24 text-xs"
                              />
                            </td>
                          ))}
                          <td className="p-2 text-right">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              aria-label={`Remove variant ${idx + 1}`}
                              disabled={draft.variants.length <= 1}
                              onClick={() =>
                                updateDraft((p) => ({
                                  ...p,
                                  variants: p.variants.filter(
                                    (_, i) => i !== idx
                                  ),
                                }))
                              }
                            >
                              <Trash2 className="size-3.5 text-destructive" />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Add-on Groups (multi-select, reorderable) */}
              {initialAddonGroups.length > 0 && (
                <div className="space-y-2">
                  <Label>Add-on groups (optional)</Label>
                  <div className="flex flex-wrap gap-2">
                    {initialAddonGroups.map((group) => {
                      const isAttached = draft.addonGroupIds.includes(group.id);
                      return (
                        <label
                          key={group.id}
                          className={cn(
                            "flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs",
                            isAttached
                              ? "border-primary bg-primary/10 font-medium"
                              : "hover:bg-muted"
                          )}
                        >
                          <input
                            type="checkbox"
                            checked={isAttached}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              updateDraft((p) => ({
                                ...p,
                                addonGroupIds: checked
                                  ? [...p.addonGroupIds, group.id]
                                  : p.addonGroupIds.filter(
                                      (id) => id !== group.id
                                    ),
                              }));
                            }}
                            className="size-3.5 rounded border-input"
                          />
                          <span>{group.name}</span>
                        </label>
                      );
                    })}
                  </div>

                  {draft.addonGroupIds.length > 1 && (
                    <ul className="divide-y rounded-md border text-xs">
                      {draft.addonGroupIds.map((groupId, idx) => {
                        const group = initialAddonGroups.find(
                          (g) => g.id === groupId
                        );
                        if (!group) return null;
                        return (
                          <li
                            key={groupId}
                            className="flex items-center justify-between px-2.5 py-1.5"
                          >
                            <span>
                              {idx + 1}. {group.name}
                            </span>
                            <div className="flex items-center gap-1">
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                aria-label={`Move ${group.name} up`}
                                disabled={idx === 0}
                                onClick={() =>
                                  updateDraft((p) => {
                                    const next = [...p.addonGroupIds];
                                    const [moved] = next.splice(idx, 1);
                                    next.splice(idx - 1, 0, moved);
                                    return { ...p, addonGroupIds: next };
                                  })
                                }
                              >
                                <ArrowUp className="size-3" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                aria-label={`Move ${group.name} down`}
                                disabled={
                                  idx === draft.addonGroupIds.length - 1
                                }
                                onClick={() =>
                                  updateDraft((p) => {
                                    const next = [...p.addonGroupIds];
                                    const [moved] = next.splice(idx, 1);
                                    next.splice(idx + 1, 0, moved);
                                    return { ...p, addonGroupIds: next };
                                  })
                                }
                              >
                                <ArrowDown className="size-3" />
                              </Button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}

              {/* Live Price Preview */}
              <Card data-testid="price-preview-panel">
                <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
                  <div>
                    <CardTitle className="text-sm">Price preview</CardTitle>
                    <CardDescription className="text-xs">
                      Calculated via @restaurant-saas/pricing (
                      {selectedTaxRule
                        ? `${selectedTaxRule.name} · ${formatBasisPointsAsPercent(selectedTaxRule.rateBp)}`
                        : "Select tax rule"}
                      )
                    </CardDescription>
                  </div>
                  <label className="flex items-center gap-1.5 text-xs font-medium">
                    <input
                      type="checkbox"
                      checked={previewInclusive}
                      onChange={(e) => setPreviewInclusive(e.target.checked)}
                      className="size-3.5 rounded border-input"
                    />
                    Prices include GST
                  </label>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="overflow-x-auto border-t">
                    <table className="w-full text-xs">
                      <thead className="border-b bg-muted/40">
                        <tr>
                          <th className="px-3 py-1.5 text-left font-medium">
                            Variant
                          </th>
                          <th className="px-3 py-1.5 text-left font-medium">
                            Channel
                          </th>
                          <th className="px-3 py-1.5 text-right font-medium">
                            Base
                          </th>
                          <th className="px-3 py-1.5 text-right font-medium">
                            CGST + SGST
                          </th>
                          <th className="px-3 py-1.5 text-right font-medium">
                            Customer pays
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {livePricePreview.map((row) => (
                          <tr
                            key={`${row.variantKey}-${row.channelId}`}
                            data-testid={`preview-${row.variantName}-${row.channelName}`}
                          >
                            <td className="px-3 py-1.5 font-medium">
                              {row.variantName}
                            </td>
                            <td className="px-3 py-1.5 text-muted-foreground">
                              {row.channelName}
                            </td>
                            {row.valid ? (
                              <>
                                <td className="px-3 py-1.5 text-right">
                                  {formatRupees(row.basePaise)}
                                </td>
                                <td className="px-3 py-1.5 text-right text-muted-foreground">
                                  {formatRupees(row.cgstPaise)} +{" "}
                                  {formatRupees(row.sgstPaise)} (
                                  {formatRupees(row.taxPaise)})
                                </td>
                                <td className="px-3 py-1.5 text-right font-semibold">
                                  {formatRupees(row.totalPaise)}
                                </td>
                              </>
                            ) : (
                              <td
                                colSpan={3}
                                className="px-3 py-1.5 text-right text-muted-foreground"
                              >
                                Enter a valid price
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>

              <SheetFooter className="flex-row justify-end gap-2 px-0">
                <Button
                  type="button"
                  variant="outline"
                  onClick={requestCloseDrawer}
                  disabled={isSaving}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={isSaving || isUploadingImage}>
                  {isSaving && (
                    <Loader2 className="mr-1.5 size-4 animate-spin" />
                  )}
                  {editingItem ? "Save changes" : "Create item"}
                </Button>
              </SheetFooter>
            </form>
          )}
        </SheetContent>
      </Sheet>

      {/* Unsaved Changes Confirmation */}
      <AlertDialog open={discardPromptOpen} onOpenChange={setDiscardPromptOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
            <AlertDialogDescription>
              You have unsaved edits on this item. Closing now will discard
              them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setDiscardPromptOpen(false);
                setIsDirty(false);
                setDrawerOpen(false);
              }}
            >
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Archive Item Confirmation */}
      <AlertDialog
        open={archiveTarget !== null}
        onOpenChange={(open) => {
          if (!open) setArchiveTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive menu item?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{archiveTarget?.name}&rdquo; will be hidden from the active
              menu. You can restore it anytime.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isArchiving}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void handleArchiveConfirm();
              }}
              disabled={isArchiving}
            >
              {isArchiving && (
                <Loader2 className="mr-1.5 size-4 animate-spin" />
              )}
              Archive item
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
