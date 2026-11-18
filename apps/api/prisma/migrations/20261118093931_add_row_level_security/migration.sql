-- 1. Create or configure non-owner application role
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user WITH LOGIN PASSWORD 'app_user_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  ELSE
    ALTER ROLE app_user WITH LOGIN PASSWORD 'app_user_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END
$$;

-- 2. Grant table privileges to app_user
GRANT USAGE ON SCHEMA public TO app_user;

-- Tenant-owned tables (SELECT, INSERT, UPDATE)
GRANT SELECT, INSERT, UPDATE ON TABLE "tenant" TO app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE "outlet" TO app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE "app_user" TO app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE "role" TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "role_permission" TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "user_outlet" TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "refresh_token" TO app_user;

-- Audit log: INSERT and SELECT only (no UPDATE or DELETE)
GRANT SELECT, INSERT ON TABLE "audit_log" TO app_user;

-- Global / Reference tables needed by the application
GRANT SELECT ON TABLE "plan" TO app_user;
GRANT SELECT ON TABLE "permission" TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "otp_code" TO app_user;
GRANT SELECT ON TABLE "super_admin" TO app_user;

-- 3. ENABLE and FORCE Row-Level Security on every table that has tenant_id (and tenant matching on id)
ALTER TABLE "tenant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant" FORCE ROW LEVEL SECURITY;

ALTER TABLE "outlet" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "outlet" FORCE ROW LEVEL SECURITY;

ALTER TABLE "app_user" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "app_user" FORCE ROW LEVEL SECURITY;

ALTER TABLE "role" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "role" FORCE ROW LEVEL SECURITY;

ALTER TABLE "user_outlet" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_outlet" FORCE ROW LEVEL SECURITY;

ALTER TABLE "audit_log" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_log" FORCE ROW LEVEL SECURITY;

ALTER TABLE "refresh_token" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "refresh_token" FORCE ROW LEVEL SECURITY;

-- 4. Create RLS policies with USING and WITH CHECK

-- tenant policy (matches on id)
CREATE POLICY tenant_isolation_policy ON "tenant"
  AS PERMISSIVE
  FOR ALL
  TO app_user
  USING (id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- outlet policy
CREATE POLICY outlet_isolation_policy ON "outlet"
  AS PERMISSIVE
  FOR ALL
  TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- app_user policy
CREATE POLICY app_user_isolation_policy ON "app_user"
  AS PERMISSIVE
  FOR ALL
  TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- role policies: allow tenant_id matching OR tenant_id IS NULL for system roles on SELECT
CREATE POLICY role_select_policy ON "role"
  AS PERMISSIVE
  FOR SELECT
  TO app_user
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    OR tenant_id IS NULL
  );

CREATE POLICY role_insert_policy ON "role"
  AS PERMISSIVE
  FOR INSERT
  TO app_user
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY role_update_policy ON "role"
  AS PERMISSIVE
  FOR UPDATE
  TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY role_delete_policy ON "role"
  AS PERMISSIVE
  FOR DELETE
  TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- user_outlet policy
CREATE POLICY user_outlet_isolation_policy ON "user_outlet"
  AS PERMISSIVE
  FOR ALL
  TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- audit_log policy (INSERT and SELECT only granted)
CREATE POLICY audit_log_isolation_policy ON "audit_log"
  AS PERMISSIVE
  FOR ALL
  TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- refresh_token policy
CREATE POLICY refresh_token_isolation_policy ON "refresh_token"
  AS PERMISSIVE
  FOR ALL
  TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
