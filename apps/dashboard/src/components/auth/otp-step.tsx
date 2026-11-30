"use client";

import { useState, type FormEvent } from "react";
import { ArrowLeft, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface OtpStepProps {
  phone: string;
  submitLabel: string;
  onVerify: (otp: string) => Promise<void>;
  onResend: () => Promise<void>;
  onBack: () => void;
  error: string | null;
}

export function OtpStep({
  phone,
  submitLabel,
  onVerify,
  onResend,
  onBack,
  error,
}: OtpStepProps) {
  const [otp, setOtp] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [resendNotice, setResendNotice] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }
    setIsSubmitting(true);
    setResendNotice(null);
    try {
      await onVerify(otp.trim());
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleResend() {
    if (isResending) {
      return;
    }
    setIsResending(true);
    setResendNotice(null);
    try {
      await onResend();
      setResendNotice("A new 6-digit code has been sent.");
    } finally {
      setIsResending(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
        We sent a 6-digit verification code to{" "}
        <span className="font-medium text-foreground">{phone}</span>.
      </div>

      <div className="space-y-2">
        <Label htmlFor="otp">Verification code</Label>
        <Input
          id="otp"
          name="otp"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          pattern="\d{6}"
          placeholder="123456"
          value={otp}
          onChange={(event) =>
            setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))
          }
          required
        />
        <p className="text-xs text-muted-foreground">
          Enter the 6-digit code. It expires in 5 minutes.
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

      {resendNotice && !error ? (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">
          {resendNotice}
        </div>
      ) : null}

      <Button
        type="submit"
        className="w-full"
        size="lg"
        disabled={isSubmitting || otp.length !== 6}
      >
        {isSubmitting ? (
          <>
            <Loader2 className="mr-2 size-4 animate-spin" />
            Verifying...
          </>
        ) : (
          submitLabel
        )}
      </Button>

      <div className="flex items-center justify-between pt-1 text-sm">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onBack}
          disabled={isSubmitting || isResending}
        >
          <ArrowLeft className="mr-1.5 size-3.5" />
          Edit details
        </Button>

        <Button
          type="button"
          variant="link"
          size="sm"
          onClick={handleResend}
          disabled={isSubmitting || isResending}
        >
          {isResending ? "Sending..." : "Resend code"}
        </Button>
      </div>
    </form>
  );
}
