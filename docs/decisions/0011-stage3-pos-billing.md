# ADR 0011: Stage 3 POS, Billing, Printing, and Approvals

**Status**: Accepted

## Context
Stage 3 adds tablet-first POS ordering (`apps/pos`), GST-compliant invoicing and credit notes (`apps/api`), ESC/POS & HTML receipt rendering (`packages/receipt`), and local/LAN printing (`apps/print-agent`, `tools/virtual-printer`).

## Decisions
1. **Server-side pricing & idempotency**: All order and bill totals are recalculated on the API using integer-paise arithmetic in `packages/pricing`. POS mutations carry a client-generated `clientId` UUID and use optimistic locking (`version` -> `409 Conflict` on stale writes).
2. **Gapless FY invoice numbering & immutability**: Invoice and credit-note numbers are allocated inside the billing transaction with `SELECT ... FOR UPDATE` on `invoice_sequence` per `(outlet_id, series, financial_year)` (April–March) within 16 characters. Issued invoices are immutable; cancellations and adjustments create `CreditNote` rows.
3. **Manager approvals**: Discounts above `maxDiscountBpWithoutApproval`, post-bill voids, bill cancellations, and partial credit notes require a single-use, 2-minute, order-bound `approvalId` issued via `POST /approvals` with PIN rate limiting and audit logging.
4. **GST schemes**: `REGULAR` outlets issue `TAX_INVOICE` with per-line CGST/SGST; `COMPOSITION` and `UNREGISTERED` outlets issue `BILL_OF_SUPPLY` with zero tax.
5. **Non-blocking printing**: `packages/receipt` produces neutral receipt layouts rendered to ESC/POS or HTML. Print jobs queue asynchronously to LAN or WebSocket-paired `print-agent` USB printers (30s ack timeout, 3 retries) so print failures never block billing.
