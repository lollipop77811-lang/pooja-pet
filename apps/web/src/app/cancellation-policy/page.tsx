import type { Metadata } from "next";
import { LegalPageShell } from "@/components/legal-page-shell";
import { SITE_CONFIG } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "Cancellation Policy",
  description: `Cancellation Policy for ${SITE_CONFIG.brandName}.`,
};

export default function CancellationPolicyPage() {
  return (
    <LegalPageShell title="Cancellation Policy">
      <p>
        You may cancel your {SITE_CONFIG.brandName} subscription at any time
        from the Dashboard under Settings → Subscription, or by contacting{" "}
        {SITE_CONFIG.supportEmail}.
      </p>
      <h2 className="text-base font-bold text-slate-900">
        1. End of Billing Period
      </h2>
      <p>
        When you cancel, your subscription remains active until the end of your
        current paid billing period. No further renewal charges will be made.
      </p>
      <h2 className="text-base font-bold text-slate-900">
        2. Access to Your Data
      </h2>
      <p>
        After cancellation, you can still log in to view and export your bills,
        menu, and reports in read-only mode.
      </p>
    </LegalPageShell>
  );
}
