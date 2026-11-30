import { NextResponse } from "next/server";
import {
  extractApiErrorMessage,
  getApiBaseUrl,
  isAuthTokenPair,
  parseJsonSafely,
} from "./api-client";
import { setAuthCookies } from "./auth-cookies";

function buildForwardHeaders(request: Request): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    headers["x-forwarded-for"] = forwardedFor;
  }
  return headers;
}

async function readJsonBody(request: Request): Promise<
  | { ok: true; data: unknown }
  | { ok: false; response: NextResponse }
> {
  try {
    const data: unknown = await request.json();
    return { ok: true, data };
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

export async function forwardAuthRequest(
  request: Request,
  backendPath: string,
  fallbackError: string
): Promise<NextResponse> {
  const parsedBody = await readJsonBody(request);
  if (!parsedBody.ok) {
    return parsedBody.response;
  }

  try {
    const backendResponse = await fetch(`${getApiBaseUrl()}${backendPath}`, {
      method: "POST",
      headers: buildForwardHeaders(request),
      body: JSON.stringify(parsedBody.data),
      cache: "no-store",
    });

    const payload = await parseJsonSafely(backendResponse);
    if (!backendResponse.ok) {
      return NextResponse.json(
        { message: extractApiErrorMessage(payload, fallbackError) },
        { status: backendResponse.status }
      );
    }

    return NextResponse.json(payload ?? { message: "OK" }, {
      status: backendResponse.status,
    });
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the authentication server." },
      { status: 502 }
    );
  }
}

export async function forwardVerifyAndSetCookies(
  request: Request,
  backendPath: string,
  fallbackError: string
): Promise<NextResponse> {
  const parsedBody = await readJsonBody(request);
  if (!parsedBody.ok) {
    return parsedBody.response;
  }

  try {
    const backendResponse = await fetch(`${getApiBaseUrl()}${backendPath}`, {
      method: "POST",
      headers: buildForwardHeaders(request),
      body: JSON.stringify(parsedBody.data),
      cache: "no-store",
    });

    const payload = await parseJsonSafely(backendResponse);
    if (!backendResponse.ok) {
      return NextResponse.json(
        { message: extractApiErrorMessage(payload, fallbackError) },
        { status: backendResponse.status }
      );
    }

    if (!isAuthTokenPair(payload)) {
      return NextResponse.json(
        { message: "Unexpected authentication response from server." },
        { status: 502 }
      );
    }

    const response = NextResponse.json(
      { user: payload.user },
      { status: backendResponse.status }
    );
    setAuthCookies(response, {
      accessToken: payload.accessToken,
      refreshToken: payload.refreshToken,
    });
    return response;
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the authentication server." },
      { status: 502 }
    );
  }
}
