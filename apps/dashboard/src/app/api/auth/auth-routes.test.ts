import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
} from "@/lib/auth-cookies";

const cookieMap = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => {
      const value = cookieMap.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
  })),
}));

import { POST as signupPost } from "./signup/route";
import { POST as signupVerifyPost } from "./signup/verify/route";
import { POST as loginRequestPost } from "./login/request/route";
import { POST as loginVerifyPost } from "./login/verify/route";
import { POST as refreshPost } from "./refresh/route";
import { POST as logoutPost } from "./logout/route";
import { GET as meGet } from "../me/route";

describe("auth server route handlers", () => {
  beforeEach(() => {
    cookieMap.clear();
    vi.stubEnv("API_URL", "http://api.test:3000");
    vi.stubEnv("NODE_ENV", "production");
  });

  it("forwards signup OTP requests and propagates backend error messages", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "OTP sent" }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "Too many requests" }), {
          status: 429,
        })
      );

    const okResponse = await signupPost(
      new Request("http://localhost:3001/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessName: "Spice Kitchen",
          ownerName: "Aarav",
          phone: "+919876543210",
        }),
      })
    );

    expect(okResponse.status).toBe(200);
    expect(await okResponse.json()).toEqual({ message: "OTP sent" });
    expect(fetchMock).toHaveBeenCalledWith(
      "http://api.test:3000/auth/signup",
      expect.objectContaining({ method: "POST" })
    );

    const errResponse = await signupPost(
      new Request("http://localhost:3001/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessName: "Spice Kitchen",
          ownerName: "Aarav",
          phone: "+919876543210",
        }),
      })
    );

    expect(errResponse.status).toBe(429);
    expect(await errResponse.json()).toEqual({ message: "Too many requests" });
  });

  it("stores tokens only in httpOnly cookies on signup/verify and login/verify", async () => {
    const mockUser = {
      id: "user-1",
      name: "Aarav",
      phone: "+919876543210",
      email: null,
      tenantId: "tenant-1",
      role: "Owner",
    };

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            accessToken: "jwt-access-1",
            refreshToken: "refresh-raw-1",
            user: mockUser,
          }),
          { status: 201 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            accessToken: "jwt-access-2",
            refreshToken: "refresh-raw-2",
            user: mockUser,
          }),
          { status: 200 }
        )
      );

    const signupVerifyRes = await signupVerifyPost(
      new Request("http://localhost:3001/api/auth/signup/verify", {
        method: "POST",
        body: JSON.stringify({ phone: "+919876543210", otp: "123456" }),
      })
    );

    expect(signupVerifyRes.status).toBe(201);
    const signupBody = await signupVerifyRes.json();
    expect(signupBody).toEqual({ user: mockUser });
    expect(signupBody.accessToken).toBeUndefined();
    expect(signupBody.refreshToken).toBeUndefined();
    expect(signupVerifyRes.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe(
      "jwt-access-1"
    );
    expect(signupVerifyRes.cookies.get(ACCESS_TOKEN_COOKIE)?.httpOnly).toBe(
      true
    );
    expect(signupVerifyRes.cookies.get(ACCESS_TOKEN_COOKIE)?.secure).toBe(true);
    expect(signupVerifyRes.cookies.get(REFRESH_TOKEN_COOKIE)?.value).toBe(
      "refresh-raw-1"
    );

    const loginVerifyRes = await loginVerifyPost(
      new Request("http://localhost:3001/api/auth/login/verify", {
        method: "POST",
        body: JSON.stringify({ phone: "+919876543210", otp: "123456" }),
      })
    );

    expect(loginVerifyRes.status).toBe(200);
    expect(await loginVerifyRes.json()).toEqual({ user: mockUser });
    expect(loginVerifyRes.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe(
      "jwt-access-2"
    );
    expect(loginVerifyRes.cookies.get(REFRESH_TOKEN_COOKIE)?.value).toBe(
      "refresh-raw-2"
    );
  });

  it("forwards login OTP request cleanly", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ message: "If registered, code sent" }), {
        status: 200,
      })
    );

    const response = await loginRequestPost(
      new Request("http://localhost:3001/api/auth/login/request", {
        method: "POST",
        body: JSON.stringify({ phone: "+919876543210" }),
      })
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      message: "If registered, code sent",
    });
  });

  it("rotates cookies on refresh and clears cookies on refresh failure", async () => {
    cookieMap.set(REFRESH_TOKEN_COOKIE, "old-refresh");

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            accessToken: "new-access",
            refreshToken: "new-refresh",
            user: {
              id: "user-1",
              name: "Aarav",
              phone: "+919876543210",
              email: null,
              tenantId: "tenant-1",
              role: "Owner",
            },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "Invalid refresh token" }), {
          status: 401,
        })
      );

    const refreshed = await refreshPost();
    expect(refreshed.status).toBe(200);
    expect(refreshed.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe(
      "new-access"
    );
    expect(refreshed.cookies.get(REFRESH_TOKEN_COOKIE)?.value).toBe(
      "new-refresh"
    );

    const failed = await refreshPost();
    expect(failed.status).toBe(401);
    expect(failed.cookies.get(ACCESS_TOKEN_COOKIE)?.maxAge).toBe(0);
    expect(failed.cookies.get(REFRESH_TOKEN_COOKIE)?.maxAge).toBe(0);
  });

  it("silently refreshes /api/me on 401 and clears cookies if refresh also fails", async () => {
    cookieMap.set(ACCESS_TOKEN_COOKIE, "expired-access");
    cookieMap.set(REFRESH_TOKEN_COOKIE, "valid-refresh");

    const mePayload = {
      user: {
        id: "user-1",
        tenantId: "tenant-1",
        name: "Aarav",
        phone: "+919876543210",
        email: null,
        username: null,
        status: "ACTIVE",
        lastLoginAt: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      role: { id: "role-1", name: "Owner", isSystem: true, tenantId: "tenant-1" },
      permissions: ["outlet.manage", "staff.manage", "settings.manage"],
      outlets: [],
    };

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            accessToken: "fresh-access",
            refreshToken: "fresh-refresh",
            user: {
              id: "user-1",
              name: "Aarav",
              phone: "+919876543210",
              email: null,
              tenantId: "tenant-1",
              role: "Owner",
            },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(mePayload), { status: 200 })
      );

    const meRes = await meGet();
    expect(meRes.status).toBe(200);
    expect(await meRes.json()).toEqual(mePayload);
    expect(meRes.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe("fresh-access");
    expect(meRes.cookies.get(REFRESH_TOKEN_COOKIE)?.value).toBe(
      "fresh-refresh"
    );

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));

    const failedMe = await meGet();
    expect(failedMe.status).toBe(401);
    expect(failedMe.cookies.get(ACCESS_TOKEN_COOKIE)?.maxAge).toBe(0);
    expect(failedMe.cookies.get(REFRESH_TOKEN_COOKIE)?.maxAge).toBe(0);
  });

  it("revokes token and clears cookies on logout even if API is unreachable", async () => {
    cookieMap.set(REFRESH_TOKEN_COOKIE, "refresh-to-revoke");

    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("offline"));

    const logoutRes = await logoutPost();
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.cookies.get(ACCESS_TOKEN_COOKIE)?.maxAge).toBe(0);
    expect(logoutRes.cookies.get(REFRESH_TOKEN_COOKIE)?.maxAge).toBe(0);
  });
});
