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
