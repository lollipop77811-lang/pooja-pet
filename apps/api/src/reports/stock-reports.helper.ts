import { type Prisma, StockMovementType } from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  applyWastageBp,
  costDecimal,
  formatQty,
  roundPaise,
} from '../inventory/inventory-decimal.js';
import type {
  ReportMeta,
  ReportOutletMeta,
  ReportParams,
  ReportResult,
  ReportRow,
} from './reports.types.js';

export const INVENTORY_REPORT_NAMES = new Set([
  'stock-summary',
  'consumption',
  'wastage',
  'purchases',
  'food-cost',
  'variance',
]);

function buildMeta(
  title: string,
  outlets: ReportOutletMeta[],
  params: ReportParams,
  generatedAt: string,
  subtitle?: string,
): ReportMeta {
  return {
    title,
    ...(subtitle ? { subtitle } : {}),
    period: { fromDate: params.fromDate, toDate: params.toDate },
    outlets,
    generatedAt,
    timezone: 'Asia/Kolkata',
  };
}

export async function runStockReport(
  tx: Prisma.TransactionClient,
  tenantId: string,
  reportName: string,
  outlets: ReportOutletMeta[],
  outletIds: string[],
  params: ReportParams,
  generatedAt: string,
): Promise<ReportResult | null> {
  switch (reportName) {
    case 'stock-summary':
      return buildStockSummaryReport(tx, tenantId, outlets, outletIds, params, generatedAt);
    case 'consumption':
      return buildConsumptionReport(tx, tenantId, outlets, outletIds, params, generatedAt);
    case 'wastage':
      return buildWastageReport(tx, tenantId, outlets, outletIds, params, generatedAt);
    case 'purchases':
      return buildPurchasesReport(tx, tenantId, outlets, outletIds, params, generatedAt);
    case 'food-cost':
      return buildFoodCostReport(tx, tenantId, outlets, outletIds, params, generatedAt);
    case 'variance':
      return buildVarianceReport(tx, tenantId, outlets, outletIds, params, generatedAt);
    default:
      return null;
  }
}

