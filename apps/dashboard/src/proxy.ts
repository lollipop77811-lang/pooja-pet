import { NextResponse, type NextRequest } from "next/server";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  clearAuthCookies,
  isJwtExpired,
  setAuthCookies,
} from "@/lib/auth-cookies";
import { refreshTokensFromApi } from "@/lib/api-client";

const AUTH_ROUTES = new Set(["/login", "/signup"]);

function isProtectedPath(pathname: string): boolean {
  return (
    pathname === "/app" ||
    pathname.startsWith("/app/") ||
    pathname === "/onboarding" ||
    pathname.startsWith("/onboarding/")
  );
}

function buildCookieHeaderWithRefreshedTokens(
  request: NextRequest,
  tokens: { accessToken: string; refreshToken: string }
): string {
  const cookieMap = new Map<string, string>();
  for (const cookie of request.cookies.getAll()) {
    cookieMap.set(cookie.name, cookie.value);
  }
  cookieMap.set(ACCESS_TOKEN_COOKIE, tokens.accessToken);
  cookieMap.set(REFRESH_TOKEN_COOKIE, tokens.refreshToken);

  return Array.from(cookieMap.entries())
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  const accessToken = request.cookies.get(ACCESS_TOKEN_COOKIE)?.value;
  const refreshToken = request.cookies.get(REFRESH_TOKEN_COOKIE)?.value;

  if (isProtectedPath(pathname)) {
    if (!accessToken && !refreshToken) {
      return NextResponse.redirect(new URL("/login", request.url));
    }

    if (!accessToken || isJwtExpired(accessToken)) {
      if (!refreshToken) {
        const response = NextResponse.redirect(new URL("/login", request.url));
        clearAuthCookies(response);
        return response;
      }

      const refreshed = await refreshTokensFromApi(refreshToken);
      if (!refreshed) {
        const response = NextResponse.redirect(new URL("/login", request.url));
        clearAuthCookies(response);
        return response;
      }

      const requestHeaders = new Headers(request.headers);
      requestHeaders.set(
        "cookie",
        buildCookieHeaderWithRefreshedTokens(request, refreshed)
      );

      const response = NextResponse.next({
        request: { headers: requestHeaders },
      });
      setAuthCookies(response, refreshed);
      return response;
    }

    return NextResponse.next();
  }

  if (AUTH_ROUTES.has(pathname)) {
    if (request.nextUrl.searchParams.has("expired")) {
      const response = NextResponse.next();
      clearAuthCookies(response);
      return response;
    }

    if (accessToken && !isJwtExpired(accessToken)) {
      return NextResponse.redirect(new URL("/app", request.url));
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/app/:path*", "/onboarding/:path*", "/login", "/signup"],
};
