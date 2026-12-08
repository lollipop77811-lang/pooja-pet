# ADR 0013: Stage 5 Day Close, Reports & Inventory

**Status**: Accepted

## Context
Stage 5 adds business-day open/close (Z-report), P0/P1 sales/GST/inventory reporting with Excel/PDF/CSV exports, and multi-outlet inventory (ingredients, purchases, recipes, wastage, adjustments, stock counts, and outbox-driven sales stock deduction).

## Decisions
1. **Business-date & Day Close (Rules 40, 46)**: `day_session` and `cash_movement` (`PAY_IN`/`PAY_OUT`) track one session per `(outlet_id, business_date)` using `businessDayStartHour` IST. Closed days are read-only; reopening requires `Owner` and writes an `audit_log` entry. Z-reports render via `packages/receipt` (`buildDayCloseDocument`).
2. **Reports & Exports (Rules 40–41)**: `ReportsService` computes all P0, P1, and Inventory reports on issued invoices and credit notes (reducing figures in the credit note's business-date period), scoped to Manager-assigned outlets, with formula-escaped Excel/CSV and HTML-to-PDF exports.
3. **Ledger & Decimal Precision (Rules 42–44)**: `stock_movement` is the immutable ledger (`NUMERIC(14,3)` quantities, `NUMERIC(14,4)` unit costs in paise via `decimal.js`); `stock_balance` is updated in the same transaction. Weighted average cost per outlet recalculates on every posted purchase (excluding GST, marked for CA review) and positive stock restoration.
4. **Outbox Stock Deduction (Rule 45)**: Billing inserts `INVOICE_ISSUED` / `CREDIT_NOTE_ISSUED` `outbox_event` rows inside the billing transaction so billing never waits on or fails due to inventory. A BullMQ worker (`inventory-stock-outbox`) deducts/reverses stock idempotently via `stock_movement` unique keys, retries up to 5 times, and runs a nightly reconciliation job.
5. **Tenant Isolation & RLS**: All 15 Stage 5 tables have `tenant_id`, indexes, composite FKs, and `ENABLE` + `FORCE ROW LEVEL SECURITY`.