async function buildStockSummaryReport(
  tx: Prisma.TransactionClient,
  tenantId: string,
  outlets: ReportOutletMeta[],
  outletIds: string[],
  params: ReportParams,
  generatedAt: string,
): Promise<ReportResult> {
  const [ingredients, beforeMovs, periodMovs] = await Promise.all([
    tx.ingredient.findMany({
      where: { tenantId, archivedAt: null },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    }),
    outletIds.length > 0
      ? tx.stockMovement.findMany({
          where: {
            tenantId,
            outletId: { in: outletIds },
            businessDate: { lt: params.fromDate },
          },
          select: { ingredientId: true, qtyBase: true, valuePaise: true },
        })
      : Promise.resolve([]),
    outletIds.length > 0
      ? tx.stockMovement.findMany({
          where: {
            tenantId,
            outletId: { in: outletIds },
            businessDate: { gte: params.fromDate, lte: params.toDate },
          },
          select: { ingredientId: true, type: true, qtyBase: true, valuePaise: true },
        })
      : Promise.resolve([]),
  ]);

  const buckets = new Map<
    string,
    {
      openingQty: Decimal;
      openingValue: number;
      purchasesQty: Decimal;
      purchasesValue: number;
      salesQty: Decimal;
      salesValue: number;
      wastageQty: Decimal;
      wastageValue: number;
      adjCountQty: Decimal;
      adjCountValue: number;
    }
  >();

  const getBucket = (ingredientId: string) => {
    let b = buckets.get(ingredientId);
    if (!b) {
      b = {
        openingQty: new Decimal(0),
        openingValue: 0,
        purchasesQty: new Decimal(0),
        purchasesValue: 0,
        salesQty: new Decimal(0),
        salesValue: 0,
        wastageQty: new Decimal(0),
        wastageValue: 0,
        adjCountQty: new Decimal(0),
        adjCountValue: 0,
      };
      buckets.set(ingredientId, b);
    }
    return b;
  };

  for (const m of beforeMovs) {
    const b = getBucket(m.ingredientId);
    b.openingQty = b.openingQty.plus(m.qtyBase.toString());
    b.openingValue += m.valuePaise;
  }

  for (const m of periodMovs) {
    const b = getBucket(m.ingredientId);
    const q = new Decimal(m.qtyBase.toString());
    switch (m.type) {
      case StockMovementType.OPENING:
        b.openingQty = b.openingQty.plus(q);
        b.openingValue += m.valuePaise;
        break;
      case StockMovementType.PURCHASE:
        b.purchasesQty = b.purchasesQty.plus(q);
        b.purchasesValue += m.valuePaise;
        break;
      case StockMovementType.SALE:
      case StockMovementType.SALE_REVERSAL:
        b.salesQty = b.salesQty.plus(q);
        b.salesValue += m.valuePaise;
        break;
      case StockMovementType.WASTAGE:
        b.wastageQty = b.wastageQty.plus(q);
        b.wastageValue += m.valuePaise;
        break;
      case StockMovementType.ADJUSTMENT:
      case StockMovementType.COUNT:
        b.adjCountQty = b.adjCountQty.plus(q);
        b.adjCountValue += m.valuePaise;
        break;
    }
  }

  let totOpenVal = 0;
  let totPurVal = 0;
  let totSaleVal = 0;
  let totWasteVal = 0;
  let totAdjVal = 0;
  let totCloseVal = 0;

  const rows: ReportRow[] = ingredients.map((ing) => {
    const b = getBucket(ing.id);
    const closingQty = b.openingQty
      .plus(b.purchasesQty)
      .plus(b.salesQty)
      .plus(b.wastageQty)
      .plus(b.adjCountQty)
      .toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
    const closingValue =
      b.openingValue +
      b.purchasesValue +
      b.salesValue +
      b.wastageValue +
      b.adjCountValue;

    totOpenVal += b.openingValue;
    totPurVal += b.purchasesValue;
    totSaleVal += b.salesValue;
    totWasteVal += b.wastageValue;
    totAdjVal += b.adjCountValue;
    totCloseVal += closingValue;

    return {
      ingredientId: ing.id,
      ingredientName: ing.name,
      baseUnit: ing.baseUnit,
      openingQty: formatQty(b.openingQty),
      openingValuePaise: b.openingValue,
      purchasesQty: formatQty(b.purchasesQty),
      purchasesValuePaise: b.purchasesValue,
      salesQty: formatQty(b.salesQty),
      salesValuePaise: b.salesValue,
      wastageQty: formatQty(b.wastageQty),
      wastageValuePaise: b.wastageValue,
      adjustmentsAndCountsQty: formatQty(b.adjCountQty),
      adjustmentsAndCountsValuePaise: b.adjCountValue,
      closingQty: formatQty(closingQty),
      closingValuePaise: closingValue,
    };
  });

  return {
    meta: buildMeta('Stock Summary', outlets, params, generatedAt),
    columns: [
      { key: 'ingredientName', label: 'Ingredient', type: 'string' },
      { key: 'baseUnit', label: 'Unit', type: 'string' },
      { key: 'openingQty', label: 'Opening Qty', type: 'string' },
      { key: 'openingValuePaise', label: 'Opening Val', type: 'paise' },
      { key: 'purchasesQty', label: 'Purchases Qty', type: 'string' },
      { key: 'purchasesValuePaise', label: 'Purchases Val', type: 'paise' },
      { key: 'salesQty', label: 'Sales Qty', type: 'string' },
      { key: 'salesValuePaise', label: 'Sales Val', type: 'paise' },
      { key: 'wastageQty', label: 'Wastage Qty', type: 'string' },
      { key: 'wastageValuePaise', label: 'Wastage Val', type: 'paise' },
      { key: 'adjustmentsAndCountsQty', label: 'Adj/Count Qty', type: 'string' },
      { key: 'adjustmentsAndCountsValuePaise', label: 'Adj/Count Val', type: 'paise' },
      { key: 'closingQty', label: 'Closing Qty', type: 'string' },
      { key: 'closingValuePaise', label: 'Closing Val', type: 'paise' },
    ],
    rows,
    totals: {
      ingredientName: 'Total',
      openingValuePaise: totOpenVal,
      purchasesValuePaise: totPurVal,
      salesValuePaise: totSaleVal,
      wastageValuePaise: totWasteVal,
      adjustmentsAndCountsValuePaise: totAdjVal,
      closingValuePaise: totCloseVal,
    },
  };
}

