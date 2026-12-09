import { NextResponse } from "next/server";
import { getApiBaseUrl } from "@/lib/api-client";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
} from "@/lib/auth-cookies";

export async function POST(request: Request) {
  let body: { accessToken?: string };
  try {
    body = (await request.json()) as { accessToken?: string };
  } catch {
    return NextResponse.json({ message: "Invalid payload." }, { status: 400 });
  }

  const token = body.accessToken?.trim();
  if (!token) {
    return NextResponse.json({ message: "Missing token." }, { status: 400 });
  }

  const verifyRes = await fetch(`${getApiBaseUrl()}/me`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!verifyRes.ok) {
    return NextResponse.json(
      { message: "Invalid or expired support session token." },
      { status: 401 },
    );
  }

  const response = NextResponse.json({ ok: true }, { status: 200 });
  response.cookies.set(ACCESS_TOKEN_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 30 * 60,
  });
  response.cookies.delete(REFRESH_TOKEN_COOKIE);
  return response;
}
