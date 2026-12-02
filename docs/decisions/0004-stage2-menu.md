# ADR 0004: Stage 2 Menu, Variants, Channel Pricing & Versioning

## Context
Stage 2 introduces tenant-wide menus shared across outlets, per-channel pricing overrides, per-outlet stock availability, and offline-friendly POS menu caching.

## Decisions
1. **Variants as the pricing unit**: Every `menu_item` requires at least one `variant` (`variant.price_paise` in integer paise). Simple single-price items use a `"Regular"` variant. Updates reconcile variants by `id` and archive omitted variants via `archived_at`—rows are never hard-deleted so historical bills and open orders remain accurate.
2. **Channel price overrides**: `sales_channel` rows (`DINE_IN`, `TAKEAWAY`, `ONLINE` seeded per tenant, plus custom channels) allow optional `channel_price` rows per `(variant_id, channel_id)`. When absent, the POS and `priceTable` fall back to `variant.price_paise`.
3. **Integer money & tax**: All money is integer paise and tax rates are integer basis points (`rate_bp`). All tax splits (`splitTax`) and rupee parsing (`rupeesToPaise`) go through `packages/pricing` without floating-point math.
4. **Composite foreign keys & RLS**: Menu tables carry `tenant_id` with `ENABLE` + `FORCE ROW LEVEL SECURITY` for `app_user` and composite `(tenant_id, id)` foreign keys to prevent cross-tenant references at the schema level.
5. **`menu_version` & POS caching**: Every menu write (setup, items, add-ons, availability, bulk import) increments `tenant.menu_version` and records an `audit_log` row inside the same transaction. `GET /menu/pos` emits an `ETag` based on `menu_version` (`304` on `If-None-Match`), and POS clients poll `GET /menu/version` to refetch only on change.
