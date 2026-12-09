import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { TrialCtaLink } from "@/components/trial-cta-link";
import { SITE_CONFIG } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "Restaurant & Cafe POS Software",
  description:
    "Table management, KOT printing by kitchen station, GST billing, offline POS, and staff shifts for Indian restaurants and cafes.",
};

const HIGHLIGHTS = [
  "Floor and table view so captains and cashiers see occupied, billed, and free tables at a glance.",
  "Automatic KOT routing to Bar, Tandoor, Chinese, or Main Kitchen printers and KDS screens.",
  "Fast GST billing (Regular CGST/SGST, Composition, or Unregistered Bill of Supply) with split payments.",
  "Manager PIN approval for voids, high discounts, and bill cancellations — every action audit-logged.",
  "Works offline when Wi-Fi drops and syncs automatically when back online.",
  "End-of-day cash drawer reconciliation, shift rosters, and payroll in the same dashboard.",
] as const;

export default function RestaurantsPage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-14 sm:px-6 sm:py-20">
      <p className="text-xs font-semibold uppercase tracking-wider text-sky-700">
        For Restaurants &amp; Cafes
      </p>
      <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
        Smooth dining rooms and zero billing bottlenecks
      </h1>
      <p className="mt-4 max-w-2xl text-base leading-relaxed text-slate-600">
        From the first KOT to the final cash count at night,{" "}
        {SITE_CONFIG.brandName} keeps your floor staff fast, your kitchen
        organised, and your accounts clean.
      </p>

      <div className="mt-8 flex flex-wrap gap-3">
        <TrialCtaLink
          source="restaurants"
          className="rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800"
        >
          Start free trial
        </TrialCtaLink>
        <Link
          href="/demo"
          className="rounded-xl border border-slate-300 px-5 py-3 text-sm font-semibold text-slate-900 hover:bg-slate-50"
        >
          Book a demo
        </Link>
      </div>

      <div className="mt-12 grid gap-4 sm:grid-cols-2">
        {HIGHLIGHTS.map((item) => (
          <div
            key={item}
            className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-5"
          >
            <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-sky-600" />
            <p className="text-sm leading-relaxed text-slate-700">{item}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
