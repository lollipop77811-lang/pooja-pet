import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { ADMIN_TOKEN_COOKIE } from "@/lib/admin-auth";
import { proxy } from "./proxy";

function createJwt(expOffsetSeconds: number): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + expOffsetSeconds;
  const payload = Buffer.from(JSON.stringify({ sub: "admin-1", exp })).toString("base64url");
  return `${header}.${payload}.sig`;
}

describe("admin proxy guard", () => {
  it("redirects unauthenticated or expired admin requests on /tenants and /plans to /login", () => {
    const noCookie = proxy(new NextRequest("http://localhost:3002/tenants"));
    expect(noCookie.status).toBe(307);
    expect(noCookie.headers.get("location")).toBe("http://localhost:3002/login");

    const expiredJwt = createJwt(-60);
    const expiredPlans = proxy(
      new NextRequest("http://localhost:3002/plans", {
        headers: { cookie: `${ADMIN_TOKEN_COOKIE}=${expiredJwt}` },
      })
    );
    expect(expiredPlans.status).toBe(307);
    expect(expiredPlans.headers.get("location")).toBe(
      "http://localhost:3002/login"
    );
    expect(expiredPlans.cookies.get(ADMIN_TOKEN_COOKIE)?.maxAge).toBe(0);
  });

  it("allows valid admin token on /tenants and redirects /login to /tenants", () => {
    const validJwt = createJwt(600);

    const tenantsRes = proxy(
      new NextRequest("http://localhost:3002/tenants", {
        headers: { cookie: `${ADMIN_TOKEN_COOKIE}=${validJwt}` },
      })
    );
    expect(tenantsRes.status).toBe(200);

    const loginRes = proxy(
      new NextRequest("http://localhost:3002/login", {
        headers: { cookie: `${ADMIN_TOKEN_COOKIE}=${validJwt}` },
      })
    );
    expect(loginRes.status).toBe(307);
    expect(loginRes.headers.get("location")).toBe(
      "http://localhost:3002/tenants"
    );
  });
});
