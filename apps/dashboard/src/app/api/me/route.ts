import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { resolveSession } from "@/lib/api-client";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  clearAuthCookies,
  setAuthCookies,
} from "@/lib/auth-cookies";

export async function GET(): Promise<NextResponse> {
  const cookieStore = await cookies();
  const accessToken = cookieStore.get(ACCESS_TOKEN_COOKIE)?.value;
  const refreshToken = cookieStore.get(REFRESH_TOKEN_COOKIE)?.value;

  const result = await resolveSession({ accessToken, refreshToken });

  if (result.status === "unauthenticated") {
    const response = NextResponse.json(
      { message: "Please sign in to continue." },
      { status: 401 }
    );
    if (result.clearCookies) {
      clearAuthCookies(response);
    }
    return response;
  }

  if (result.status === "error") {
    return NextResponse.json(
      { message: result.message },
      { status: 503 }
    );
  }

  const response = NextResponse.json(result.me, { status: 200 });
  if (result.refreshedTokens) {
    setAuthCookies(response, result.refreshedTokens);
  }
  return response;
}
