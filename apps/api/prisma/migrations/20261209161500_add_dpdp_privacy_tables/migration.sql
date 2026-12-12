-- Expand-only DPDP privacy columns & tables (Rule 65 backwards-compatible)

ALTER TABLE "tenant"
  ADD COLUMN IF NOT EXISTS "tax_retention_years" INTEGER NOT NULL DEFAULT 8,
  ADD COLUMN IF NOT EXISTS "closure_requested_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "closure_confirmed_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "closure_scheduled_purge_at" TIMESTAMP(3);

CREATE TYPE "DataExportStatus" AS ENUM ('PENDING', 'PROCESSING', 'READY', 'FAILED');
CREATE TYPE "AccountClosureStatus" AS ENUM ('REQUESTED', 'CONFIRMED', 'CANCELLED', 'PURGED');

CREATE TABLE "data_export_job" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "requested_by" UUID NOT NULL,
  "status" "DataExportStatus" NOT NULL DEFAULT 'PENDING',
  "storage_key" TEXT,
  "download_token_hash" TEXT,
  "expires_at" TIMESTAMP(3),
  "error" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "data_export_job_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "data_export_job_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "data_export_job_tenant_id_idx" ON "data_export_job"("tenant_id");
CREATE INDEX "data_export_job_tenant_id_created_at_idx" ON "data_export_job"("tenant_id", "created_at");

CREATE TABLE "account_closure_request" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "requested_by" UUID NOT NULL,
  "reason" TEXT,
  "status" "AccountClosureStatus" NOT NULL DEFAULT 'REQUESTED',
  "grace_ends_at" TIMESTAMP(3) NOT NULL,
  "tax_retention_until" TIMESTAMP(3) NOT NULL,
  "confirmed_by_admin_id" UUID,
  "confirmed_at" TIMESTAMP(3),
  "purged_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "account_closure_request_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "account_closure_request_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "account_closure_request_tenant_id_idx" ON "account_closure_request"("tenant_id");
CREATE INDEX "account_closure_request_status_grace_ends_at_idx" ON "account_closure_request"("status", "grace_ends_at");

-- Row-Level Security (enabled & forced per Rule 1)
ALTER TABLE "data_export_job" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "data_export_job" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_data_export_job ON "data_export_job"
  USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE "account_closure_request" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "account_closure_request" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_account_closure_request ON "account_closure_request"
  USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "data_export_job" TO app_user;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "account_closure_request" TO app_user;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'admin_reader') THEN
    GRANT SELECT ON TABLE "data_export_job" TO admin_reader;
    GRANT SELECT ON TABLE "account_closure_request" TO admin_reader;
  END IF;
END
$$;
