# Restaurant SaaS

Multi-tenant restaurant SaaS for cloud kitchens, restaurants, and hybrids in India. Built as a TypeScript monorepo using pnpm workspaces (`apps/api`, `apps/dashboard`, `apps/admin`).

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

Apply all Prisma migrations and seed plans (`trial`, `starter`, `growth`), global permissions, system roles, and the Super Admin account (`SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD`):

```bash
pnpm --filter api exec prisma migrate deploy
pnpm --filter api exec prisma db seed
```

(You can also run `pnpm --filter api prisma:seed`.)

### 4. Run Apps Locally

Start each app in a separate terminal:

```bash
# NestJS API (http://localhost:3000)
pnpm --filter api start:dev

# Restaurant Dashboard (http://localhost:3001)
pnpm --filter dashboard dev

# Super Admin Console (http://localhost:3002)
pnpm --filter admin dev
```

In development, OTP codes for `/signup` and `/login` are logged to the API server console via `ConsoleOtpSender`.

### 5. Build, Lint & Test

```bash
pnpm lint
pnpm build
pnpm test
pnpm --filter dashboard test:e2e
```

Note: `apps/api` integration tests and `pnpm --filter dashboard test:e2e` require Docker PostgreSQL and Redis to be running (`docker compose up -d`).

## Database Migration Rules

1. **Every database change is a migration file**: Never modify the database directly. Update `apps/api/prisma/schema.prisma` and create a migration with `pnpm --filter api prisma:migrate -- --name <name>`.
2. **Never edit an old migration**: Committed migrations are immutable. Always create a new migration to alter schema or roles. See [ADR 0001: Database Migrations](docs/decisions/0001-database-migrations.md) and [ADR 0002: Stage 1 Architecture](docs/decisions/0002-stage1.md).
