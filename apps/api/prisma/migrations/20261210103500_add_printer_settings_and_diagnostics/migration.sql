-- Expand-only printer profile settings and diagnostics fields (Rule 65)
ALTER TABLE "printer"
  ADD COLUMN IF NOT EXISTS "model" TEXT,
  ADD COLUMN IF NOT EXISTS "settings" JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS "diagnostics" JSONB NOT NULL DEFAULT '{}'::jsonb;
