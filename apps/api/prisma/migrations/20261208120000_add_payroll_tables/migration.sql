-- CreateEnum
CREATE TYPE "SalaryPayType" AS ENUM ('MONTHLY', 'DAILY');

-- CreateEnum
CREATE TYPE "SalaryDayDivisor" AS ENUM ('CALENDAR_DAYS', 'FIXED_30', 'FIXED_26');

-- CreateEnum
CREATE TYPE "SalarySheetStatus" AS ENUM ('DRAFT', 'FINALIZED', 'PAID');

-- CreateTable: salary_structure
CREATE TABLE "salary_structure" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "effective_from" TEXT NOT NULL,
    "pay_type" "SalaryPayType" NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "overtime_rate_paise_per_hour" INTEGER,
    "day_divisor" "SalaryDayDivisor" NOT NULL DEFAULT 'CALENDAR_DAYS',
    "notes" TEXT,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "salary_structure_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "salary_structure_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "salary_structure_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "app_user"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "salary_structure_tenant_id_id_key" ON "salary_structure"("tenant_id", "id");
CREATE INDEX "salary_structure_tenant_id_idx" ON "salary_structure"("tenant_id");
CREATE INDEX "salary_structure_tenant_id_user_id_effective_from_idx" ON "salary_structure"("tenant_id", "user_id", "effective_from");

-- CreateTable: salary_advance
CREATE TABLE "salary_advance" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "date" TEXT NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "recover_per_month_paise" INTEGER NOT NULL,
    "note" TEXT,
    "created_by" UUID NOT NULL,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "salary_advance_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "salary_advance_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "salary_advance_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "app_user"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "salary_advance_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "salary_advance_tenant_id_id_key" ON "salary_advance"("tenant_id", "id");
CREATE INDEX "salary_advance_tenant_id_idx" ON "salary_advance"("tenant_id");
CREATE INDEX "salary_advance_tenant_id_user_id_date_idx" ON "salary_advance"("tenant_id", "user_id", "date");

-- CreateTable: salary_sheet
CREATE TABLE "salary_sheet" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID,
    "month" TEXT NOT NULL,
    "status" "SalarySheetStatus" NOT NULL DEFAULT 'DRAFT',
    "finalized_by" UUID,
    "finalized_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "salary_sheet_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "salary_sheet_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "salary_sheet_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "salary_sheet_tenant_id_finalized_by_fkey" FOREIGN KEY ("tenant_id", "finalized_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "salary_sheet_tenant_id_id_key" ON "salary_sheet"("tenant_id", "id");
CREATE INDEX "salary_sheet_tenant_id_idx" ON "salary_sheet"("tenant_id");
CREATE INDEX "salary_sheet_tenant_id_month_idx" ON "salary_sheet"("tenant_id", "month");

-- CreateTable: salary_line
CREATE TABLE "salary_line" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "sheet_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "payable_half_days" INTEGER NOT NULL,
    "gross_paise" INTEGER NOT NULL,
    "overtime_paise" INTEGER NOT NULL DEFAULT 0,
    "bonus_paise" INTEGER NOT NULL DEFAULT 0,
    "advance_recovery_paise" INTEGER NOT NULL DEFAULT 0,
    "other_deduction_paise" INTEGER NOT NULL DEFAULT 0,
    "deduction_note" TEXT,
    "net_paise" INTEGER NOT NULL,
    "paid_at" TIMESTAMP(3),
    "payment_mode" TEXT,
    "payment_ref" TEXT,
    "breakdown" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "salary_line_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "salary_line_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "salary_line_tenant_id_sheet_id_fkey" FOREIGN KEY ("tenant_id", "sheet_id") REFERENCES "salary_sheet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "salary_line_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "app_user"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "salary_line_tenant_id_id_key" ON "salary_line"("tenant_id", "id");
CREATE UNIQUE INDEX "salary_line_tenant_id_sheet_id_user_id_key" ON "salary_line"("tenant_id", "sheet_id", "user_id");
CREATE INDEX "salary_line_tenant_id_idx" ON "salary_line"("tenant_id");
CREATE INDEX "salary_line_tenant_id_sheet_id_idx" ON "salary_line"("tenant_id", "sheet_id");

-- CreateTable: salary_advance_recovery
CREATE TABLE "salary_advance_recovery" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "advance_id" UUID NOT NULL,
    "sheet_id" UUID NOT NULL,
    "line_id" UUID NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "salary_advance_recovery_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "salary_advance_recovery_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "salary_advance_recovery_tenant_id_advance_id_fkey" FOREIGN KEY ("tenant_id", "advance_id") REFERENCES "salary_advance"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "salary_advance_recovery_tenant_id_sheet_id_fkey" FOREIGN KEY ("tenant_id", "sheet_id") REFERENCES "salary_sheet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "salary_advance_recovery_tenant_id_line_id_fkey" FOREIGN KEY ("tenant_id", "line_id") REFERENCES "salary_line"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "salary_advance_recovery_tenant_id_id_key" ON "salary_advance_recovery"("tenant_id", "id");
CREATE UNIQUE INDEX "salary_advance_recovery_tenant_id_advance_id_sheet_id_key" ON "salary_advance_recovery"("tenant_id", "advance_id", "sheet_id");
CREATE INDEX "salary_advance_recovery_tenant_id_idx" ON "salary_advance_recovery"("tenant_id");
CREATE INDEX "salary_advance_recovery_tenant_id_advance_id_idx" ON "salary_advance_recovery"("tenant_id", "advance_id");
CREATE INDEX "salary_advance_recovery_tenant_id_sheet_id_idx" ON "salary_advance_recovery"("tenant_id", "sheet_id");

-- Grants & RLS (enable + force) for all 5 tables
DO $$
DECLARE
  tbl TEXT;
  tbls TEXT[] := ARRAY[
    'salary_structure',
    'salary_advance',
    'salary_sheet',
    'salary_line',
    'salary_advance_recovery'
  ];
BEGIN
  FOREACH tbl IN ARRAY tbls LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO app_user;', tbl);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid);',
      tbl
    );
  END LOOP;
END $$;
