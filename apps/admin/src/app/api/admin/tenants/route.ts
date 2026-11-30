import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  ADMIN_TOKEN_COOKIE,
  clearAdminCookie,
  fetchAdminApi,
} from "@/lib/admin-auth";
import type { PaginatedAdminTenantsResponse } from "@/lib/types";

export async function GET(request: Request) {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_TOKEN_COOKIE)?.value;
  const url = new URL(request.url);
  const query = url.searchParams.toString();
  const backendPath = query ? `/admin/tenants?${query}` : "/admin/tenants";

  const result = await fetchAdminApi<PaginatedAdminTenantsResponse>(
    backendPath,
    token,
    "Unable to load tenants."
  );

  if (result.status === "unauthorized") {
    const response = NextResponse.json(
      { message: "Please sign in again." },
      { status: 401 }
    );
    clearAdminCookie(response);
    return response;
  }

  if (result.status === "error") {
    return NextResponse.json(
      { message: result.message },
      { status: result.statusCode }
    );
  }

  return NextResponse.json(result.data, { status: 200 });
}
