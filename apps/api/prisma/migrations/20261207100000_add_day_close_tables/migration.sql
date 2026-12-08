-- AlterEnum
ALTER TYPE "ApprovalAction" ADD VALUE IF NOT EXISTS 'PAY_OUT';

-- CreateEnum
CREATE TYPE "DaySessionStatus" AS ENUM ('OPEN', 'CLOSED');
CREATE TYPE "CashMovementType" AS ENUM ('PAY_IN', 'PAY_OUT');

-- CreateTable: day_session
CREATE TABLE "day_session" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "business_date" TEXT NOT NULL,
    "status" "DaySessionStatus" NOT NULL DEFAULT 'OPEN',
    "opened_by" UUID NOT NULL,
    "opened_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "opening_cash_paise" INTEGER NOT NULL,
    "closed_by" UUID,
    "closed_at" TIMESTAMP(3),
    "counted_cash_paise" INTEGER,
    "denominations" JSONB,
    "expected_cash_paise" INTEGER,
    "difference_paise" INTEGER,
    "difference_reason" TEXT,
    "summary" JSONB,
    "reopened_by" UUID,
    "reopened_at" TIMESTAMP(3),
    "reopen_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "day_session_pkey" PRIMARY KEY ("id")
);

-- CreateTable: cash_movement
CREATE TABLE "cash_movement" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "day_session_id" UUID NOT NULL,
    "type" "CashMovementType" NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "approval_id" UUID,
    "created_by" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cash_movement_pkey" PRIMARY KEY ("id")
);

-- CreateIndexes
CREATE UNIQUE INDEX "day_session_outlet_id_business_date_key" ON "day_session"("outlet_id", "business_date");
CREATE UNIQUE INDEX "day_session_tenant_id_id_key" ON "day_session"("tenant_id", "id");
CREATE INDEX "day_session_tenant_id_idx" ON "day_session"("tenant_id");
CREATE INDEX "day_session_tenant_id_outlet_id_business_date_idx" ON "day_session"("tenant_id", "outlet_id", "business_date");

CREATE UNIQUE INDEX "cash_movement_tenant_id_client_id_key" ON "cash_movement"("tenant_id", "client_id");
CREATE UNIQUE INDEX "cash_movement_tenant_id_id_key" ON "cash_movement"("tenant_id", "id");
CREATE INDEX "cash_movement_tenant_id_idx" ON "cash_movement"("tenant_id");
CREATE INDEX "cash_movement_tenant_id_day_session_id_idx" ON "cash_movement"("tenant_id", "day_session_id");
CREATE INDEX "cash_movement_tenant_id_outlet_id_idx" ON "cash_movement"("tenant_id", "outlet_id");

-- AddForeignKeys
ALTER TABLE "day_session" ADD CONSTRAINT "day_session_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "day_session" ADD CONSTRAINT "day_session_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "day_session" ADD CONSTRAINT "day_session_tenant_id_opened_by_fkey" FOREIGN KEY ("tenant_id", "opened_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "day_session" ADD CONSTRAINT "day_session_tenant_id_closed_by_fkey" FOREIGN KEY ("tenant_id", "closed_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "day_session" ADD CONSTRAINT "day_session_tenant_id_reopened_by_fkey" FOREIGN KEY ("tenant_id", "reopened_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "cash_movement" ADD CONSTRAINT "cash_movement_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cash_movement" ADD CONSTRAINT "cash_movement_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cash_movement" ADD CONSTRAINT "cash_movement_tenant_id_day_session_id_fkey" FOREIGN KEY ("tenant_id", "day_session_id") REFERENCES "day_session"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cash_movement" ADD CONSTRAINT "cash_movement_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Grants to app_user
GRANT SELECT, INSERT, UPDATE ON "day_session", "cash_movement" TO app_user;

-- Enable and Force Row Level Security
ALTER TABLE "day_session" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "day_session" FORCE ROW LEVEL SECURITY;
CREATE POLICY day_session_tenant_isolation ON "day_session"
    AS PERMISSIVE FOR ALL TO app_user
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE "cash_movement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "cash_movement" FORCE ROW LEVEL SECURITY;
CREATE POLICY cash_movement_tenant_isolation ON "cash_movement"
    AS PERMISSIVE FOR ALL TO app_user
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
