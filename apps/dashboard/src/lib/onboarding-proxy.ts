import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  type AuthorizedApiResult,
  fetchApiWithSession,
} from "@/lib/api-client";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  clearAuthCookies,
  setAuthCookies,
} from "@/lib/auth-cookies";
import type { AuthTokenPair } from "@/lib/types";

export class SessionRunner {
  private tokens: { accessToken?: string; refreshToken?: string };
  private latestRefreshed: AuthTokenPair | null = null;

  constructor(tokens: { accessToken?: string; refreshToken?: string }) {
    this.tokens = { ...tokens };
  }

  static async fromCookies(): Promise<SessionRunner> {
    const cookieStore = await cookies();
    return new SessionRunner({
      accessToken: cookieStore.get(ACCESS_TOKEN_COOKIE)?.value,
      refreshToken: cookieStore.get(REFRESH_TOKEN_COOKIE)?.value,
    });
  }

  async call<T>(
    path: string,
    init: RequestInit,
    fallbackError: string
  ): Promise<AuthorizedApiResult<T>> {
    const result = await fetchApiWithSession<T>(
      path,
      init,
      this.tokens,
      fallbackError
    );

    if (
      (result.status === "ok" || result.status === "error") &&
      result.refreshedTokens
    ) {
      this.latestRefreshed = result.refreshedTokens;
      this.tokens = {
        accessToken: result.refreshedTokens.accessToken,
        refreshToken: result.refreshedTokens.refreshToken,
      };
    }

    return result;
  }

  toErrorResponse<T>(
    result: Exclude<AuthorizedApiResult<T>, { status: "ok" }>
  ): NextResponse {
    if (result.status === "unauthenticated") {
      const response = NextResponse.json(
        { message: "Please sign in to continue." },
        { status: 401 }
      );
      if (result.clearCookies) {
        clearAuthCookies(response);
      }
      return response;
    }

    const response = NextResponse.json(
      {
        message: result.message,
        ...(result.code ? { code: result.code } : {}),
        ...(result.upgradeUrl ? { upgradeUrl: result.upgradeUrl } : {}),
      },
      { status: result.statusCode }
    );
    if (this.latestRefreshed) {
      setAuthCookies(response, this.latestRefreshed);
    }
    return response;
  }

  toSuccessResponse<T>(data: T, statusCode = 200): NextResponse {
    const response = NextResponse.json(data, { status: statusCode });
    if (this.latestRefreshed) {
      setAuthCookies(response, this.latestRefreshed);
    }
    return response;
  }
}

export async function proxyGet<T>(
  backendPath: string,
  fallbackError: string
): Promise<NextResponse> {
  const runner = await SessionRunner.fromCookies();
  const result = await runner.call<T>(
    backendPath,
    { method: "GET" },
    fallbackError
  );
  if (result.status !== "ok") {
    return runner.toErrorResponse(result);
  }
  return runner.toSuccessResponse(result.data, result.statusCode);
}

export async function proxyJsonMutation<T>(
  request: Request | null,
  backendPath: string,
  method: "POST" | "PATCH" | "PUT",
  fallbackError: string
): Promise<NextResponse> {
  let body: string | undefined;
  if (request) {
    const parsed = await readRequestJson(request);
    if (!parsed.ok) {
      return parsed.response;
    }
    body = JSON.stringify(parsed.data);
  }

  const runner = await SessionRunner.fromCookies();
  const result = await runner.call<T>(
    backendPath,
    {
      method,
      ...(body !== undefined ? { body } : {}),
    },
    fallbackError
  );
  if (result.status !== "ok") {
    return runner.toErrorResponse(result);
  }
  return runner.toSuccessResponse(result.data, result.statusCode);
}

export async function readRequestJson(request: Request): Promise<
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; response: NextResponse }
> {
  try {
    const body: unknown = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return {
        ok: false,
        response: NextResponse.json(
          { message: "Invalid request payload." },
          { status: 400 }
        ),
      };
    }
    return { ok: true, data: body as Record<string, unknown> };
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { message: "Invalid request payload." },
        { status: 400 }
      ),
    };
  }
}
