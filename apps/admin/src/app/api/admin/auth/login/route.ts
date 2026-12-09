import { NextResponse } from "next/server";
import {
  extractApiErrorMessage,
  getApiBaseUrl,
  parseJsonSafely,
  setAdminCookie,
} from "@/lib/admin-auth";
import type { AdminLoginResponse } from "@/lib/types";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { message: "Invalid request payload." },
      { status: 400 }
    );
  }

  try {
    const backendRes = await fetch(`${getApiBaseUrl()}/admin/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(request.headers.get("x-forwarded-for")
          ? { "x-forwarded-for": request.headers.get("x-forwarded-for")! }
          : {}),
      },
      body: JSON.stringify(body),
      cache: "no-store",
    });

    const payload = await parseJsonSafely(backendRes);
    if (!backendRes.ok) {
      return NextResponse.json(
        {
          message: extractApiErrorMessage(
            payload,
            "Invalid email or password."
          ),
        },
        { status: backendRes.status }
      );
    }

    const typed = payload as Partial<AdminLoginResponse>;
    if (typed.requiresTotp && typed.challengeToken && typed.admin) {
      return NextResponse.json(
        {
          requiresTotp: true,
          challengeToken: typed.challengeToken,
          admin: typed.admin,
        },
        { status: 200 }
      );
    }

    if (!typed.accessToken || !typed.admin) {
      return NextResponse.json(
        { message: "Unexpected login response from server." },
        { status: 502 }
      );
    }

    const response = NextResponse.json(
      { admin: typed.admin },
      { status: 200 }
    );
    setAdminCookie(response, typed.accessToken);
    return response;
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the authentication server." },
      { status: 502 }
    );
  }
}
