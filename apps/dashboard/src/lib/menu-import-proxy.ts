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

async function executeAuthorizedRawFetch(
  buildRequest: (accessToken: string) => Promise<Response>
): Promise<
  | {
      ok: true;
      response: Response;
      refreshedTokens: Awaited<ReturnType<typeof refreshTokensFromApi>>;
    }
  | { ok: false; errorResponse: NextResponse }
> {
  const cookieStore = await cookies();
  let accessToken = cookieStore.get(ACCESS_TOKEN_COOKIE)?.value;
  const refreshToken = cookieStore.get(REFRESH_TOKEN_COOKIE)?.value;

  if (!accessToken && !refreshToken) {
    return {
      ok: false,
      errorResponse: NextResponse.json(
        { message: "Please sign in to continue." },
        { status: 401 }
      ),
    };
  }

  let refreshedTokens: Awaited<ReturnType<typeof refreshTokensFromApi>> = null;
  if (!accessToken && refreshToken) {
    refreshedTokens = await refreshTokensFromApi(refreshToken);
    if (!refreshedTokens) {
      const res = NextResponse.json(
        { message: "Session expired. Please sign in again." },
        { status: 401 }
      );
      clearAuthCookies(res);
      return { ok: false, errorResponse: res };
    }
    accessToken = refreshedTokens.accessToken;
  }

  let response = await buildRequest(accessToken!);
  if (response.status === 401 && refreshToken) {
    const nextTokens = await refreshTokensFromApi(refreshToken);
    if (!nextTokens) {
      const res = NextResponse.json(
        { message: "Session expired. Please sign in again." },
        { status: 401 }
      );
      clearAuthCookies(res);
      return { ok: false, errorResponse: res };
    }
    refreshedTokens = nextTokens;
    response = await buildRequest(nextTokens.accessToken);
  }

  return { ok: true, response, refreshedTokens };
}

export async function proxyBinaryDownload(
  backendPath: string,
  fallbackFileName: string,
  fallbackError: string
): Promise<NextResponse> {
  try {
    const result = await executeAuthorizedRawFetch((token) =>
      fetch(`${getApiBaseUrl()}${backendPath}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      })
    );
    if (!result.ok) {
      return result.errorResponse;
    }

    const { response, refreshedTokens } = result;
    if (!response.ok) {
      const payload = await parseJsonSafely(response);
      const errRes = NextResponse.json(
        { message: extractApiErrorMessage(payload, fallbackError) },
        { status: response.status }
      );
      if (refreshedTokens) setAuthCookies(errRes, refreshedTokens);
      return errRes;
    }

    const arrayBuffer = await response.arrayBuffer();
    const out = new NextResponse(arrayBuffer, {
      status: response.status,
      headers: {
        "Content-Type":
          response.headers.get("Content-Type") ?? "application/octet-stream",
        "Content-Disposition":
          response.headers.get("Content-Disposition") ??
          `attachment; filename="${fallbackFileName}"`,
      },
    });
    if (refreshedTokens) setAuthCookies(out, refreshedTokens);
    return out;
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the server." },
      { status: 503 }
    );
  }
}

export async function proxyMultipartUpload(
  request: Request,
  backendPath: string,
  fallbackError: string
): Promise<NextResponse> {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { message: "Invalid multipart upload payload." },
      { status: 400 }
    );
  }

  try {
    const result = await executeAuthorizedRawFetch((token) =>
      fetch(`${getApiBaseUrl()}${backendPath}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
        cache: "no-store",
      })
    );
    if (!result.ok) {
      return result.errorResponse;
    }

    const { response, refreshedTokens } = result;
    const payload = await parseJsonSafely(response);

    if (!response.ok) {
      const errRes = NextResponse.json(
        { message: extractApiErrorMessage(payload, fallbackError) },
        { status: response.status }
      );
      if (refreshedTokens) setAuthCookies(errRes, refreshedTokens);
      return errRes;
    }

    const okRes = NextResponse.json(payload, { status: response.status });
    if (refreshedTokens) setAuthCookies(okRes, refreshedTokens);
    return okRes;
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the server." },
      { status: 503 }
    );
  }
}
