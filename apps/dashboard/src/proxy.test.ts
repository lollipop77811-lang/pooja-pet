import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
} from "@/lib/auth-cookies";
import { proxy } from "./proxy";

function createJwt(expOffsetSeconds: number): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + expOffsetSeconds;
  const payload = Buffer.from(JSON.stringify({ sub: "user-1", exp })).toString("base64url");
  return `${header}.${payload}.sig`;
}

describe("proxy auth guard", () => {
  beforeEach(() => {
    vi.stubEnv("API_URL", "http://api.test:3000");
  });

  it("redirects unauthenticated users accessing /app or /onboarding to /login", async () => {
    const appRequest = new NextRequest("http://localhost:3001/app/outlets");
    const appResponse = await proxy(appRequest);

    expect(appResponse.status).toBe(307);
    expect(appResponse.headers.get("location")).toBe(
      "http://localhost:3001/login"
    );

    const onboardingRequest = new NextRequest(
      "http://localhost:3001/onboarding"
    );
    const onboardingResponse = await proxy(onboardingRequest);

    expect(onboardingResponse.status).toBe(307);
    expect(onboardingResponse.headers.get("location")).toBe(
      "http://localhost:3001/login"
    );
  });

  it("allows authenticated users with valid access token through /app", async () => {
    const validToken = createJwt(600);
    const request = new NextRequest("http://localhost:3001/app", {
      headers: {
        cookie: `${ACCESS_TOKEN_COOKIE}=${validToken}; ${REFRESH_TOKEN_COOKIE}=refresh-1`,
      },
    });

    const response = await proxy(request);
    expect(response.status).toBe(200);
  });

  it("silently refreshes expired access token on /app requests", async () => {
    const expiredToken = createJwt(-60);
    const request = new NextRequest("http://localhost:3001/app", {
      headers: {
        cookie: `${ACCESS_TOKEN_COOKIE}=${expiredToken}; ${REFRESH_TOKEN_COOKIE}=refresh-1`,
      },
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          accessToken: "fresh-jwt",
          refreshToken: "refresh-2",
          user: {
            id: "u1",
            name: "Owner",
            phone: "+919876543210",
            email: null,
            tenantId: "t1",
            role: "Owner",
          },
        }),
        { status: 200 }
      )
    );

    const response = await proxy(request);
    expect(response.status).toBe(200);
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe("fresh-jwt");
    expect(response.cookies.get(REFRESH_TOKEN_COOKIE)?.value).toBe("refresh-2");
  });

  it("clears cookies and redirects to /login when silent refresh fails", async () => {
    const expiredToken = createJwt(-60);
    const request = new NextRequest("http://localhost:3001/app/staff", {
      headers: {
        cookie: `${ACCESS_TOKEN_COOKIE}=${expiredToken}; ${REFRESH_TOKEN_COOKIE}=revoked-refresh`,
      },
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ message: "Revoked" }), { status: 401 })
    );

    const response = await proxy(request);
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost:3001/login");
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)?.maxAge).toBe(0);
    expect(response.cookies.get(REFRESH_TOKEN_COOKIE)?.maxAge).toBe(0);
  });

  it("redirects logged-in users from /login to /app unless ?expired=1", async () => {
    const validToken = createJwt(600);

    const normalLoginReq = new NextRequest("http://localhost:3001/login", {
      headers: { cookie: `${ACCESS_TOKEN_COOKIE}=${validToken}` },
    });
    const normalRes = await proxy(normalLoginReq);
    expect(normalRes.status).toBe(307);
    expect(normalRes.headers.get("location")).toBe("http://localhost:3001/app");

    const expiredLoginReq = new NextRequest(
      "http://localhost:3001/login?expired=1",
      {
        headers: { cookie: `${ACCESS_TOKEN_COOKIE}=${validToken}` },
      }
    );
    const expiredRes = await proxy(expiredLoginReq);
    expect(expiredRes.status).toBe(200);
    expect(expiredRes.cookies.get(ACCESS_TOKEN_COOKIE)?.maxAge).toBe(0);
  });
});
