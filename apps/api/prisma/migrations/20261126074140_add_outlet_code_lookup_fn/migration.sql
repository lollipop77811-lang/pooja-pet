-- Security definer function for unauthenticated outlet lookup by 6-char code under RLS.
-- Allows app_user to resolve an active outlet's id and tenant_id by exact code match
-- without granting broad cross-tenant SELECT access on outlet.
CREATE OR REPLACE FUNCTION public.lookup_outlet_by_code(p_code text)
RETURNS TABLE (outlet_id uuid, tenant_id uuid)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id, tenant_id
  FROM public.outlet
  WHERE code = p_code
    AND archived_at IS NULL
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.lookup_outlet_by_code(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_outlet_by_code(text) TO app_user;