async function buildConsumptionReport(
  tx: Prisma.TransactionClient,
  tenantId: string,
  outlets: ReportOutletMeta[],
  outletIds: string[],
  params: ReportParams,
  generatedAt: string,
): Promise<ReportResult> {
  const [movements, invoices, recipes] = await Promise.all([
    outletIds.length > 0
      ? tx.stockMovement.findMany({
          where: {
            tenantId,
            outletId: { in: outletIds },
            type: { in: [StockMovementType.SALE, StockMovementType.SALE_REVERSAL] },
            businessDate: { gte: params.fromDate, lte: params.toDate },
          },
          include: { ingredient: { select: { name: true, baseUnit: true } } },
          orderBy: [{ businessDate: 'asc' }],
        })
      : Promise.resolve([]),
    outletIds.length > 0
      ? tx.invoice.findMany({
          where: {
            tenantId,
            outletId: { in: outletIds },
            status: 'ISSUED',
            businessDate: { gte: params.fromDate, lte: params.toDate },
          },
          include: {
            order: {
              include: { items: { where: { status: 'ACTIVE' } } },
            },
          },
        })
      : Promise.resolve([]),
    tx.recipe.findMany({
      where: { tenantId, variantId: { not: null } },
      include: { lines: true },
    }),
  ]);

  const recipeByVariant = new Map(recipes.map((r) => [r.variantId as string, r.lines]));
  const driverMap = new Map<string, Map<string, Decimal>>();

  for (const inv of invoices) {
    for (const item of inv.order.items) {
      const lines = recipeByVariant.get(item.variantId);
      if (!lines) continue;
      const itemLabel = `${item.itemName} (${item.variantName})`;
      for (const l of lines) {
        const used = applyWastageBp(l.qtyBase.toString(), l.wastageBp).times(item.qty);
        let ingDrivers = driverMap.get(l.ingredientId);
        if (!ingDrivers) {
          ingDrivers = new Map();
          driverMap.set(l.ingredientId, ingDrivers);
        }
        ingDrivers.set(itemLabel, (ingDrivers.get(itemLabel) ?? new Decimal(0)).plus(used));
      }
    }
  }

  const topItemsByIngredient: Record<
    string,
    Array<{ item: string; qtyBase: string }>
  > = {};
  for (const [ingId, dMap] of driverMap.entries()) {
    topItemsByIngredient[ingId] = Array.from(dMap.entries())
      .sort((a, b) => b[1].cmp(a[1]))
      .slice(0, 5)
      .map(([item, q]) => ({ item, qtyBase: formatQty(q) }));
  }

  const byDateIng = new Map<
    string,
    {
      businessDate: string;
      ingredientId: string;
      ingredientName: string;
      baseUnit: string;
      qtyUsed: Decimal;
      valuePaise: number;
    }
  >();

  for (const m of movements) {
    const key = `${m.businessDate}|${m.ingredientId}`;
    let entry = byDateIng.get(key);
    if (!entry) {
      entry = {
        businessDate: m.businessDate,
        ingredientId: m.ingredientId,
        ingredientName: m.ingredient.name,
        baseUnit: m.ingredient.baseUnit,
        qtyUsed: new Decimal(0),
        valuePaise: 0,
      };
      byDateIng.set(key, entry);
    }
    entry.qtyUsed = entry.qtyUsed.minus(m.qtyBase.toString());
    entry.valuePaise -= m.valuePaise;
  }

  let totalValuePaise = 0;
  const rows: ReportRow[] = Array.from(byDateIng.values()).map((e) => {
    totalValuePaise += e.valuePaise;
    const top = (topItemsByIngredient[e.ingredientId] ?? [])
      .slice(0, 3)
      .map((t) => `${t.item}: ${t.qtyBase}`)
      .join('; ');
    return {
      businessDate: e.businessDate,
      ingredientId: e.ingredientId,
      ingredientName: e.ingredientName,
      baseUnit: e.baseUnit,
      qtyUsed: formatQty(e.qtyUsed),
      valuePaise: e.valuePaise,
      topItems: top || '—',
    };
  });

  return {
    meta: buildMeta('Sales Consumption', outlets, params, generatedAt),
    columns: [
      { key: 'businessDate', label: 'Business Date', type: 'string' },
      { key: 'ingredientName', label: 'Ingredient', type: 'string' },
      { key: 'baseUnit', label: 'Unit', type: 'string' },
      { key: 'qtyUsed', label: 'Qty Consumed', type: 'string' },
      { key: 'valuePaise', label: 'Cost Value', type: 'paise' },
      { key: 'topItems', label: 'Top Driving Items', type: 'string' },
    ],
    rows,
    totals: {
      businessDate: 'Total',
      valuePaise: totalValuePaise,
    },
    sections: { topItemsByIngredient },
  };
}

