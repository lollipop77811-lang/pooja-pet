import { describe, expect, it } from 'vitest';
import {
  addQty,
  applyWastageBp,
  computeMovementValuePaise,
  computeWeightedAverageCost,
  convertToBaseQty,
  formatQty,
  formatUnitCost,
  getDefaultUnitsForBaseUnit,
  subQty,
} from '../src/inventory/inventory-decimal.js';

describe('Inventory Decimal Helper (Rule 43 & 44)', () => {
  it('avoids JS floating point drift and enforces 3/4 decimal scales', () => {
    expect(formatQty(addQty('0.1', '0.2'))).toBe('0.300');
    expect(formatQty(subQty('1.005', '0.002'))).toBe('1.003');
    expect(formatQty(convertToBaseQty('2.5', '1000'))).toBe('2500.000');
    expect(formatQty(applyWastageBp('100.000', 500))).toBe('105.000');
    expect(formatUnitCost('12.34567')).toBe('12.3457');
    expect(computeMovementValuePaise('250.000', '0.5050')).toBe(126);
  });

  it('recalculates weighted average cost per outlet on purchase', () => {
    const res = computeWeightedAverageCost({
      currentQtyBase: '1000.000',
      currentAvgCostPaise: '5.0000', // 5000 paise total
      addedQtyBase: '500.000',
      addedTotalCostPaise: 4000, // 8.0000 paise/unit
    });
    expect(res.newQtyBase).toBe('1500.000');
    expect(res.newAvgCostPaise).toBe('6.0000');
    expect(res.newValuePaise).toBe(9000);
  });

  it('returns default units per base unit', () => {
    expect(getDefaultUnitsForBaseUnit('G')).toEqual([
      { name: 'g', factor: '1.000' },
      { name: 'kg', factor: '1000.000' },
    ]);
    expect(getDefaultUnitsForBaseUnit('ML')).toEqual([
      { name: 'ml', factor: '1.000' },
      { name: 'litre', factor: '1000.000' },
    ]);
    expect(getDefaultUnitsForBaseUnit('PC')).toEqual([{ name: 'pc', factor: '1.000' }]);
  });
});
