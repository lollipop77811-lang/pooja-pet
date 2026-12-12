# Project context (read this before every task)

Product: multi-tenant restaurant SaaS for cloud kitchens, restaurants and hybrids in India. Billing, menu, inventory, staff.

Stack: pnpm monorepo. apps/api (NestJS + TypeScript + Prisma + PostgreSQL + Redis), apps/dashboard (Next.js + Tailwind), apps/pos (Vite React PWA), packages/shared-types, packages/ui.

Rules that never change:
1. Multi-tenant: one shared database. Every customer-owned table has tenant_id (uuid) and an index on it. Postgres Row-Level Security is enabled AND forced on all of them. The app connects as a non-owner role (app_user) that cannot bypass RLS.
2. Every database change is a Prisma migration file. Never edit a merged migration.
3. IDs are uuids. Timestamps are stored in UTC. Money is integer paise (not used in Stage 1).
4. Never hard-delete business data. Use archived_at.
5. Secrets only in .env (never committed). Hash passwords and PINs with argon2.
6. Every endpoint checks permission with the @RequirePermission decorator. Default is deny.
7. Every sensitive action writes an audit_log row.
8. Add tests for everything you build. Keep changes small and scoped to the task. Do not add features that were not requested.
9. Use TypeScript strict mode. No "any" without a comment explaining why.
10. After each task, list the files you changed and how to verify the work.

## Menu and pricing rules (added in Stage 2)
11. All price and tax maths goes through packages/pricing only. Never use floating point for money or tax anywhere. Prices are integer paise, tax rates are integer basis points (500 = 5%).
12. The menu is tenant-level and shared by all outlets. Availability (in/out of stock) is per outlet. Each item has at least one variant; variant.price_paise is the default price and channel_price rows override it per sales channel.
13. Every menu write increments tenant.menu_version inside the same transaction, and writes an audit_log row.
14. Menu rows are archived, never deleted, because past bills must still show what was sold.
15. Use composite foreign keys (tenant_id, id) so a row can never reference a row of another tenant.

## Orders and billing rules (added in Stage 3)
20. The API recalculates every order and bill total with packages/pricing. Totals sent by a client are ignored.
21. Every POS write (create order, add items, payment, settle) carries a client-generated uuid (client_id). Repeating a request with the same client_id returns the original result and creates nothing new.
22. Order lines snapshot item name, variant name, unit price, add-ons and tax rate when added. Menu changes never alter existing orders or bills.
23. An issued invoice is never edited or deleted. Corrections and cancellations create a credit note.
24. Invoice numbers are consecutive and gapless per outlet, series and financial year (April-March), at most 16 characters, and are allocated inside the same transaction that issues the invoice.
25. Voids, discounts above the outlet limit, and bill cancellation need a manager approval recorded with who approved it.
26. Outlets have a GST scheme: REGULAR (tax invoice with CGST/SGST), COMPOSITION or UNREGISTERED (Bill of Supply, no tax charged).
27. Concurrent edits to the same order use optimistic locking (a version column). A stale update returns 409.

## Kitchen rules (added in Stage 4)
30. Each outlet has kitchen stations. A menu category routes to one station; an item may override its category; anything unrouted goes to the outlet's default station. Routing lives in the kitchen module, not in the menu tables.
31. Only order items that have not been sent yet go into a new KOT, as one KOT per station. Every KOT has a number per outlet and business day.
32. After an item has been sent to the kitchen, it is never edited in place. More quantity creates a new KOT for the extra; less quantity or removal creates a cancellation KOT and needs manager approval (approval action VOID_ITEM).
33. Kitchen status moves forward only: NEW -> PREPARING -> READY -> SERVED. Recall (READY back to PREPARING) is allowed and audit-logged.
34. The kitchen screen and POS must recover from a lost connection by re-fetching active KOTs; real-time events are a speed-up, never the only source of truth.

## Day close, reports and inventory rules (added in Stage 5)
40. Reports use business date (the outlet's business day, which starts at businessDayStartHour IST), never the UTC calendar date.
41. Sales reports count issued invoices only; cancelled invoices and credit notes reduce the figures in the period the credit note was issued. Every report states its period, outlet and generated time.
42. Stock is a ledger: every change is a stock_movement row. stock_balance is a cache updated in the same transaction and must always equal the sum of movements.
43. Inventory quantities are NUMERIC(14,3) in the ingredient's base unit (g, ml or pc) and are calculated with a decimal library, never JavaScript numbers. Unit costs are NUMERIC paise with 4 decimals; values shown or stored as money are rounded to whole paise.
44. Stock cost uses the weighted average cost per outlet, recalculated on every purchase.
45. Sales deduct stock when an invoice is issued, through an outbox event processed by a background job, idempotent per invoice. Billing never waits for or fails because of inventory. Credit notes reverse the deduction.
46. A business day can be closed once per outlet; a closed day is read-only. Reopening needs the Owner and is audit-logged.

## Staff, salary and platform rules (added in Stage 6)
50. Attendance times are stored in UTC and shown in IST. A staff member can have only one open clock-in. Manual corrections need a reason and are audit-logged.
51. Salary maths uses integer paise; days are counted in half-day units (integers). Salary amounts are visible only with salary.view (Owner). A finalized salary sheet is read-only; changes need reopening by the Owner, audit-logged.
52. Plan limits and modules are checked in ONE place: EntitlementService. Every create action that a plan limits (outlets, users) calls it.
53. Subscription state changes only from verified Razorpay webhooks (signature checked, processed once per event id) or Super Admin actions. Client-side payment success is never trusted on its own.
54. A suspended (read-only) tenant can still log in, view and export its data, but cannot create orders, bills or other new records.
55. Every Super Admin action is audit-logged with the admin's id; login-as needs a reason, lasts at most 30 minutes, and appears in the customer's own audit log.
56. Platform invoices (what we bill our customers) use their own gapless series and never mix with customers' restaurant invoices.

## Offline and production rules (added in Stage 7)
60. Offline, the POS may create orders, add items, send KOTs to local printers, apply discounts within the limit, take payments and issue bills. Anything needing manager approval, menu changes, day close and reports are online-only.
61. Each POS device has its own registered device code and invoice series. Offline, the device allocates the next number in its own series; the server accepts only the expected next number for that series and reports any gap.
62. Offline commands are stored in a persistent queue on the device and replayed in order with their client_id. Commands are never dropped silently; failures go to a "needs attention" list.
63. Offline bills are calculated with packages/pricing against the device's cached menu_version. On sync the server recalculates against that menu version; a difference is flagged for review, never applied silently to an issued bill.
64. A device cannot log out, wipe data or unregister while it has unsynced commands.
65. Production data is never used in development or testing. Migrations must be backwards compatible with the previous app version (expand, then contract).
