import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { resolveSession } from "@/lib/api-client";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
} from "@/lib/auth-cookies";

export default async function AuthenticatedAppLayout({
  children,
}: {
  children: ReactNode;
}) {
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
            <Link href="/app">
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

  if (
    session.me.role.name === "Owner" &&
    session.me.onboarding &&
    !session.me.onboarding.isComplete
  ) {
    redirect("/onboarding");
  }

  return (
    <AppShell
      initialMe={session.me}
      needsCookieSync={Boolean(session.refreshedTokens)}
    >
      {children}
    </AppShell>
  );
}
