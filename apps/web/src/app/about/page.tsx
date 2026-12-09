import type { Metadata } from "next";
import Link from "next/link";
import { TrialCtaLink } from "@/components/trial-cta-link";
import { SITE_CONFIG } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "About Us",
  description: `Why we built ${SITE_CONFIG.brandName} for Indian cloud kitchens and restaurants.`,
};

export default function AboutPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6 sm:py-20">
      <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
        Built for Indian kitchen operators
      </h1>
      <div className="mt-6 space-y-5 text-base leading-relaxed text-slate-700">
        <p>
          Running a restaurant or cloud kitchen in India is hard enough without
          fighting four separate tools for POS billing, kitchen tickets,
          ingredient stock, and staff attendance.
        </p>
        <p>
          We built <strong>{SITE_CONFIG.brandName}</strong> (operated by{" "}
          <strong>{SITE_CONFIG.legalEntityName}</strong>) so owners and managers
          have one reliable system in plain English — from taking orders during
          dinner rush to closing the cash drawer and calculating monthly staff
          salaries.
        </p>
        <p>
          Every feature is designed for real Indian kitchen workflows: GST
          compliance (Regular, Composition, and Unregistered), offline billing
          when internet drops, weighted-average food cost tracking, and simple
          per-outlet pricing.
        </p>
      </div>

      <div className="mt-10 flex flex-wrap gap-3">
        <TrialCtaLink
          source="about"
          className="rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800"
        >
          Start free trial
        </TrialCtaLink>
        <Link
          href="/contact"
          className="rounded-xl border border-slate-300 px-5 py-3 text-sm font-semibold text-slate-900 hover:bg-slate-50"
        >
          Contact our team
        </Link>
      </div>
    </div>
  );
}
