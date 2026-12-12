# Runbook: Customer Says a Bill Is Wrong

1. **Never edit an issued invoice (Rule 23):** Issued invoices are immutable.
2. **Inspect the bill:** Look up the invoice number in Dashboard -> `/app/billing` (or `/app/sync` if it came from an offline POS).
   - Check `isFlagged` / `/app/sync` review queue for `PRICE_MISMATCH` (if a menu price changed while the POS was offline, Rule 63 keeps the device's issued bill and flags it for manager review).
3. **Check totals:** Compare line items, add-ons, discounts, GST scheme (`REGULAR` CGST/SGST vs `COMPOSITION` Bill of Supply), and round-off.
4. **Fix the difference:**
   - **Overcharged:** Issue a **Credit Note** (partial or full) from `/app/billing` with manager approval and refund via Cash/UPI/Card.
   - **Undercharged:** Cancel the wrong invoice (creates a full credit note) and issue a new corrected invoice.
5. **Audit trail:** Confirm the credit note and approval appear in `/app/audit-logs`.
