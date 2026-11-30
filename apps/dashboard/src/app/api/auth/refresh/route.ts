import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { refreshTokensFromApi } from "@/lib/api-client";
import {
  REFRESH_TOKEN_COOKIE,
  clearAuthCookies,
  setAuthCookies,
} from "@/lib/auth-cookies";

export async function POST(): Promise<NextResponse> {
  const cookieStore = await cookies();
  const refreshToken = cookieStore.get(REFRESH_TOKEN_COOKIE)?.value;

  if (!refreshToken) {
    const response = NextResponse.json(
      { message: "Your session has expired. Please sign in again." },
      { status: 401 }
    );
    clearAuthCookies(response);
    return response;
  }

  const refreshed = await refreshTokensFromApi(refreshToken);
  if (!refreshed) {
    const response = NextResponse.json(
      { message: "Your session has expired. Please sign in again." },
      { status: 401 }
    );
    clearAuthCookies(response);
    return response;
  }

  const response = NextResponse.json(
    { authenticated: true, user: refreshed.user },
    { status: 200 }
  );
  setAuthCookies(response, refreshed);
  return response;
}
