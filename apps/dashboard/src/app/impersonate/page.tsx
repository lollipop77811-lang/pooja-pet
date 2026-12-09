"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

function ImpersonateHandoffInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;

    fetch("/api/auth/impersonate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accessToken: token }),
    })
      .then(async (res) => {
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { message?: string };
          setError(data.message ?? "Unable to start support session.");
          return;
        }
        router.replace("/app");
        router.refresh();
      })
      .catch(() => setError("Network error while starting support session."));
  }, [router, token]);

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="rounded-lg border bg-card p-6 text-center text-sm">
        {!token ? (
          <p className="text-destructive">Missing support session token.</p>
        ) : error ? (
          <p className="text-destructive">{error}</p>
        ) : (
          <p className="text-muted-foreground">Starting support session...</p>
        )}
      </div>
    </div>
  );
}

export default function ImpersonatePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center p-6 text-sm text-muted-foreground">
          Starting support session...
        </div>
      }
    >
      <ImpersonateHandoffInner />
    </Suspense>
  );
}