async function buildWastageReport(
  tx: Prisma.TransactionClient,
  tenantId: string,
  outlets: ReportOutletMeta[],
  outletIds: string[],
  params: ReportParams,
  generatedAt: string,
): Promise<ReportResult> {
  const movements =
    outletIds.length > 0
      ? await tx.stockMovement.findMany({
          where: {
            tenantId,
            outletId: { in: outletIds },
            type: StockMovementType.WASTAGE,
            businessDate: { gte: params.fromDate, lte: params.toDate },
          },
          include: { ingredient: { select: { name: true, baseUnit: true } } },
        })
      : [];

  const grouped = new Map<
    string,
    {
      ingredientName: string;
      baseUnit: string;
      reason: string;
      qty: Decimal;
      valuePaise: number;
      entries: number;
    }
  >();

  for (const m of movements) {
    const reason = (m.reason ?? 'OTHER').split(':')[0].trim();
    const key = `${m.ingredientId}|${reason}`;
    let g = grouped.get(key);
    if (!g) {
      g = {
        ingredientName: m.ingredient.name,
        baseUnit: m.ingredient.baseUnit,
        reason,
        qty: new Decimal(0),
        valuePaise: 0,
        entries: 0,
      };
      grouped.set(key, g);
    }
    g.qty = g.qty.minus(m.qtyBase.toString());
    g.valuePaise -= m.valuePaise;
    g.entries += 1;
  }

  let totalValuePaise = 0;
  let totalEntries = 0;
  const rows: ReportRow[] = Array.from(grouped.values())
    .sort((a, b) => b.valuePaise - a.valuePaise)
    .map((g) => {
      totalValuePaise += g.valuePaise;
      totalEntries += g.entries;
      return {
        ingredientName: g.ingredientName,
        baseUnit: g.baseUnit,
        reason: g.reason,
        qty: formatQty(g.qty),
        valuePaise: g.valuePaise,
        entries: g.entries,
      };
    });

  return {
    meta: buildMeta('Wastage Report', outlets, params, generatedAt),
    columns: [
      { key: 'ingredientName', label: 'Ingredient', type: 'string' },
      { key: 'baseUnit', label: 'Unit', type: 'string' },
      { key: 'reason', label: 'Reason', type: 'string' },
      { key: 'qty', label: 'Wasted Qty', type: 'string' },
      { key: 'valuePaise', label: 'Value Lost', type: 'paise' },
      { key: 'entries', label: 'Entries', type: 'number' },
    ],
    rows,
    totals: {
      ingredientName: 'Total',
      valuePaise: totalValuePaise,
      entries: totalEntries,
    },
  };
}

