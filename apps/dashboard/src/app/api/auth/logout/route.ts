import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getApiBaseUrl } from "@/lib/api-client";
import { REFRESH_TOKEN_COOKIE, clearAuthCookies } from "@/lib/auth-cookies";

export async function POST(): Promise<NextResponse> {
  const cookieStore = await cookies();
  const refreshToken = cookieStore.get(REFRESH_TOKEN_COOKIE)?.value;

  if (refreshToken) {
    try {
      await fetch(`${getApiBaseUrl()}/auth/logout`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ refreshToken }),
        cache: "no-store",
      });
    } catch {
      // Still clear cookies locally if the backend is unreachable.
    }
  }

  const response = NextResponse.json(
    { message: "Signed out." },
    { status: 200 }
  );
  clearAuthCookies(response);
  return response;
}
