import type { Metadata } from "next";
import { LegalPageShell } from "@/components/legal-page-shell";
import { SITE_CONFIG } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "Terms of Service",
  description: `Terms of Service for ${SITE_CONFIG.brandName}.`,
};

export default function TermsPage() {
  return (
    <LegalPageShell title="Terms of Service">
      <p>
        These Terms of Service govern your use of the {SITE_CONFIG.brandName}{" "}
        software-as-a-service platform operated by{" "}
        {SITE_CONFIG.legalEntityName}. By creating an account or using the
        service, you agree to these terms.
      </p>
      <h2 className="text-base font-bold text-slate-900">
        1. Account and Eligibility
      </h2>
      <p>
        You must provide accurate business and contact information when
        registering. You are responsible for keeping your login credentials and
        staff PINs secure.
      </p>
      <h2 className="text-base font-bold text-slate-900">
        2. Subscriptions and Billing
      </h2>
      <p>
        Paid plans are billed per outlet on a monthly or yearly cycle plus
        applicable GST. We offer a 14-day free trial with no setup fee.
      </p>
      <h2 className="text-base font-bold text-slate-900">
        3. Data Ownership &amp; Compliance
      </h2>
      <p>
        You retain ownership of your restaurant, menu, order, inventory, and
        staff records. You are responsible for ensuring your GST configuration
        and tax invoices comply with Indian law.
      </p>
      <h2 className="text-base font-bold text-slate-900">4. Governing Law</h2>
      <p>
        These terms are governed by the laws of India, subject to the
        jurisdiction of courts at [YOUR CITY, STATE].
      </p>
    </LegalPageShell>
  );
}
