# Restaurant SaaS

Multi-tenant restaurant SaaS for cloud kitchens, restaurants, and hybrids in India. Built as a TypeScript monorepo using pnpm workspaces (`apps/api`, `apps/dashboard`, `apps/admin`, `apps/pos`, `apps/web`).

## Prerequisites

- Node.js 22+
- pnpm 12+
- Docker (for PostgreSQL 17 and Redis 7)

## Getting Started

### 1. Environment Setup

Copy `.env.example` to `.env` at the repository root and to `apps/api/.env`, then set local values as needed:

```bash
cp .env.example .env
cp .env.example apps/api/.env
```

### 2. Install & Start Infrastructure

```bash
pnpm install
docker compose up -d
```

### 3. Database Migrations & Seed

Apply all Prisma migrations and seed plans (`trial`, `starter`, `growth`), global permissions, system roles, Super Admin (`SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD`), and the local/staging demo tenants (**Demo Cloud Kitchen** with 30 items and **Demo Restaurant** with 50 items):

```bash
pnpm --filter api exec prisma migrate deploy
pnpm --filter api seed
```

Note: `pnpm --filter api seed` is idempotent and refuses to run when `NODE_ENV=production`. Demo owner phones can be customized with `DEMO_CLOUD_KITCHEN_OWNER_PHONE` and `DEMO_RESTAURANT_OWNER_PHONE` (cashiers `ck_cashier` / `rest_cashier` use PIN `1234`).

### 4. Run Apps Locally

Start each app in a separate terminal:

```bash
# NestJS API (http://localhost:3000)
pnpm --filter api start:dev

# Restaurant Dashboard (http://localhost:3001)
pnpm --filter dashboard dev

# Super Admin Console (http://localhost:3002)
pnpm --filter admin dev

# Marketing Website (http://localhost:3003)
pnpm --filter web dev

# POS PWA (http://localhost:5173) & Kitchen Display (/kitchen)
pnpm --filter pos dev

# Print Agent (pairs with a 6-digit code from /app/settings/printers)
pnpm --filter print-agent dev -- --api http://localhost:3000 --code <6-digit-code> --name "Front Counter"

# Development Virtual Receipt & KOT Printer (Preview http://localhost:9200)
# Single printer (TCP :9100):
pnpm virtual-printer
# Multiple station printers side by side:
pnpm virtual-printer --printer receipt:9100 --printer tandoor:9101 --printer bar:9102
# Fault simulation options (globally or per printer label): --offline <label>, --slow <label>:<ms>, --paper-out <label>, --width 58|80
```

In development, OTP codes for `/signup` and `/login` are logged to the API server console via `ConsoleOtpSender`.

### 5. Build, Lint & Test

```bash
pnpm lint
pnpm build
pnpm test
pnpm --filter api test:golden
pnpm --filter api test:golden:inventory
pnpm --filter dashboard test:e2e
pnpm --filter pos test:e2e
```

Note: `apps/api` integration tests and `pnpm --filter dashboard test:e2e` require Docker PostgreSQL and Redis to be running (`docker compose up -d`).

## Database Migration Rules

1. **Every database change is a migration file**: Never modify the database directly. Update `apps/api/prisma/schema.prisma` and create a migration with `pnpm --filter api prisma:migrate -- --name <name>`.
2. **Never edit an old migration**: Committed migrations are immutable. Always create a new migration to alter schema or roles. See [ADR 0001: Database Migrations](docs/decisions/0001-database-migrations.md), [ADR 0002: Stage 1 Architecture](docs/decisions/0002-stage1.md), [ADR 0003: Pricing & Tax Rounding](docs/decisions/0003-pricing-and-tax-rounding.md), [ADR 0004: Stage 2 Menu](docs/decisions/0004-stage2-menu.md), [ADR 0013: Stage 5 Day Close, Reports & Inventory](docs/decisions/0013-stage5-inventory-and-reports.md), and [ADR 0014: Stage 6 Staff, Payroll, Subscriptions & Platform Ops](docs/decisions/0014-stage6-platform.md).

## Stage 2 Menu & POS Contract

- **Menu Management (Dashboard)**: `/app/menu` (items, variants, channel prices, live GST preview, S3/MinIO image upload), `/app/menu/settings` (categories, tax rules, sales channels), `/app/menu/addons`, `/app/menu/availability` (outlet stock screen), and `/app/menu/import` (3-step Excel/CSV import & export).
- **POS Menu Contract**: See [docs/api/menu-contract.md](docs/api/menu-contract.md) and interactive Swagger docs at `GET /api/docs` on `apps/api`.
- **Stage 5 (Day Close, Reports & Inventory)**: Day open/close & Z-report in `apps/pos`; P0/P1 sales, GST, and inventory reports (`/app/reports`) plus stock, ingredients, purchases/suppliers, wastage, adjustments, counts, and recipes (`/app/inventory/*`) in `apps/dashboard`.
- **Stage 6 (Staff, Payroll, Billing & Platform Ops)**: Attendance (`/app/attendance/*`) & Owner-only payroll (`/app/payroll/*`), Razorpay subscriptions & GST platform invoices (`/app/settings/subscription`), `EntitlementService` limits & read-only mode, Super Admin TOTP & audited impersonation (`apps/admin`), support tickets & real OTP/email providers, and public marketing/legal/pricing site (`apps/web`).
- **Object Storage**: `docker compose up -d` starts MinIO on port `9000` (console `9001`) with a public-read `menu-images` bucket for local menu item images.
