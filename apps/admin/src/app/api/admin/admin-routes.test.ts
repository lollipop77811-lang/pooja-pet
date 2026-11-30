import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_TOKEN_COOKIE } from "@/lib/admin-auth";

const cookieMap = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => {
      const value = cookieMap.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
  })),
}));

import { POST as loginPost } from "./auth/login/route";
import { POST as logoutPost } from "./auth/logout/route";
import { GET as tenantsGet } from "./tenants/route";

function createFutureJwt(): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const payload = Buffer.from(JSON.stringify({ sub: "admin-1", exp })).toString("base64url");
  return `${header}.${payload}.sig`;
}

describe("admin API routes", () => {
  beforeEach(() => {
    cookieMap.clear();
    vi.stubEnv("API_URL", "http://api.test:3000");
    vi.stubEnv("NODE_ENV", "production");
  });

  it("stores super admin token in httpOnly cookie and strips token from login JSON", async () => {
    const token = createFutureJwt();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          accessToken: token,
          admin: { id: "admin-1", email: "admin@poojapos.local" },
        }),
        { status: 200 }
      )
    );

    const res = await loginPost(
      new Request("http://localhost:3002/api/admin/auth/login", {
        method: "POST",
        body: JSON.stringify({
          email: "admin@poojapos.local",
          password: "secret",
        }),
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      admin: { id: "admin-1", email: "admin@poojapos.local" },
    });
    expect(body.accessToken).toBeUndefined();
    expect(res.cookies.get(ADMIN_TOKEN_COOKIE)?.value).toBe(token);
    expect(res.cookies.get(ADMIN_TOKEN_COOKIE)?.httpOnly).toBe(true);
    expect(res.cookies.get(ADMIN_TOKEN_COOKIE)?.secure).toBe(true);
  });

  it("forwards tenants search/pagination and clears cookie on 401 or logout", async () => {
    const token = createFutureJwt();
    cookieMap.set(ADMIN_TOKEN_COOKIE, token);

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            items: [],
            total: 0,
            page: 2,
            limit: 10,
            totalPages: 1,
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(null, { status: 401 }));

    const okRes = await tenantsGet(
      new Request(
        "http://localhost:3002/api/admin/tenants?page=2&limit=10&search=spice"
      )
    );
    expect(okRes.status).toBe(200);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "http://api.test:3000/admin/tenants?page=2&limit=10&search=spice",
      expect.objectContaining({
        headers: { Authorization: `Bearer ${token}` },
      })
    );

    const unauthRes = await tenantsGet(
      new Request("http://localhost:3002/api/admin/tenants")
    );
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.cookies.get(ADMIN_TOKEN_COOKIE)?.maxAge).toBe(0);

    const logoutRes = await logoutPost();
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.cookies.get(ADMIN_TOKEN_COOKIE)?.maxAge).toBe(0);
  });
});