async function buildPurchasesReport(
  tx: Prisma.TransactionClient,
  tenantId: string,
  outlets: ReportOutletMeta[],
  outletIds: string[],
  params: ReportParams,
  generatedAt: string,
): Promise<ReportResult> {
  const purchases =
    outletIds.length > 0
      ? await tx.purchase.findMany({
          where: {
            tenantId,
            outletId: { in: outletIds },
            status: 'POSTED',
            businessDate: { gte: params.fromDate, lte: params.toDate },
          },
          include: {
            supplier: { select: { id: true, name: true } },
            lines: {
              include: {
                ingredient: { select: { id: true, name: true, baseUnit: true } },
              },
            },
          },
        })
      : [];

  const grouped = new Map<
    string,
    {
      supplierName: string;
      ingredientName: string;
      baseUnit: string;
      qtyBase: Decimal;
      valuePaise: number;
      invoices: Set<string>;
    }
  >();

  for (const p of purchases) {
    for (const l of p.lines) {
      const key = `${p.supplierId}|${l.ingredientId}`;
      let g = grouped.get(key);
      if (!g) {
        g = {
          supplierName: p.supplier.name,
          ingredientName: l.ingredient.name,
          baseUnit: l.ingredient.baseUnit,
          qtyBase: new Decimal(0),
          valuePaise: 0,
          invoices: new Set(),
        };
        grouped.set(key, g);
      }
      g.qtyBase = g.qtyBase.plus(l.qtyBase.toString());
      g.valuePaise += l.lineTotalPaise;
      g.invoices.add(p.id);
    }
  }

  let totalValuePaise = 0;
  const rows: ReportRow[] = Array.from(grouped.values())
    .sort((a, b) => b.valuePaise - a.valuePaise)
    .map((g) => {
      totalValuePaise += g.valuePaise;
      const avgPricePaise = g.qtyBase.gt(0)
        ? roundPaise(new Decimal(g.valuePaise).div(g.qtyBase))
        : 0;
      return {
        supplierName: g.supplierName,
        ingredientName: g.ingredientName,
        baseUnit: g.baseUnit,
        qtyBase: formatQty(g.qtyBase),
        valuePaise: g.valuePaise,
        avgPricePaise,
        invoiceCount: g.invoices.size,
      };
    });

  return {
    meta: buildMeta('Purchases by Supplier & Ingredient', outlets, params, generatedAt),
    columns: [
      { key: 'supplierName', label: 'Supplier', type: 'string' },
      { key: 'ingredientName', label: 'Ingredient', type: 'string' },
      { key: 'baseUnit', label: 'Unit', type: 'string' },
      { key: 'qtyBase', label: 'Qty Purchased', type: 'string' },
      { key: 'valuePaise', label: 'Total Value', type: 'paise' },
      { key: 'avgPricePaise', label: 'Avg Price / Base Unit', type: 'paise' },
      { key: 'invoiceCount', label: 'Invoices', type: 'number' },
    ],
    rows,
    totals: {
      supplierName: 'Total',
      valuePaise: totalValuePaise,
    },
  };
}

