"use client";

import { useEffect, useState, type FormEvent } from "react";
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

interface SignupValues {
  businessName: string;
  ownerName: string;
  phone: string;
}

interface UtmParams {
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmTerm?: string;
  utmContent?: string;
}

const UTM_STORAGE_KEY = "pooja_signup_utm";

function readUtmFromBrowser(): UtmParams {
  if (typeof window === "undefined") {
    return {};
  }
  const params = new URLSearchParams(window.location.search);
  const fromUrl: UtmParams = {
    utmSource: params.get("utm_source")?.trim() || undefined,
    utmMedium: params.get("utm_medium")?.trim() || undefined,
    utmCampaign: params.get("utm_campaign")?.trim() || undefined,
    utmTerm: params.get("utm_term")?.trim() || undefined,
    utmContent: params.get("utm_content")?.trim() || undefined,
  };
  const hasAnyUrlUtm = Object.values(fromUrl).some(Boolean);
  if (hasAnyUrlUtm) {
    try {
      window.sessionStorage.setItem(UTM_STORAGE_KEY, JSON.stringify(fromUrl));
    } catch {
      // Ignore storage errors in private browsing.
    }
    return fromUrl;
  }
  try {
    const raw = window.sessionStorage.getItem(UTM_STORAGE_KEY);
    if (raw) {
      return JSON.parse(raw) as UtmParams;
    }
  } catch {
    // Ignore storage errors.
  }
  return {};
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

export function SignupForm() {
  const router = useRouter();
  const [step, setStep] = useState<"details" | "otp">("details");
  const [values, setValues] = useState<SignupValues>({
    businessName: "",
    ownerName: "",
    phone: "",
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    readUtmFromBrowser();
  }, []);

  async function requestSignupOtp(payload: SignupValues): Promise<boolean> {
    setError(null);
    const utmParams = readUtmFromBrowser();
    const response = await fetch("/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        businessName: payload.businessName.trim(),
        ownerName: payload.ownerName.trim(),
        phone: payload.phone.trim(),
        ...utmParams,
      }),
    });

    if (!response.ok) {
      setError(
        await readErrorMessage(
          response,
          "Could not start signup. Please check your details."
        )
      );
      return false;
    }

    return true;
  }

  async function handleDetailsSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }
    setIsSubmitting(true);
    try {
      const ok = await requestSignupOtp(values);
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
      const response = await fetch("/api/auth/signup/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: values.phone.trim(),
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
          {step === "details"
            ? "Create your restaurant account"
            : "Verify your phone number"}
        </CardTitle>
        <CardDescription>
          {step === "details"
            ? "Start your 14-day free trial. No password needed."
            : "Confirm your phone number to finish setting up your workspace."}
        </CardDescription>
      </CardHeader>

      <CardContent>
        {step === "details" ? (
          <form onSubmit={handleDetailsSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="businessName">Business name</Label>
              <Input
                id="businessName"
                name="businessName"
                type="text"
                placeholder="Spice Route Kitchen"
                value={values.businessName}
                onChange={(event) =>
                  setValues((prev) => ({
                    ...prev,
                    businessName: event.target.value,
                  }))
                }
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="ownerName">Owner name</Label>
              <Input
                id="ownerName"
                name="ownerName"
                type="text"
                placeholder="Aarav Mehta"
                value={values.ownerName}
                onChange={(event) =>
                  setValues((prev) => ({
                    ...prev,
                    ownerName: event.target.value,
                  }))
                }
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="phone">Phone number</Label>
              <Input
                id="phone"
                name="phone"
                type="tel"
                autoComplete="tel"
                placeholder="+919876543210"
                value={values.phone}
                onChange={(event) =>
                  setValues((prev) => ({ ...prev, phone: event.target.value }))
                }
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
            phone={values.phone.trim()}
            submitLabel="Verify and create account"
            error={error}
            onVerify={handleVerifyOtp}
            onResend={async () => {
              await requestSignupOtp(values);
            }}
            onBack={() => {
              setError(null);
              setStep("details");
            }}
          />
        )}
      </CardContent>

      <CardFooter className="justify-center text-sm text-muted-foreground">
        <span>
          Already have an account?{" "}
          <Link
            href="/login"
            className="font-medium text-foreground underline-offset-4 hover:underline"
          >
            Sign in
          </Link>
        </span>
      </CardFooter>
    </Card>
  );
}
