import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { TrialCtaLink } from "@/components/trial-cta-link";
import { SITE_CONFIG } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "Cloud Kitchen Software",
  description:
    "Manage multiple delivery brands, channel pricing, kitchen display screens, and recipe inventory from one cloud kitchen system.",
};

const HIGHLIGHTS = [
  "Channel-specific pricing for Dine-in, Takeaway, Zomato, Swiggy, and Direct orders.",
  "Instant out-of-stock toggles per outlet so you never accept orders for unavailable items.",
  "Kitchen Display System (KDS) with station routing and prep-time visibility.",
  "Automatic ingredient deduction from recipes and weighted-average food cost tracking.",
  "Central menu management with per-outlet reporting and day-close cash reconciliation.",
  "Staff PIN clock-in and monthly salary sheets built in.",
] as const;

export default function CloudKitchensPage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-14 sm:px-6 sm:py-20">
      <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
        For Cloud Kitchens
      </p>
      <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
        Built for fast-moving delivery kitchens
      </h1>
      <p className="mt-4 max-w-2xl text-base leading-relaxed text-slate-600">
        Keep every kitchen station moving, track exact ingredient usage per
        order, and compare outlet margins without chasing spreadsheets.{" "}
        {SITE_CONFIG.brandName} gives cloud kitchen owners full control across
        every location.
      </p>

      <div className="mt-8 flex flex-wrap gap-3">
        <TrialCtaLink
          source="cloud-kitchens"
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
            <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" />
            <p className="text-sm leading-relaxed text-slate-700">{item}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
