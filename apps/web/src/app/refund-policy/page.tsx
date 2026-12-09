import type { Metadata } from "next";
import { LegalPageShell } from "@/components/legal-page-shell";
import { SITE_CONFIG } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "Refund Policy",
  description: `Refund Policy for ${SITE_CONFIG.brandName}.`,
};

export default function RefundPolicyPage() {
  return (
    <LegalPageShell title="Refund Policy">
      <p>
        {SITE_CONFIG.brandName} provides a 14-day free trial so you can test
        all features before paying for a subscription.
      </p>
      <h2 className="text-base font-bold text-slate-900">
        1. Subscription Payments
      </h2>
      <p>
        Once a monthly or yearly subscription charge is processed, fees for the
        current billing period are generally non-refundable.
      </p>
      <h2 className="text-base font-bold text-slate-900">
        2. Duplicate or Erroneous Charges
      </h2>
      <p>
        If you were charged twice or billed in error, email{" "}
        {SITE_CONFIG.supportEmail} within 7 days with your payment reference.
        Approved refunds are processed back to the original payment method
        within 5–7 business days.
      </p>
    </LegalPageShell>
  );
}
