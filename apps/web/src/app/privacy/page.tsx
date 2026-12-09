import type { Metadata } from "next";
import { LegalPageShell } from "@/components/legal-page-shell";
import { SITE_CONFIG } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: `Privacy Policy for ${SITE_CONFIG.brandName}.`,
};

export default function PrivacyPage() {
  return (
    <LegalPageShell title="Privacy Policy">
      <p>
        {SITE_CONFIG.legalEntityName} (&quot;{SITE_CONFIG.brandName}&quot;)
        respects your privacy. This policy explains how we collect, use, and
        protect information when you use our website and restaurant software.
      </p>
      <h2 className="text-base font-bold text-slate-900">
        1. Information We Collect
      </h2>
      <p>
        We collect business details, owner and staff contact numbers, outlet
        configuration, billing/menu/inventory records you enter, and campaign
        attribution parameters (such as UTM parameters) when you sign up or book
        a demo.
      </p>
      <h2 className="text-base font-bold text-slate-900">
        2. How We Use Information
      </h2>
      <p>
        We use your data to provide the software, send OTPs and transactional
        alerts, issue GST invoices for your subscription, and provide customer
        support. We do not sell your data to third parties.
      </p>
      <h2 className="text-base font-bold text-slate-900">
        3. Data Isolation &amp; Security
      </h2>
      <p>
        Customer data is isolated per tenant using database row-level security,
        encrypted in transit, and backed up regularly.
      </p>
      <h2 className="text-base font-bold text-slate-900">4. Contact</h2>
      <p>
        For privacy requests, write to {SITE_CONFIG.supportEmail}.
      </p>
    </LegalPageShell>
  );
}
