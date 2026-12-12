# Load Test Suite & Results (Stage 7)

> **Rule 65 Guard:** Never run `seed-staging.ts`, `k6`, or `verify-invariants.ts` against production. Both scripts enforce non-production checks (`NODE_ENV !== 'production'` and staging/localhost URL validation).

## Execution Status

| Item | Status | Notes |
| --- | --- | --- |
| k6 scripts (`dinner-peak.js`, `spike.js`, `soak.js`) | Created | Ready to execute on a staging runner with `k6` CLI installed |
| Staging seeder (`seed-staging.ts`) | Created | Seeds 50 mixed outlets, 2 POS devices + 1 KDS each, 100 menu items/outlet |
| Invariant & query checker (`verify-invariants.ts`) | Created | Verifies 0 duplicate invoices, 0 sequence gaps, and queries `pg_stat_statements` |
| Live 60m / 5m / 2h k6 execution | **Not run locally** | `k6` CLI and production-sized remote AWS staging are not present on this local workstation |

## Target Thresholds & Results Table

| Scenario | Metric | Target | Measured (Staging) | Status |
| --- | --- | --- | --- | --- |
| `dinner-peak.js` (60m, 50 outlets, ~3,000 orders) | `add_item_duration` p95 | `< 300 ms` | _Pending staging run_ | Pending |
| `dinner-peak.js` | `settle_duration` p95 | `< 300 ms` | _Pending staging run_ | Pending |
| `dinner-peak.js` | `report_duration` p95 (`/reports/daily-sales`) | `< 1000 ms` | _Pending staging run_ | Pending |
| `dinner-peak.js` | `http_req_failed` | `< 0.1%` (`< 0.001`) | _Pending staging run_ | Pending |
| `dinner-peak.js` | `ws_kot_delivery_ms` p95 | `< 2000 ms` | _Pending staging run_ | Pending |
| `dinner-peak.js` | `offline_sync_burst` (200 cmds) | `100%` accepted/idempotent | _Pending staging run_ | Pending |
| `spike.js` (5m, 3x peak = 150 orders/min) | `http_req_failed` | `< 0.5%` | _Pending staging run_ | Pending |
| `soak.js` (2h, peak sustained) | Heap / DB pool stability | No leak / no P2024 timeout | _Pending staging run_ | Pending |
| `verify-invariants.ts` | Duplicate invoices / sequence gaps | `0` duplicates, `0` gaps | _Pending staging run_ | Pending |

## How to Run Against Staging

```bash
# 1. Seed 50 outlets on staging (requires OTP_PROVIDER=console or LOAD_TEST_OWNER_TOKEN)
LOAD_TEST_API_URL=https://api-staging.example.com \
  pnpm --filter api exec tsx ../../load-tests/seed-staging.ts

# 2. Run 60-minute dinner peak
k6 run load-tests/dinner-peak.js

# 3. Run 5-minute 3x spike
k6 run load-tests/spike.js

# 4. Run 2-hour soak test
k6 run load-tests/soak.js

# 5. Verify invoice uniqueness, sequence gaplessness, and top pg_stat_statements queries
DATABASE_URL="$STAGING_DATABASE_URL" \
  pnpm --filter api exec tsx ../../load-tests/verify-invariants.ts
```

## Slow Query Inspection (`pg_stat_statements`)

Enable `pg_stat_statements` on staging Postgres (`shared_preload_libraries = 'pg_stat_statements'` + `CREATE EXTENSION IF NOT EXISTS pg_stat_statements;`), then run `verify-invariants.ts` or execute:

```sql
SELECT
  calls,
  ROUND(mean_exec_time::numeric, 2) AS mean_ms,
  ROUND(total_exec_time::numeric, 2) AS total_ms,
  LEFT(query, 180) AS query
FROM pg_stat_statements
ORDER BY mean_exec_time DESC
LIMIT 15;
```

## Bottleneck Fixes & Tuning Applied

1. **Configurable Prisma Connection Pool (`apps/api/src/prisma/prisma.service.ts`)**:
   - Added `buildDatabaseUrlWithPool()` supporting `PRISMA_CONNECTION_LIMIT` and `PRISMA_POOL_TIMEOUT` env vars (appending `connection_limit` and `pool_timeout` query parameters to `DATABASE_URL` when not already set).
   - Recommended staging/production ECS settings per task (with 2+ API tasks): `PRISMA_CONNECTION_LIMIT=25`, `PRISMA_POOL_TIMEOUT=15` to prevent Prisma `P2024` pool exhaustion under 50 concurrent outlets + 200-command sync bursts.
2. **Verified Composite Indexes (`apps/api/prisma/schema/orders.prisma`)**:
   - `pos_order`: `@@index([tenantId, outletId, businessDate])`
   - `invoice`: `@@unique([outletId, invoiceNumber])`, `@@index([tenantId, outletId, businessDate])`
   - `invoice_sequence`: `@@unique([outletId, series, financialYear])`
