-- CreateEnum
CREATE TYPE "SyncReviewStatus" AS ENUM ('PENDING', 'APPROVED', 'RESOLVED', 'DISMISSED');

-- AlterTable pos_order & invoice
ALTER TABLE "pos_order"
ADD COLUMN "device_id" UUID,
ADD COLUMN "received_at" TIMESTAMP(3);

ALTER TABLE "invoice"
ADD COLUMN "device_id" UUID,
ADD COLUMN "received_at" TIMESTAMP(3),
ADD COLUMN "is_flagged" BOOLEAN NOT NULL DEFAULT false;

-- Normalize outlet.settings.invoicePrefix to <= 2 chars so <prefix><2-char device>/<FY>/<seq> fits in 16 chars
UPDATE "outlet"
SET "settings" = jsonb_set(
  "settings",
  '{invoicePrefix}',
  to_jsonb(UPPER(LEFT(TRIM("settings"->>'invoicePrefix'), 2)))
)
WHERE "settings" ? 'invoicePrefix'
  AND jsonb_typeof("settings"->'invoicePrefix') = 'string'
  AND LENGTH(TRIM("settings"->>'invoicePrefix')) > 2;

-- CreateTable pos_device
CREATE TABLE "pos_device" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "device_code" VARCHAR(2) NOT NULL,
    "invoice_series" VARCHAR(8) NOT NULL,
    "credential_hash" TEXT NOT NULL,
    "last_synced_at" TIMESTAMP(3),
    "last_invoice_no_by_fy" JSONB NOT NULL DEFAULT '{}',
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_device_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pos_device_outlet_id_device_code_key" ON "pos_device"("outlet_id", "device_code");
CREATE UNIQUE INDEX "pos_device_tenant_id_id_key" ON "pos_device"("tenant_id", "id");
CREATE INDEX "pos_device_tenant_id_idx" ON "pos_device"("tenant_id");
CREATE INDEX "pos_device_tenant_id_outlet_id_idx" ON "pos_device"("tenant_id", "outlet_id");

ALTER TABLE "pos_device" ADD CONSTRAINT "pos_device_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pos_device" ADD CONSTRAINT "pos_device_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable menu_snapshot
CREATE TABLE "menu_snapshot" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "menu_version" INTEGER NOT NULL,
    "channel_code" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "menu_snapshot_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "menu_snapshot_outlet_id_menu_version_channel_code_key" ON "menu_snapshot"("outlet_id", "menu_version", "channel_code");
CREATE UNIQUE INDEX "menu_snapshot_tenant_id_id_key" ON "menu_snapshot"("tenant_id", "id");
CREATE INDEX "menu_snapshot_tenant_id_idx" ON "menu_snapshot"("tenant_id");
CREATE INDEX "menu_snapshot_tenant_id_outlet_id_menu_version_idx" ON "menu_snapshot"("tenant_id", "outlet_id", "menu_version");

ALTER TABLE "menu_snapshot" ADD CONSTRAINT "menu_snapshot_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "menu_snapshot" ADD CONSTRAINT "menu_snapshot_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable sync_review
CREATE TABLE "sync_review" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "device_id" UUID,
    "order_id" UUID,
    "invoice_id" UUID,
    "client_id" UUID,
    "reason" TEXT NOT NULL,
    "status" "SyncReviewStatus" NOT NULL DEFAULT 'PENDING',
    "details" JSONB NOT NULL DEFAULT '{}',
    "resolved_by" UUID,
    "resolved_at" TIMESTAMP(3),
    "resolution_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sync_review_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "sync_review_tenant_id_id_key" ON "sync_review"("tenant_id", "id");
CREATE INDEX "sync_review_tenant_id_idx" ON "sync_review"("tenant_id");
CREATE INDEX "sync_review_tenant_id_outlet_id_status_idx" ON "sync_review"("tenant_id", "outlet_id", "status");

ALTER TABLE "sync_review" ADD CONSTRAINT "sync_review_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sync_review" ADD CONSTRAINT "sync_review_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Enable & force RLS + grant app_user
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['pos_device', 'menu_snapshot', 'sync_review']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_%s ON %I USING ("tenant_id" = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid);',
      tbl, tbl
    );
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO app_user;', tbl);
    END IF;
  END LOOP;
END
$$;
