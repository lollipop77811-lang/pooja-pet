import { Decimal } from 'decimal.js';
import type { IngredientBaseUnit } from '@prisma/client';

export type DecimalInput = Decimal | string | number;

const QTY_SCALE = 3;
const COST_SCALE = 4;

export function qtyDecimal(value: DecimalInput): Decimal {
  return new Decimal(value).toDecimalPlaces(QTY_SCALE, Decimal.ROUND_HALF_UP);
}

export function costDecimal(value: DecimalInput): Decimal {
  return new Decimal(value).toDecimalPlaces(COST_SCALE, Decimal.ROUND_HALF_UP);
}

export function formatQty(value: DecimalInput): string {
  return qtyDecimal(value).toFixed(QTY_SCALE);
}

export function formatUnitCost(value: DecimalInput): string {
  return costDecimal(value).toFixed(COST_SCALE);
}

export function addQty(a: DecimalInput, b: DecimalInput): Decimal {
  return new Decimal(a).plus(b).toDecimalPlaces(QTY_SCALE, Decimal.ROUND_HALF_UP);
}

export function subQty(a: DecimalInput, b: DecimalInput): Decimal {
  return new Decimal(a).minus(b).toDecimalPlaces(QTY_SCALE, Decimal.ROUND_HALF_UP);
}

export function convertToBaseQty(qty: DecimalInput, factor: DecimalInput): Decimal {
  return new Decimal(qty).times(factor).toDecimalPlaces(QTY_SCALE, Decimal.ROUND_HALF_UP);
}

export function applyWastageBp(qtyBase: DecimalInput, wastageBp: number): Decimal {
  const multiplier = new Decimal(10_000 + wastageBp).div(10_000);
  return new Decimal(qtyBase)
    .times(multiplier)
    .toDecimalPlaces(QTY_SCALE, Decimal.ROUND_HALF_UP);
}

export function roundPaise(value: DecimalInput): number {
  return new Decimal(value).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
}

export function computeMovementValuePaise(
  qtyBase: DecimalInput,
  unitCostPaise: DecimalInput,
): number {
  return roundPaise(new Decimal(qtyBase).times(unitCostPaise));
}

export function computeWeightedAverageCost(params: {
  currentQtyBase: DecimalInput;
  currentAvgCostPaise: DecimalInput;
  addedQtyBase: DecimalInput;
  addedTotalCostPaise: number;
}): {
  newQtyBase: string;
  newAvgCostPaise: string;
  newValuePaise: number;
} {
  const curQty = qtyDecimal(params.currentQtyBase);
  const addQtyVal = qtyDecimal(params.addedQtyBase);
  const newQty = curQty.plus(addQtyVal).toDecimalPlaces(QTY_SCALE, Decimal.ROUND_HALF_UP);

  if (newQty.lte(0)) {
    return {
      newQtyBase: formatQty(newQty),
      newAvgCostPaise: formatUnitCost(0),
      newValuePaise: 0,
    };
  }

  const curValue = curQty.gt(0)
    ? curQty.times(costDecimal(params.currentAvgCostPaise))
    : new Decimal(0);
  const totalValue = curValue.plus(params.addedTotalCostPaise);
  const newAvgCost = totalValue
    .div(newQty)
    .toDecimalPlaces(COST_SCALE, Decimal.ROUND_HALF_UP);

  return {
    newQtyBase: formatQty(newQty),
    newAvgCostPaise: formatUnitCost(newAvgCost),
    newValuePaise: roundPaise(newQty.times(newAvgCost)),
  };
}

export function getDefaultUnitsForBaseUnit(
  baseUnit: IngredientBaseUnit,
): Array<{ name: string; factor: string }> {
  switch (baseUnit) {
    case 'G':
      return [
        { name: 'g', factor: '1.000' },
        { name: 'kg', factor: '1000.000' },
      ];
    case 'ML':
      return [
        { name: 'ml', factor: '1.000' },
        { name: 'litre', factor: '1000.000' },
      ];
    case 'PC':
      return [{ name: 'pc', factor: '1.000' }];
  }
}
