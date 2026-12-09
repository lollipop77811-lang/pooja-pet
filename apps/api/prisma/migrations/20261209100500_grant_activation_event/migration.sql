-- Grant app_user access to activation_event (RLS enforced)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "activation_event" TO app_user;
  END IF;
END
$$;
