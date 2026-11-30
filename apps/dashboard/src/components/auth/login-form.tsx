"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { OtpStep } from "./otp-step";

interface LoginFormProps {
  sessionExpired?: boolean;
}

async function readErrorMessage(
  response: Response,
  fallback: string
): Promise<string> {
  try {
    const data = (await response.json()) as { message?: unknown };
    if (typeof data.message === "string" && data.message.trim().length > 0) {
      return data.message;
    }
  } catch {
    // Ignore malformed JSON responses.
  }
  return fallback;
}

export function LoginForm({ sessionExpired = false }: LoginFormProps) {
  const router = useRouter();
  const [step, setStep] = useState<"phone" | "otp">("phone");
  const [phone, setPhone] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function requestLoginOtp(phoneNumber: string): Promise<boolean> {
    setError(null);
    const response = await fetch("/api/auth/login/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: phoneNumber.trim() }),
    });

    if (!response.ok) {
      setError(
        await readErrorMessage(
          response,
          "Could not send verification code. Please try again."
        )
      );
      return false;
    }

    return true;
  }

  async function handlePhoneSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }
    setIsSubmitting(true);
    try {
      const ok = await requestLoginOtp(phone);
      if (ok) {
        setStep("otp");
      }
    } catch {
      setError("Network error. Please check your connection and try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleVerifyOtp(otp: string) {
    setError(null);
    try {
      const response = await fetch("/api/auth/login/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: phone.trim(),
          otp,
        }),
      });

      if (!response.ok) {
        setError(
          await readErrorMessage(
            response,
            "Invalid or expired verification code."
          )
        );
        return;
      }

      router.replace("/app");
      router.refresh();
    } catch {
      setError("Network error. Please try verifying again.");
    }
  }

  return (
    <Card className="w-full max-w-md shadow-sm">
      <CardHeader className="space-y-1">
        <CardTitle className="text-xl font-semibold">
          {step === "phone" ? "Sign in to your dashboard" : "Enter your code"}
        </CardTitle>
        <CardDescription>
          {step === "phone"
            ? "Enter the phone number linked to your owner or manager account."
            : "Enter the 6-digit code sent to your phone."}
        </CardDescription>
      </CardHeader>

      <CardContent>
        {sessionExpired && step === "phone" && !error ? (
          <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
            Your session expired. Please sign in again.
          </div>
        ) : null}

        {step === "phone" ? (
          <form onSubmit={handlePhoneSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="phone">Phone number</Label>
              <Input
                id="phone"
                name="phone"
                type="tel"
                autoComplete="tel"
                placeholder="+919876543210"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                required
              />
              <p className="text-xs text-muted-foreground">
                Include your country code (for example, +919876543210).
              </p>
            </div>

            {error ? (
              <div
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {error}
              </div>
            ) : null}

            <Button
              type="submit"
              className="w-full"
              size="lg"
              disabled={isSubmitting}
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="mr-2 size-4 animate-spin" />
                  Sending code...
                </>
              ) : (
                "Send verification code"
              )}
            </Button>
          </form>
        ) : (
          <OtpStep
            phone={phone.trim()}
            submitLabel="Verify and sign in"
            error={error}
            onVerify={handleVerifyOtp}
            onResend={async () => {
              await requestLoginOtp(phone);
            }}
            onBack={() => {
              setError(null);
              setStep("phone");
            }}
          />
        )}
      </CardContent>

      <CardFooter className="justify-center text-sm text-muted-foreground">
        <span>
          New business?{" "}
          <Link
            href="/signup"
            className="font-medium text-foreground underline-offset-4 hover:underline"
          >
            Create an account
          </Link>
        </span>
      </CardFooter>
    </Card>
  );
}
