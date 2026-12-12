-- Expand-only Pilot cohort flag and in-app feedback table (Rule 65)

ALTER TABLE "tenant"
  ADD COLUMN IF NOT EXISTS "is_pilot" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "pilot_started_at" TIMESTAMP(3);

CREATE TABLE "pilot_feedback" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "outlet_id" UUID,
  "user_id" UUID NOT NULL,
  "app" TEXT NOT NULL,
  "page" TEXT NOT NULL,
  "comment" TEXT NOT NULL,
  "screenshot" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pilot_feedback_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pilot_feedback_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "pilot_feedback_tenant_id_idx" ON "pilot_feedback"("tenant_id");
CREATE INDEX "pilot_feedback_created_at_idx" ON "pilot_feedback"("created_at");

ALTER TABLE "pilot_feedback" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pilot_feedback" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_pilot_feedback ON "pilot_feedback"
  USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "pilot_feedback" TO app_user;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'admin_reader') THEN
    GRANT SELECT ON TABLE "pilot_feedback" TO admin_reader;
  END IF;
END
$$;
