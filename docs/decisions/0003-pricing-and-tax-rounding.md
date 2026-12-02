# ADR 0003: Pricing and Tax Rounding Rules

## Status
Proposed (pending Chartered Accountant review before launch)

## Decision
- **Integer-only representation**: All money values are non-negative safe integers in **paise** (`₹1 = 100 paise`) and tax rates are integer **basis points** (`500 = 5%`). Floating-point arithmetic is prohibited.
- **Tax calculation (`splitTax`)**: Uses `BigInt` **round-half-up** (`remainder * 2 >= denominator` rounds up):
  - *Tax-inclusive*: `base = roundHalfUp(amount * 10000 / (10000 + rateBp))`, `tax = amount - base`, `total = amount`.
  - *Tax-exclusive*: `tax = roundHalfUp(amount * rateBp / 10000)`, `base = amount`, `total = amount + tax`.
- **CGST / SGST split**: `cgst = floor(tax / 2)` and `sgst = tax - cgst` so `cgst + sgst === tax` holds for odd-paisa taxes.
- **CA Sign-off**: A chartered accountant must review and approve these rounding and GST split rules prior to production launch.
