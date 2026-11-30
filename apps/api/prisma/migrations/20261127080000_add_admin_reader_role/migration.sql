-- 1. Create or configure read-only cross-tenant admin role (admin_reader)
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'admin_reader') THEN
    CREATE ROLE admin_reader WITH LOGIN PASSWORD 'admin_reader_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT BYPASSRLS;
  ELSE
    ALTER ROLE admin_reader WITH LOGIN PASSWORD 'admin_reader_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT BYPASSRLS;
  END IF;
END
$$;

-- 2. Grant SELECT ONLY on tenant, outlet, app_user, plan
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM admin_reader;
GRANT USAGE ON SCHEMA public TO admin_reader;
GRANT SELECT ON TABLE "tenant", "outlet", "app_user", "plan" TO admin_reader;
