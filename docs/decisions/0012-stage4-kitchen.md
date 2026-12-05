# ADR 0012: Stage 4 Kitchen Stations, KOTs, KDS & Real-Time Updates

**Status**: Accepted

## Context
Stage 4 adds multi-station Kitchen Order Tickets (KOTs), station printer routing, a Kitchen Display System (`/kitchen` in `apps/pos`), kitchen settings (`/app/settings/kitchen` in `apps/dashboard`), and Socket.IO + Redis real-time updates across API instances.

## Decisions
1. **Kitchen-owned routing**: `kitchen_station`, `station_route`, `station_printer`, `kot`, `kot_item`, and `kot_sequence` live in the kitchen module with `tenant_id`, RLS enabled+forced, and composite FKs. Resolution order is item override -> category route -> outlet default station.
2. **Immutable sent items & daily KOT numbering**: Only unsent quantities (`qty - sent_qty`) create `NEW` KOTs (one per station) using `SELECT ... FOR UPDATE` on `kot_sequence` per `(outlet_id, business_date)`. Decreasing or voiding sent items requires `VOID_ITEM` manager approval and creates a `CANCEL` KOT; editing notes/add-ons after send is rejected.
3. **Forward-only status & audited recall**: KOTs move `NEW -> PREPARING -> READY -> SERVED`. `POST /kots/:id/recall` (`READY -> PREPARING`) is audit-logged. Order item `kitchen_status` and `pos_order.ready_at` derive from KOT states.
4. **Post-commit real-time & Rule 34 resync**: Socket.IO (`RedisIoAdapter`) authenticates handshake JWTs, disconnects on expiry, enforces `outlet:<id>` / `station:<id>` room access, and emits `kot.created`, `kot.updated`, `kot.recalled`, `order.updated`, `order.ready`, and `print.failed` only after transaction commit with per-outlet Redis `seq` numbers. Clients resync via `GET /kots` on reconnect or sequence gaps and poll every 10s while disconnected.
5. **Non-blocking KOT printing**: `packages/receipt` (`buildKotDocument`) omits all prices and highlights `CANCELLED` slips and reprints. Print failures mark `kot.print_status = FAILED` and emit `print.failed` without failing or blocking order creation/settlement.
