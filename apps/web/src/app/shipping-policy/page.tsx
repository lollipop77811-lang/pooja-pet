import type { Metadata } from "next";
import { LegalPageShell } from "@/components/legal-page-shell";
import { SITE_CONFIG } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "Shipping & Delivery Policy",
  description: `Shipping and online delivery policy for ${SITE_CONFIG.brandName}.`,
};

export default function ShippingPolicyPage() {
  return (
    <LegalPageShell title="Shipping & Delivery Policy">
      <p>
        {SITE_CONFIG.brandName} is a cloud-based software-as-a-service (SaaS)
        platform. <strong>The service is delivered online.</strong>
      </p>
      <h2 className="text-base font-bold text-slate-900">
        1. Instant Online Access
      </h2>
      <p>
        Upon signing up, your workspace is provisioned immediately online. You
        can access the Dashboard and POS web/PWA apps right away using your
        browser.
      </p>
      <h2 className="text-base font-bold text-slate-900">
        2. No Physical Shipping
      </h2>
      <p>
        We do not ship physical software boxes or hardware by default. Your
        existing thermal printers and computers work with the software over your
        local network. For any questions, contact {SITE_CONFIG.supportEmail}.
      </p>
    </LegalPageShell>
  );
}
