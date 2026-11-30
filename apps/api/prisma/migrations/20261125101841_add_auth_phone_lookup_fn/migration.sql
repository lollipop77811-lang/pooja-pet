-- Security definer function for unauthenticated phone-based login/signup lookup under RLS.
-- Allows app_user to resolve a user's id, tenant_id, and status by exact phone match
-- without granting broad SELECT access across tenants on app_user.
CREATE OR REPLACE FUNCTION public.lookup_login_user_by_phone(p_phone text)
RETURNS TABLE (user_id uuid, tenant_id uuid, status "UserStatus")
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id, tenant_id, status
  FROM public.app_user
  WHERE phone = p_phone
    AND archived_at IS NULL
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.lookup_login_user_by_phone(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_login_user_by_phone(text) TO app_user;