async function buildFoodCostReport(
  tx: Prisma.TransactionClient,
  tenantId: string,
  outlets: ReportOutletMeta[],
  outletIds: string[],
  params: ReportParams,
  generatedAt: string,
): Promise<ReportResult> {
  const [invoices, recipes, balances] = await Promise.all([
    outletIds.length > 0
      ? tx.invoice.findMany({
          where: {
            tenantId,
            outletId: { in: outletIds },
            status: 'ISSUED',
            businessDate: { gte: params.fromDate, lte: params.toDate },
          },
          include: {
            order: {
              include: { items: { where: { status: 'ACTIVE' } } },
            },
          },
        })
      : Promise.resolve([]),
    tx.recipe.findMany({
      where: { tenantId, variantId: { not: null } },
      include: { lines: true },
    }),
    outletIds.length > 0
      ? tx.stockBalance.findMany({
          where: { tenantId, outletId: { in: outletIds } },
          select: { outletId: true, ingredientId: true, avgCostPaise: true },
        })
      : Promise.resolve([]),
  ]);

  const recipeByVariant = new Map(recipes.map((r) => [r.variantId as string, r.lines]));
  const avgCostByOutletIng = new Map(
    balances.map((b) => [`${b.outletId}|${b.ingredientId}`, costDecimal(b.avgCostPaise.toString())]),
  );

  const byVariant = new Map<
    string,
    {
      variantId: string;
      itemName: string;
      variantName: string;
      qtySold: number;
      netSalesPaise: number;
      theoreticalCostPaise: number;
      hasRecipe: boolean;
    }
  >();

  for (const inv of invoices) {
    for (const item of inv.order.items) {
      const recipeLines = recipeByVariant.get(item.variantId);
      const hasRecipe = Boolean(recipeLines && recipeLines.length > 0);
      let unitCost = new Decimal(0);
      if (recipeLines) {
        for (const l of recipeLines) {
          const eff = applyWastageBp(l.qtyBase.toString(), l.wastageBp);
          const avg = avgCostByOutletIng.get(`${inv.outletId}|${l.ingredientId}`) ?? new Decimal(0);
          unitCost = unitCost.plus(eff.times(avg));
        }
      }

      const lineCostPaise = roundPaise(unitCost.times(item.qty));
      const addonsTotal = Array.isArray(item.addons)
        ? (item.addons as Array<{ pricePaise?: number }>).reduce(
            (s, a) => s + Number(a.pricePaise ?? 0),
            0,
          )
        : 0;
      const lineNetPaise = (item.unitPricePaise + addonsTotal) * item.qty;

      let entry = byVariant.get(item.variantId);
      if (!entry) {
        entry = {
          variantId: item.variantId,
          itemName: item.itemName,
          variantName: item.variantName,
          qtySold: 0,
          netSalesPaise: 0,
          theoreticalCostPaise: 0,
          hasRecipe,
        };
        byVariant.set(item.variantId, entry);
      }
      entry.qtySold += item.qty;
      entry.netSalesPaise += lineNetPaise;
      entry.theoreticalCostPaise += lineCostPaise;
    }
  }

  let totalQty = 0;
  let totalNetSales = 0;
  let totalCost = 0;
  const itemsWithoutRecipes: Array<{
    variantId: string;
    itemName: string;
    variantName: string;
    qtySold: number;
    netSalesPaise: number;
  }> = [];

  const rows: ReportRow[] = [];
  for (const e of byVariant.values()) {
    totalQty += e.qtySold;
    totalNetSales += e.netSalesPaise;
    totalCost += e.theoreticalCostPaise;
    if (!e.hasRecipe) {
      itemsWithoutRecipes.push({
        variantId: e.variantId,
        itemName: e.itemName,
        variantName: e.variantName,
        qtySold: e.qtySold,
        netSalesPaise: e.netSalesPaise,
      });
    }
    const foodCostBp =
      e.netSalesPaise > 0
        ? Math.round((e.theoreticalCostPaise / e.netSalesPaise) * 10_000)
        : 0;
    rows.push({
      itemName: e.itemName,
      variantName: e.variantName,
      qtySold: e.qtySold,
      netSalesPaise: e.netSalesPaise,
      theoreticalCostPaise: e.theoreticalCostPaise,
      foodCostBp,
      recipeStatus: e.hasRecipe ? 'Costed' : 'Missing recipe',
    });
  }

  const totalFoodCostBp =
    totalNetSales > 0 ? Math.round((totalCost / totalNetSales) * 10_000) : 0;

  return {
    meta: buildMeta('Theoretical Food Cost', outlets, params, generatedAt),
    columns: [
      { key: 'itemName', label: 'Item', type: 'string' },
      { key: 'variantName', label: 'Variant', type: 'string' },
      { key: 'qtySold', label: 'Qty Sold', type: 'number' },
      { key: 'netSalesPaise', label: 'Net Sales', type: 'paise' },
      { key: 'theoreticalCostPaise', label: 'Theoretical Cost', type: 'paise' },
      { key: 'foodCostBp', label: 'Food Cost %', type: 'bp' },
      { key: 'recipeStatus', label: 'Recipe', type: 'string' },
    ],
    rows,
    totals: {
      itemName: 'Total',
      qtySold: totalQty,
      netSalesPaise: totalNetSales,
      theoreticalCostPaise: totalCost,
      foodCostBp: totalFoodCostBp,
    },
    sections: { itemsWithoutRecipes },
  };
}

