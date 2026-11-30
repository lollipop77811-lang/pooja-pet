import { proxyGet } from "@/lib/onboarding-proxy";
import type { StaffRoleOption } from "@/lib/types";

export async function GET() {
  return proxyGet<StaffRoleOption[]>(
    "/staff/roles",
    "Unable to load staff roles."
  );
}
