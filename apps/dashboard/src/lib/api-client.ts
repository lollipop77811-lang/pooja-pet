import type { AuthTokenPair, MeResponse } from "./types";

export function getApiBaseUrl(): string {
  const configured =
    process.env.API_URL ??
    process.env.NEXT_PUBLIC_API_URL ??
    "http://localhost:3000";
  return configured.replace(/\/+$/, "");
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
    if (typeof record.error === "string" && record.error.trim().length > 0) {
      return record.error;
    }
  }
  return fallback;
}

export function isAuthTokenPair(payload: unknown): payload is AuthTokenPair {
  if (!payload || typeof payload !== "object") {
    return false;
  }
  const record = payload as Record<string, unknown>;
  return (
    typeof record.accessToken === "string" &&
    record.accessToken.length > 0 &&
    typeof record.refreshToken === "string" &&
    record.refreshToken.length > 0 &&
    typeof record.user === "object" &&
    record.user !== null
  );
}

export async function refreshTokensFromApi(
  refreshToken: string
): Promise<AuthTokenPair | null> {
  try {
    const response = await fetch(`${getApiBaseUrl()}/auth/refresh`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ refreshToken }),
      cache: "no-store",
    });

    if (!response.ok) {
      return null;
    }

    const payload = await parseJsonSafely(response);
    return isAuthTokenPair(payload) ? payload : null;
  } catch {
    return null;
  }
}

export type AuthorizedApiResult<T> =
  | {
      status: "ok";
      statusCode: number;
      data: T;
      refreshedTokens: AuthTokenPair | null;
    }
  | {
      status: "unauthenticated";
      clearCookies: boolean;
    }
  | {
      status: "error";
      statusCode: number;
      message: string;
      code?: string;
      upgradeUrl?: string;
      refreshedTokens: AuthTokenPair | null;
    };

function extractApiErrorExtras(payload: unknown): {
  code?: string;
  upgradeUrl?: string;
} {
  if (!payload || typeof payload !== "object") return {};
  const obj = payload as Record<string, unknown>;
  return {
    ...(typeof obj.code === "string" ? { code: obj.code } : {}),
    ...(typeof obj.upgradeUrl === "string" ? { upgradeUrl: obj.upgradeUrl } : {}),
  };
}

async function callBackendWithAccessToken(
  path: string,
  init: RequestInit,
  accessToken: string
): Promise<{ status: number; payload: unknown }> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${accessToken}`);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(`${getApiBaseUrl()}${path}`, {
    ...init,
    headers,
    cache: "no-store",
  });

  const payload = await parseJsonSafely(response);
  return { status: response.status, payload };
}

export async function fetchApiWithSession<T>(
  path: string,
  init: RequestInit,
  tokens: { accessToken?: string; refreshToken?: string },
  fallbackError = "Request failed."
): Promise<AuthorizedApiResult<T>> {
  const { accessToken, refreshToken } = tokens;

  if (!accessToken && !refreshToken) {
    return { status: "unauthenticated", clearCookies: false };
  }

  try {
    if (accessToken) {
      const firstAttempt = await callBackendWithAccessToken(
        path,
        init,
        accessToken
      );
      if (firstAttempt.status >= 200 && firstAttempt.status < 300) {
        return {
          status: "ok",
          statusCode: firstAttempt.status,
          data: firstAttempt.payload as T,
          refreshedTokens: null,
        };
      }
      if (firstAttempt.status !== 401) {
        return {
          status: "error",
          statusCode: firstAttempt.status,
          message: extractApiErrorMessage(firstAttempt.payload, fallbackError),
          ...extractApiErrorExtras(firstAttempt.payload),
          refreshedTokens: null,
        };
      }
    }

    if (!refreshToken) {
      return { status: "unauthenticated", clearCookies: Boolean(accessToken) };
    }

    const refreshed = await refreshTokensFromApi(refreshToken);
    if (!refreshed) {
      return { status: "unauthenticated", clearCookies: true };
    }

    const retryAttempt = await callBackendWithAccessToken(
      path,
      init,
      refreshed.accessToken
    );
    if (retryAttempt.status >= 200 && retryAttempt.status < 300) {
      return {
        status: "ok",
        statusCode: retryAttempt.status,
        data: retryAttempt.payload as T,
        refreshedTokens: refreshed,
      };
    }

    if (retryAttempt.status === 401) {
      return { status: "unauthenticated", clearCookies: true };
    }

    return {
      status: "error",
      statusCode: retryAttempt.status,
      message: extractApiErrorMessage(retryAttempt.payload, fallbackError),
      ...extractApiErrorExtras(retryAttempt.payload),
      refreshedTokens: refreshed,
    };
  } catch {
    return {
      status: "error",
      statusCode: 503,
      message: "Unable to connect to the authentication server.",
      refreshedTokens: null,
    };
  }
}

export type SessionResolution =
  | {
      status: "authenticated";
      me: MeResponse;
      refreshedTokens: AuthTokenPair | null;
    }
  | {
      status: "unauthenticated";
      clearCookies: boolean;
    }
  | {
      status: "error";
      message: string;
    };

export async function resolveSession(tokens: {
  accessToken?: string;
  refreshToken?: string;
}): Promise<SessionResolution> {
  const result = await fetchApiWithSession<MeResponse>(
    "/me",
    { method: "GET" },
    tokens,
    "Unable to load profile."
  );

  if (result.status === "ok") {
    return {
      status: "authenticated",
      me: result.data,
      refreshedTokens: result.refreshedTokens,
    };
  }

  if (result.status === "unauthenticated") {
    return {
      status: "unauthenticated",
      clearCookies: result.clearCookies,
    };
  }

  return {
    status: "error",
    message: result.message,
  };
}
