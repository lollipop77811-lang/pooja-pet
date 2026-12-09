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
    const backendRes = await fetch(`${getApiBaseUrl()}/admin/auth/totp/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const payload = await parseJsonSafely(backendRes);
    if (!backendRes.ok) {
      return NextResponse.json(
        { message: extractApiErrorMessage(payload, "Invalid TOTP code.") },
        { status: backendRes.status }
      );
    }

    const typed = payload as Partial<AdminLoginResponse>;
    if (!typed.accessToken || !typed.admin) {
      return NextResponse.json(
        { message: "Unexpected TOTP verification response." },
        { status: 502 }
      );
    }

    const response = NextResponse.json({ admin: typed.admin }, { status: 200 });
    setAdminCookie(response, typed.accessToken);
    return response;
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the admin authentication server." },
      { status: 502 }
    );
  }
}
