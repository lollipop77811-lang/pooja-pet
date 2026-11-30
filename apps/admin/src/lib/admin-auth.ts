import type { NextResponse } from "next/server";

export const ADMIN_TOKEN_COOKIE = "pooja_super_admin_token";
export const ADMIN_TOKEN_MAX_AGE_SECONDS = 8 * 60 * 60;

export function getApiBaseUrl(): string {
  const configured =
    process.env.API_URL ??
    process.env.NEXT_PUBLIC_API_URL ??
    "http://localhost:3000";
  return configured.replace(/\/+$/, "");
}

export function shouldUseSecureCookie(): boolean {
  if (process.env.COOKIE_SECURE === "false") {
    return false;
  }
  if (process.env.COOKIE_SECURE === "true") {
    return true;
  }
  return process.env.NODE_ENV === "production";
}

export function buildAdminCookieOptions(
  maxAge: number,
  secure = shouldUseSecureCookie()
) {
  return {
    httpOnly: true as const,
    secure,
    sameSite: "lax" as const,
    path: "/" as const,
    maxAge,
  };
}

export function setAdminCookie(response: NextResponse, token: string): void {
  response.cookies.set(
    ADMIN_TOKEN_COOKIE,
    token,
    buildAdminCookieOptions(ADMIN_TOKEN_MAX_AGE_SECONDS)
  );
}

export function clearAdminCookie(response: NextResponse): void {
  response.cookies.set(ADMIN_TOKEN_COOKIE, "", buildAdminCookieOptions(0));
}

export function isJwtExpired(token: string, skewSeconds = 30): boolean {
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || !parts[1]) {
      return true;
    }
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const json =
      typeof Buffer !== "undefined"
        ? Buffer.from(padded, "base64").toString("utf8")
        : atob(padded);
    const payload = JSON.parse(json) as { exp?: unknown };
    if (typeof payload.exp !== "number") {
      return true;
    }
    return payload.exp * 1000 <= Date.now() + skewSeconds * 1000;
  } catch {
    return true;
  }
}

export async function parseJsonSafely(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { message: text };
  }
}

export function extractApiErrorMessage(
  payload: unknown,
  fallback: string
): string {
  if (typeof payload === "string" && payload.trim().length > 0) {
    return payload;
  }
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    if (Array.isArray(record.message)) {
      const joined = record.message
        .filter((item): item is string => typeof item === "string")
        .join(", ");
      if (joined.length > 0) {
        return joined;
      }
    }
    if (typeof record.message === "string" && record.message.trim().length > 0) {
      return record.message;
    }
  }
  return fallback;
}

export type AdminApiFetchResult<T> =
  | { status: "ok"; data: T }
  | { status: "unauthorized" }
  | { status: "error"; statusCode: number; message: string };

export async function fetchAdminApi<T>(
  path: string,
  token: string | undefined,
  fallbackError = "Unable to load admin data."
): Promise<AdminApiFetchResult<T>> {
  if (!token || isJwtExpired(token)) {
    return { status: "unauthorized" };
  }

  try {
    const response = await fetch(`${getApiBaseUrl()}${path}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      cache: "no-store",
    });

    const payload = await parseJsonSafely(response);
    if (response.status === 401 || response.status === 403) {
      return { status: "unauthorized" };
    }
    if (!response.ok) {
      return {
        status: "error",
        statusCode: response.status,
        message: extractApiErrorMessage(payload, fallbackError),
      };
    }

    return { status: "ok", data: payload as T };
  } catch {
    return {
      status: "error",
      statusCode: 503,
      message: "Unable to connect to the API server.",
    };
  }
}
