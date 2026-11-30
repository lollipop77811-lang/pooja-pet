import { cookies } from "next/headers";
import { forbidden, redirect } from "next/navigation";
import { resolveSession } from "@/lib/api-client";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
} from "@/lib/auth-cookies";
import { hasAnyPermission } from "@/lib/permissions";
import { SessionRunner } from "@/lib/onboarding-proxy";
import type { MeResponse } from "@/lib/types";

export interface AuthorizedServerPageContext {
  me: MeResponse;
  runner: SessionRunner;
}

export async function requireServerPermissions(
  requiredAnyPermissions: readonly string[]
): Promise<AuthorizedServerPageContext> {
  const cookieStore = await cookies();
  const accessToken = cookieStore.get(ACCESS_TOKEN_COOKIE)?.value;
  const refreshToken = cookieStore.get(REFRESH_TOKEN_COOKIE)?.value;

  const session = await resolveSession({ accessToken, refreshToken });

  if (session.status === "unauthenticated") {
    redirect("/login?expired=1");
  }

  if (session.status === "error") {
    throw new Error(session.message);
  }

  if (
    session.me.role.name === "Owner" &&
    session.me.onboarding &&
    !session.me.onboarding.isComplete
  ) {
    redirect("/onboarding");
  }

  if (!hasAnyPermission(session.me.permissions, requiredAnyPermissions)) {
    forbidden();
  }

  const activeTokens = session.refreshedTokens
    ? {
        accessToken: session.refreshedTokens.accessToken,
        refreshToken: session.refreshedTokens.refreshToken,
      }
    : { accessToken, refreshToken };

  return {
    me: session.me,
    runner: new SessionRunner(activeTokens),
  };
}
