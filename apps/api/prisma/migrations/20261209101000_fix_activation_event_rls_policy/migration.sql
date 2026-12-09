-- Fix RLS policy on activation_event to match app.tenant_id
DROP POLICY IF EXISTS tenant_isolation_activation_event ON "activation_event";

CREATE POLICY tenant_isolation_activation_event ON "activation_event"
  USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
