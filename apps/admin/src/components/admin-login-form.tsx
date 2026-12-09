"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Loader2, ShieldCheck } from "lucide-react";

export function AdminLoginForm({
  sessionExpired = false,
}: {
  sessionExpired?: boolean;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }
    setError(null);

    if (!email.trim() || !password) {
      setError("Please enter both email and password.");
      return;
    }

    setIsSubmitting(true);
    try {
      const response = challengeToken
        ? await fetch("/api/admin/auth/totp/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ challengeToken, code: totpCode.trim() }),
          })
        : await fetch("/api/admin/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              email: email.trim(),
              password,
            }),
          });

      if (!response.ok) {
        let message = challengeToken
          ? "Invalid TOTP or backup code."
          : "Invalid email or password.";
        try {
          const body = (await response.json()) as { message?: unknown };
          if (typeof body.message === "string" && body.message.trim()) {
            message = body.message;
          }
        } catch {
          // Keep fallback error message.
        }
        setError(message);
        return;
      }

      const data = (await response.json()) as {
        requiresTotp?: boolean;
        challengeToken?: string;
      };
      if (data.requiresTotp && data.challengeToken) {
        setChallengeToken(data.challengeToken);
        return;
      }

      router.replace("/tenants");
      router.refresh();
    } catch {
      setError("Network error. Please check your connection and try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="w-full max-w-md rounded-xl border border-neutral-200 bg-white p-6 shadow-sm">
      <div className="mb-5 space-y-1">
        <div className="flex items-center gap-2 text-neutral-900">
          <ShieldCheck className="size-5" />
          <h1 className="text-xl font-semibold">Super Admin sign in</h1>
        </div>
        <p className="text-sm text-neutral-500">
          Access cross-tenant directory and subscription plans.
        </p>
      </div>

      {sessionExpired && !error ? (
        <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Your admin session expired. Please sign in again.
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {challengeToken ? (
          <div className="space-y-1.5">
            <label
              htmlFor="admin-totp"
              className="block text-sm font-medium text-neutral-800"
            >
              Authenticator TOTP or Backup Code
            </label>
            <input
              id="admin-totp"
              type="text"
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              placeholder="6-digit code or backup code"
              className="h-10 w-full rounded-lg border border-neutral-300 px-3 text-sm"
              required
            />
          </div>
        ) : null}
        <div className="space-y-1.5">
          <label
            htmlFor="admin-email"
            className="block text-sm font-medium text-neutral-800"
          >
            Email
          </label>
          <input
            id="admin-email"
            name="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="admin@poojapos.local"
            className="h-9 w-full rounded-lg border border-neutral-300 px-3 text-sm outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/15"
            required
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="admin-password"
            className="block text-sm font-medium text-neutral-800"
          >
            Password
          </label>
          <input
            id="admin-password"
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="••••••••"
            className="h-9 w-full rounded-lg border border-neutral-300 px-3 text-sm outline-none focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/15"
            required
          />
        </div>

        {error ? (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
          >
            {error}
          </div>
        ) : null}

        <button
          type="submit"
          disabled={isSubmitting}
          className="inline-flex h-9 w-full items-center justify-center rounded-lg bg-neutral-900 px-4 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-50"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="mr-2 size-4 animate-spin" />
              Signing in...
            </>
          ) : (
            "Sign in"
          )}
        </button>
      </form>
    </div>
  );
}
