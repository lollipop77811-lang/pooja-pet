# ADR 0010: Bill Calculation Rules

**Status**: Proposed — **to be reviewed by a chartered accountant** before launch.

## Rules (Integer Paise Only, No Floating Point)
1. **Line gross**: `(unitPricePaise + sum(addonPricesPaise)) * qty`, where `qty >= 1`.
2. **Line discount**: Applied to line gross (`PERCENT` in basis points via `roundHalfUp`, or fixed `AMOUNT`), capped at line gross (never below 0).
3. **Order discount**: Applied to the sum of line nets (`PERCENT` via `roundHalfUp`, or fixed `AMOUNT`, capped at that sum) and apportioned across lines proportionally using the largest-remainder method so line discount shares sum exactly to the order discount.
4. **Tax & GST scheme**:
   - `REGULAR` (`TAX_INVOICE`): each line's net after discounts is passed to `splitTax(net, taxRateBp, pricesIncludeGst)` for taxable value, CGST (`floor(tax/2)`), and SGST (`tax - cgst`).
   - `COMPOSITION` / `UNREGISTERED` (`BILL_OF_SUPPLY`): tax rates are treated as `0` bp (no tax charged).
5. **Service charge**: If present, `roundHalfUp(totalTaxable * rateBp / 10000)`, plus exclusive tax via `splitTax(..., inclusive = false)` at `serviceCharge.taxRateBp` (`0` for non-`REGULAR` schemes).
6. **Grand total & round-off**: `taxable + lineTax + serviceCharge + serviceChargeTax`. When `roundOff` is true, rounds to the nearest rupee (`100` paise, `50` paise rounds up) and records signed `roundOffPaise`.
