import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  ADMIN_TOKEN_COOKIE,
  clearAdminCookie,
  extractApiErrorMessage,
  getApiBaseUrl,
  parseJsonSafely,
} from "@/lib/admin-auth";

async function handleAdminProxy(
  request: Request,
  context: { params: Promise<{ path: string[] }> }
): Promise<NextResponse> {
  const { path } = await context.params;
  const { search } = new URL(request.url);
  const backendPath = `/admin/${path.join("/")}${search}`;

  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_TOKEN_COOKIE)?.value;
  if (!token) {
    return NextResponse.json({ message: "Please sign in." }, { status: 401 });
  }

  let rawBody: string | undefined;
  if (request.method !== "GET" && request.method !== "HEAD") {
    rawBody = await request.text();
  }

  try {
    const res = await fetch(`${getApiBaseUrl()}${backendPath}`, {
      method: request.method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(rawBody ? { "Content-Type": "application/json" } : {}),
      },
      body: rawBody,
      cache: "no-store",
    });

    if (res.status === 401) {
      const out = NextResponse.json(
        { message: "Please sign in again." },
        { status: 401 }
      );
      clearAdminCookie(out);
      return out;
    }

    const payload = await parseJsonSafely(res);
    if (!res.ok) {
      return NextResponse.json(
        { message: extractApiErrorMessage(payload, "Admin request failed.") },
        { status: res.status }
      );
    }

    return NextResponse.json(payload ?? {}, { status: res.status });
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the admin API server." },
      { status: 502 }
    );
  }
}

export const GET = handleAdminProxy;
export const POST = handleAdminProxy;
export const PATCH = handleAdminProxy;
export const DELETE = handleAdminProxy;
