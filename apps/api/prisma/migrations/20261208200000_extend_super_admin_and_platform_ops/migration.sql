-- CreateEnum
CREATE TYPE "SuperAdminRole" AS ENUM ('SUPPORT', 'ADMIN');

-- AlterTable: super_admin
ALTER TABLE "super_admin"
    ADD COLUMN "role" "SuperAdminRole" NOT NULL DEFAULT 'ADMIN',
    ADD COLUMN "totp_secret" TEXT,
    ADD COLUMN "totp_enabled" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "backup_codes_hash" JSONB NOT NULL DEFAULT '[]';

-- CreateTable: admin_audit_log
CREATE TABLE "admin_audit_log" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admin_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" TEXT,
    "target_tenant_id" UUID,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "ip_address" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_audit_log_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "admin_audit_log_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "super_admin"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "admin_audit_log_admin_id_idx" ON "admin_audit_log"("admin_id");
CREATE INDEX "admin_audit_log_target_tenant_id_idx" ON "admin_audit_log"("target_tenant_id");
CREATE INDEX "admin_audit_log_action_idx" ON "admin_audit_log"("action");

-- CreateTable: feature_flag
CREATE TABLE "feature_flag" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "module" TEXT NOT NULL,
    "target_tenant_id" UUID,
    "business_type" "BusinessType",
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "feature_flag_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "feature_flag_module_idx" ON "feature_flag"("module");
CREATE INDEX "feature_flag_target_tenant_id_idx" ON "feature_flag"("target_tenant_id");
CREATE INDEX "feature_flag_business_type_idx" ON "feature_flag"("business_type");

-- CreateTable: support_ticket
CREATE TABLE "support_ticket" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "subject" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_ticket_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "support_ticket_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "support_ticket_tenant_id_id_key" ON "support_ticket"("tenant_id", "id");
CREATE INDEX "support_ticket_tenant_id_idx" ON "support_ticket"("tenant_id");

-- Grants & RLS on support_ticket
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "support_ticket" TO app_user;
ALTER TABLE "support_ticket" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "support_ticket" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "support_ticket"
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- Grant read access to admin_reader on new platform tables
GRANT SELECT ON TABLE "admin_audit_log", "feature_flag", "support_ticket", "platform_invoice", "razorpay_event" TO admin_reader;
