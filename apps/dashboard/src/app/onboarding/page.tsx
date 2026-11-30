import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { OnboardingWizard } from "@/components/onboarding/onboarding-wizard";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { fetchApiWithSession, resolveSession } from "@/lib/api-client";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
} from "@/lib/auth-cookies";
import type { OnboardingResponse } from "@/lib/types";

export default async function OnboardingPage() {
  const cookieStore = await cookies();
  const accessToken = cookieStore.get(ACCESS_TOKEN_COOKIE)?.value;
  const refreshToken = cookieStore.get(REFRESH_TOKEN_COOKIE)?.value;

  const session = await resolveSession({ accessToken, refreshToken });

  if (session.status === "unauthenticated") {
    redirect("/login?expired=1");
  }

  if (session.status === "error") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-muted/20 p-4">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle>Connection issue</CardTitle>
            <CardDescription>{session.message}</CardDescription>
          </CardHeader>
          <CardContent className="flex gap-3">
            <Link href="/onboarding">
              <Button type="button">Try again</Button>
            </Link>
            <Link href="/login?expired=1">
              <Button type="button" variant="outline">
                Sign in again
              </Button>
            </Link>
          </CardContent>
        </Card>
      </main>
    );
  }

  if (session.me.role.name !== "Owner" || session.me.onboarding?.isComplete) {
    redirect("/app");
  }

  const activeTokens = session.refreshedTokens
    ? {
        accessToken: session.refreshedTokens.accessToken,
        refreshToken: session.refreshedTokens.refreshToken,
      }
    : { accessToken, refreshToken };

  const onboardingRes = await fetchApiWithSession<OnboardingResponse>(
    "/onboarding",
    { method: "GET" },
    activeTokens,
    "Unable to load onboarding setup."
  );

  if (onboardingRes.status === "unauthenticated") {
    redirect("/login?expired=1");
  }

  if (onboardingRes.status === "error") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-muted/20 p-4">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle>Unable to load setup</CardTitle>
            <CardDescription>{onboardingRes.message}</CardDescription>
          </CardHeader>
          <CardContent className="flex gap-3">
            <Link href="/onboarding">
              <Button type="button">Try again</Button>
            </Link>
          </CardContent>
        </Card>
      </main>
    );
  }

  if (onboardingRes.data.isComplete) {
    redirect("/app");
  }

  return (
    <OnboardingWizard
      initialData={onboardingRes.data}
      ownerName={session.me.user.name}
      needsCookieSync={Boolean(
        session.refreshedTokens || onboardingRes.refreshedTokens
      )}
    />
  );
}
