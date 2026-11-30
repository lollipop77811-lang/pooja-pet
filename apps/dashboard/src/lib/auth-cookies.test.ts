import { NextResponse } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ACCESS_TOKEN_COOKIE,
  ACCESS_TOKEN_MAX_AGE_SECONDS,
  REFRESH_TOKEN_COOKIE,
  REFRESH_TOKEN_MAX_AGE_SECONDS,
  buildCookieOptions,
  clearAuthCookies,
  isJwtExpired,
  setAuthCookies,
  shouldUseSecureCookie,
} from "./auth-cookies";

function createJwtWithExp(expSeconds: number): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ sub: "user-1", exp: expSeconds })).toString("base64url");
  return `${header}.${payload}.sig`;
}

describe("auth-cookies", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("enforces httpOnly, sameSite=lax, and secure in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(shouldUseSecureCookie()).toBe(true);

    const options = buildCookieOptions(ACCESS_TOKEN_MAX_AGE_SECONDS);
    expect(options).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: ACCESS_TOKEN_MAX_AGE_SECONDS,
    });
  });

  it("sets and clears both auth cookies with expected lifetimes", () => {
    vi.stubEnv("NODE_ENV", "production");
    const response = NextResponse.json({ ok: true });

    setAuthCookies(response, {
      accessToken: "access-123",
      refreshToken: "refresh-456",
    });

    const accessCookie = response.cookies.get(ACCESS_TOKEN_COOKIE);
    const refreshCookie = response.cookies.get(REFRESH_TOKEN_COOKIE);

    expect(accessCookie?.value).toBe("access-123");
    expect(accessCookie?.httpOnly).toBe(true);
    expect(accessCookie?.secure).toBe(true);
    expect(accessCookie?.sameSite).toBe("lax");
    expect(accessCookie?.maxAge).toBe(ACCESS_TOKEN_MAX_AGE_SECONDS);

    expect(refreshCookie?.value).toBe("refresh-456");
    expect(refreshCookie?.httpOnly).toBe(true);
    expect(refreshCookie?.secure).toBe(true);
    expect(refreshCookie?.sameSite).toBe("lax");
    expect(refreshCookie?.maxAge).toBe(REFRESH_TOKEN_MAX_AGE_SECONDS);

    clearAuthCookies(response);
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe("");
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)?.maxAge).toBe(0);
    expect(response.cookies.get(REFRESH_TOKEN_COOKIE)?.value).toBe("");
    expect(response.cookies.get(REFRESH_TOKEN_COOKIE)?.maxAge).toBe(0);
  });

  it("detects expired and malformed JWTs accurately", () => {
    const nowSeconds = Math.floor(Date.now() / 1000);
    expect(isJwtExpired(createJwtWithExp(nowSeconds + 300))).toBe(false);
    expect(isJwtExpired(createJwtWithExp(nowSeconds + 10), 30)).toBe(true);
    expect(isJwtExpired(createJwtWithExp(nowSeconds - 60))).toBe(true);
    expect(isJwtExpired("not-a-jwt")).toBe(true);
  });
});
