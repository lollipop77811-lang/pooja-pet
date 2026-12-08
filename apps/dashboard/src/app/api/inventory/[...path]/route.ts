import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  extractApiErrorMessage,
  getApiBaseUrl,
  parseJsonSafely,
  refreshTokensFromApi,
} from "@/lib/api-client";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  clearAuthCookies,
  setAuthCookies,
} from "@/lib/auth-cookies";

const STOCK_SUBPATHS = new Set([
  "alerts",
  "notifications",
  "movements",
  "wastage",
  "adjustments",
  "opening",
  "outbox",
]);

function mapBackendPath(segments: string[]): string {
  if (segments.length === 0) return "/stock";
  if (STOCK_SUBPATHS.has(segments[0])) {
    return `/stock/${segments.join("/")}`;
  }
  return `/${segments.join("/")}`;
}

async function handleProxy(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<NextResponse> {
  const { path } = await context.params;
  const { search } = new URL(request.url);
  const backendPath = `${mapBackendPath(path)}${search}`;

  const cookieStore = await cookies();
  let accessToken = cookieStore.get(ACCESS_TOKEN_COOKIE)?.value;
  const refreshToken = cookieStore.get(REFRESH_TOKEN_COOKIE)?.value;

  if (!accessToken && !refreshToken) {
    return NextResponse.json(
      { message: "Please sign in to continue." },
      { status: 401 },
    );
  }

  let refreshedTokens: Awaited<ReturnType<typeof refreshTokensFromApi>> = null;
  if (!accessToken && refreshToken) {
    refreshedTokens = await refreshTokensFromApi(refreshToken);
    if (!refreshedTokens) {
      const res = NextResponse.json(
        { message: "Session expired. Please sign in again." },
        { status: 401 },
      );
      clearAuthCookies(res);
      return res;
    }
    accessToken = refreshedTokens.accessToken;
  }

  const contentType = request.headers.get("content-type") ?? "";
  const isMultipart = contentType.includes("multipart/form-data");
  const isBinaryDownload =
    path.includes("export") || path.includes("template");

  let rawBody: ArrayBuffer | string | undefined;
  if (request.method !== "GET" && request.method !== "HEAD") {
    rawBody = isMultipart ? await request.arrayBuffer() : await request.text();
  }

  const buildRequest = (token: string) => {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
    };
    if (isMultipart) {
      headers["Content-Type"] = contentType;
    } else if (rawBody !== undefined && rawBody !== "") {
      headers["Content-Type"] = "application/json";
    }
    return fetch(`${getApiBaseUrl()}${backendPath}`, {
      method: request.method,
      headers,
      body: rawBody,
      cache: "no-store",
    });
  };

  let response: Response;
  try {
    response = await buildRequest(accessToken!);
    if (response.status === 401 && refreshToken) {
      const nextTokens = await refreshTokensFromApi(refreshToken);
      if (!nextTokens) {
        const res = NextResponse.json(
          { message: "Session expired. Please sign in again." },
          { status: 401 },
        );
        clearAuthCookies(res);
        return res;
      }
      refreshedTokens = nextTokens;
      response = await buildRequest(nextTokens.accessToken);
    }
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the API server." },
      { status: 502 },
    );
  }

  if (!response.ok) {
    const payload = await parseJsonSafely(response);
    const errRes = NextResponse.json(
      { message: extractApiErrorMessage(payload, "Inventory request failed.") },
      { status: response.status },
    );
    if (refreshedTokens) {
      setAuthCookies(errRes, refreshedTokens);
    }
    return errRes;
  }

  if (isBinaryDownload) {
    const buf = await response.arrayBuffer();
    const res = new NextResponse(buf, { status: response.status });
    const respCt = response.headers.get("content-type");
    const respCd = response.headers.get("content-disposition");
    if (respCt) res.headers.set("Content-Type", respCt);
    if (respCd) res.headers.set("Content-Disposition", respCd);
    if (refreshedTokens) setAuthCookies(res, refreshedTokens);
    return res;
  }

  const data = await parseJsonSafely(response);
  const nextRes = NextResponse.json(data ?? {}, { status: response.status });
  if (refreshedTokens) {
    setAuthCookies(nextRes, refreshedTokens);
  }
  return nextRes;
}

export const GET = handleProxy;
export const POST = handleProxy;
export const PUT = handleProxy;
export const PATCH = handleProxy;
export const DELETE = handleProxy;