async function buildVarianceReport(
  tx: Prisma.TransactionClient,
  tenantId: string,
  outlets: ReportOutletMeta[],
  outletIds: string[],
  params: ReportParams,
  generatedAt: string,
): Promise<ReportResult> {
  const [counts, balances] = await Promise.all([
    outletIds.length > 0
      ? tx.stockCount.findMany({
          where: {
            tenantId,
            outletId: { in: outletIds },
            status: 'POSTED',
            businessDate: { gte: params.fromDate, lte: params.toDate },
          },
          include: {
            lines: {
              include: { ingredient: { select: { name: true, baseUnit: true } } },
            },
          },
          orderBy: [{ businessDate: 'desc' }, { postedAt: 'desc' }],
        })
      : Promise.resolve([]),
    outletIds.length > 0
      ? tx.stockBalance.findMany({
          where: { tenantId, outletId: { in: outletIds } },
          select: { outletId: true, ingredientId: true, avgCostPaise: true },
        })
      : Promise.resolve([]),
  ]);

  const avgCostMap = new Map(
    balances.map((b) => [`${b.outletId}|${b.ingredientId}`, costDecimal(b.avgCostPaise.toString())]),
  );

  let totalVarianceValuePaise = 0;
  const rows: ReportRow[] = [];

  for (const count of counts) {
    for (const line of count.lines) {
      const avg = avgCostMap.get(`${count.outletId}|${line.ingredientId}`) ?? new Decimal(0);
      const diffDec = new Decimal(line.differenceQty.toString());
      const varianceValuePaise = roundPaise(diffDec.times(avg));
      totalVarianceValuePaise += varianceValuePaise;

      rows.push({
        businessDate: count.businessDate,
        ingredientName: line.ingredient.name,
        baseUnit: line.ingredient.baseUnit,
        theoreticalQty: formatQty(line.systemQty.toString()),
        countedQty: formatQty(line.countedQty.toString()),
        varianceQty: formatQty(diffDec),
        varianceValuePaise,
      });
    }
  }

  return {
    meta: buildMeta('Stock Count Variance', outlets, params, generatedAt),
    columns: [
      { key: 'businessDate', label: 'Count Date', type: 'string' },
      { key: 'ingredientName', label: 'Ingredient', type: 'string' },
      { key: 'baseUnit', label: 'Unit', type: 'string' },
      { key: 'theoreticalQty', label: 'Theoretical Closing', type: 'string' },
      { key: 'countedQty', label: 'Counted Closing', type: 'string' },
      { key: 'varianceQty', label: 'Variance Qty', type: 'string' },
      { key: 'varianceValuePaise', label: 'Variance Value', type: 'paise' },
    ],
    rows,
    totals: {
      businessDate: 'Total',
      varianceValuePaise: totalVarianceValuePaise,
    },
  };
}
