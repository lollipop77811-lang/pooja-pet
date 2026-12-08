import { formatRupees } from "@restaurant-saas/pricing";

export type IngredientBaseUnit = "G" | "ML" | "PC";

export interface IngredientUnitRecord {
  id: string;
  name: string;
  factor: string;
}

export interface IngredientOutletConfigRecord {
  id: string;
  outletId: string;
  reorderLevel: string;
  parLevel: string | null;
  isTracked: boolean;
}

export interface IngredientRecord {
  id: string;
  name: string;
  sku: string | null;
  baseUnit: IngredientBaseUnit;
  category: string;
  isActive: boolean;
  archivedAt: string | null;
  units: IngredientUnitRecord[];
  outletConfigs: IngredientOutletConfigRecord[];
}

export interface StockItemRecord {
  ingredientId: string;
  name: string;
  sku: string | null;
  category: string;
  baseUnit: IngredientBaseUnit;
  qtyBase: string;
  avgCostPaise: string;
  valuePaise: number;
  reorderLevel: string;
  parLevel: string | null;
  isTracked: boolean;
  status: "OK" | "LOW" | "NEGATIVE";
}

export interface StockMovementLedgerRow {
  id: string;
  type: string;
  qtyBase: string;
  unitCostPaise: string;
  valuePaise: number;
  referenceType: string;
  referenceId: string;
  businessDate: string;
  reason: string | null;
  createdAt: string;
  runningQtyBase: string;
  runningValuePaise: number;
  ingredient: {
    id: string;
    name: string;
    baseUnit: IngredientBaseUnit;
  };
}

export interface SupplierRecord {
  id: string;
  name: string;
  phone: string | null;
  gstin: string | null;
  address: string | null;
  archivedAt: string | null;
}

export interface PurchaseLineRecord {
  id: string;
  ingredientId: string;
  unitId: string;
  qty: string;
  qtyBase: string;
  unitPricePaise: number;
  taxRateBp: number;
  lineTotalPaise: number;
  ingredient: { id: string; name: string; baseUnit: IngredientBaseUnit };
  unit: { id: string; name: string; factor: string };
}

export interface PurchaseRecord {
  id: string;
  outletId: string;
  supplierId: string;
  invoiceNo: string;
  invoiceDate: string;
  businessDate: string;
  status: "DRAFT" | "POSTED" | "CANCELLED";
  subtotalPaise: number;
  taxPaise: number;
  otherChargesPaise: number;
  totalPaise: number;
  notes: string | null;
  createdAt: string;
  postedAt: string | null;
  supplier: { id: string; name: string };
  lines: PurchaseLineRecord[];
}

export interface StockCountLineRecord {
  id: string;
  ingredientId: string;
  systemQty: string;
  countedQty: string;
  differenceQty: string;
  ingredient: {
    id: string;
    name: string;
    baseUnit: IngredientBaseUnit;
    category: string;
    units: IngredientUnitRecord[];
  };
}

export interface StockCountRecord {
  id: string;
  outletId: string;
  businessDate: string;
  status: "DRAFT" | "POSTED";
  notes: string | null;
  postedAt: string | null;
  createdAt: string;
  lines: StockCountLineRecord[];
}

export interface RecipeChannelPricing {
  channelId: string | null;
  channelCode: string;
  channelName: string;
  sellingPricePaise: number;
  netSellingPricePaise: number;
  foodCostPercent: number | null;
}

export interface RecipeLineItem {
  id: string;
  ingredientId: string;
  ingredientName: string;
  baseUnit: IngredientBaseUnit;
  qtyBase: string;
  wastageBp: number;
  effectiveQtyBase: string;
  avgCostPaise: string;
  lineCostPaise: number;
}

export interface RecipeItemRecord {
  targetType: "VARIANT" | "ADDON";
  targetId: string;
  variantId: string | null;
  addonId: string | null;
  categoryId: string | null;
  categoryName: string | null;
  itemId: string | null;
  itemName: string | null;
  name: string;
  hasRecipe: boolean;
  recipeId: string | null;
  notes: string | null;
  outletId: string | null;
  theoreticalCostPaise: number;
  defaultSellingPricePaise: number;
  defaultNetSellingPricePaise: number;
  defaultFoodCostPercent: number | null;
  channelPrices: RecipeChannelPricing[];
  lines: RecipeLineItem[];
}

export interface OutboxEventRecord {
  id: string;
  type: string;
  status: "PENDING" | "DONE" | "FAILED";
  attempts: number;
  lastError: string | null;
  createdAt: string;
  processedAt: string | null;
}

export function formatFriendlyQty(
  qtyBaseInput: string | number,
  baseUnit: IngredientBaseUnit,
): string {
  const n = Number(qtyBaseInput);
  if (!Number.isFinite(n)) return `${qtyBaseInput} ${baseUnit.toLowerCase()}`;

  if (baseUnit === "G") {
    if (Math.abs(n) >= 1000) {
      return `${(n / 1000).toFixed(3).replace(/\.?0+$/, "")} kg`;
    }
    return `${n.toFixed(3).replace(/\.?0+$/, "")} g`;
  }
  if (baseUnit === "ML") {
    if (Math.abs(n) >= 1000) {
      return `${(n / 1000).toFixed(3).replace(/\.?0+$/, "")} L`;
    }
    return `${n.toFixed(3).replace(/\.?0+$/, "")} ml`;
  }
  return `${n.toFixed(3).replace(/\.?0+$/, "")} pc`;
}

export function formatSignedRupees(paise: number): string {
  const rounded = Math.round(paise);
  if (rounded < 0) {
    return `-${formatRupees(Math.abs(rounded))}`;
  }
  return formatRupees(rounded);
}

export function getFoodCostTone(percent: number | null): {
  label: string;
  className: string;
} {
  if (percent === null) {
    return { label: "—", className: "bg-muted text-muted-foreground" };
  }
  if (percent < 30) {
    return {
      label: `${percent.toFixed(1)}%`,
      className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
    };
  }
  if (percent <= 40) {
    return {
      label: `${percent.toFixed(1)}%`,
      className: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
    };
  }
  return {
    label: `${percent.toFixed(1)}%`,
    className: "bg-red-500/15 text-red-700 dark:text-red-400",
  };
}
