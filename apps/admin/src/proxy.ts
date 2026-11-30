import { NextResponse, type NextRequest } from "next/server";
import {
  ADMIN_TOKEN_COOKIE,
  clearAdminCookie,
  isJwtExpired,
} from "@/lib/admin-auth";

const PROTECTED_PREFIXES = ["/tenants", "/plans"];

function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export function proxy(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  const token = request.cookies.get(ADMIN_TOKEN_COOKIE)?.value;
  const hasValidToken = Boolean(token && !isJwtExpired(token));

  if (isProtectedPath(pathname)) {
    if (!hasValidToken) {
      const response = NextResponse.redirect(new URL("/login", request.url));
      clearAdminCookie(response);
      return response;
    }
    return NextResponse.next();
  }

  if (pathname === "/login") {
    if (request.nextUrl.searchParams.has("expired")) {
      const response = NextResponse.next();
      clearAdminCookie(response);
      return response;
    }
    if (hasValidToken) {
      return NextResponse.redirect(new URL("/tenants", request.url));
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/tenants/:path*", "/plans/:path*", "/login"],
};
