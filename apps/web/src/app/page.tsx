import type { Metadata } from "next";
import Link from "next/link";
import {
  CheckCircle2,
  ChefHat,
  Clock,
  CreditCard,
  Package,
  Receipt,
  Users,
} from "lucide-react";
import { TrialCtaLink } from "@/components/trial-cta-link";
import { SITE_CONFIG } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "Billing, Menu, Inventory & Staff in One App",
  description:
    "Run your cloud kitchen or restaurant with fast GST billing, kitchen display, recipe inventory, and staff attendance & salary in one simple app.",
};

const FEATURES = [
  {
    icon: Receipt,
    title: "Fast GST billing & KOT",
    description:
      "Punch orders in seconds, split bills by kitchen station, and print GST tax invoices or Bills of Supply even when internet drops.",
  },
  {
    icon: ChefHat,
    title: "One menu, every channel",
    description:
      "Manage dine-in, takeaway, Zomato, and Swiggy prices from one menu. Mark items out of stock per outlet in one tap.",
  },
  {
    icon: Package,
    title: "Recipe & stock control",
    description:
      "Every bill deducts ingredients automatically based on your recipes. Spot wastage, track purchases, and get daily low-stock alerts.",
  },
  {
    icon: Users,
    title: "Staff attendance & salary",
    description:
      "Staff clock in with a 4-digit PIN on the POS. Review monthly attendance and generate salary sheets without spreadsheet errors.",
  },
] as const;

const STEPS = [
  {
    step: "1",
    title: "Sign up with your phone",
    description:
      "Start your 14-day free trial in under 2 minutes. No credit card or setup fee required.",
  },
  {
    step: "2",
    title: "Add your outlet & menu",
    description:
      "Upload your menu from Excel or add items directly. Connect your thermal printer or kitchen screen.",
  },
  {
    step: "3",
    title: "Start billing & tracking",
    description:
      "Take orders on the POS, watch live kitchen tickets, and check daily profit and stock from your phone.",
  },
] as const;

const FAQS = [
  {
    q: "Do I need expensive hardware to start?",
    a: `No. ${SITE_CONFIG.brandName} runs on any existing Windows PC, tablet, or Android browser, and works with standard 80mm thermal printers.`,
  },
  {
    q: "What happens if the internet goes down during rush hour?",
    a: "The POS keeps taking orders and printing bills offline, then syncs automatically once your internet is back.",
  },
  {
    q: "Can I manage multiple cloud kitchens or outlets?",
    a: "Yes. You can update one central menu across outlets, while keeping separate prices, stock, and staff rosters for each kitchen.",
  },
  {
    q: "Are there any setup fees or long-term lock-ins?",
    a: "No setup fees. Start with a 14-day free trial and pay monthly or yearly per outlet as you grow.",
  },
] as const;

export default function HomePage() {
  return (
    <div>
      {/* Hero */}
      <section className="border-b border-slate-200 bg-gradient-to-b from-slate-50 to-white">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
          <div className="mx-auto max-w-3xl text-center">
            <p className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3.5 py-1 text-xs font-semibold text-slate-700">
              <Clock className="size-3.5 text-emerald-600" />
              14-day free trial • No setup fee • GST ready
            </p>
            <h1 className="mt-6 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-5xl">
              Billing, menu, inventory and staff in one app for cloud kitchens
              and restaurants
            </h1>
            <p className="mt-5 text-base leading-relaxed text-slate-600 sm:text-lg">
              Stop juggling separate billing software, stock registers, and
              attendance sheets. {SITE_CONFIG.brandName} gives Indian food
              businesses one fast system from order to day close.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <TrialCtaLink
                source="hero"
                className="w-full rounded-xl bg-slate-900 px-6 py-3.5 text-center text-base font-semibold text-white shadow-sm hover:bg-slate-800 sm:w-auto"
              >
                Start free trial
              </TrialCtaLink>
              <Link
                href="/demo"
                className="w-full rounded-xl border border-slate-300 bg-white px-6 py-3.5 text-center text-base font-semibold text-slate-900 hover:bg-slate-50 sm:w-auto"
              >
                Book a demo
              </Link>
            </div>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="size-4 text-emerald-600" />
                Works offline on POS
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="size-4 text-emerald-600" />
                Regular &amp; Composition GST
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="size-4 text-emerald-600" />
                Made for Indian kitchens
              </span>
            </div>
          </div>

          {/* Screenshot placeholder */}
          <div className="mt-14 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
            <div className="flex aspect-[16/9] w-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
              <p className="text-sm font-semibold text-slate-700">
                [SCREENSHOT PLACEHOLDER — POS Billing &amp; Live Kitchen View]
              </p>
              <p className="mt-1 max-w-md text-xs text-slate-500">
                Replace with a 1280×720 screenshot of your POS order screen and
                dashboard sales summary.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Audience split */}
      <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
        <div className="grid gap-6 md:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
            <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
              Cloud Kitchens
            </p>
            <h2 className="mt-2 text-xl font-bold text-slate-900">
              Built for high-volume delivery brands
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Manage channel-wise pricing, dispatch orders with Kitchen Display
              screens, and control food cost across every kitchen.
            </p>
            <Link
              href="/cloud-kitchens"
              className="mt-4 inline-block text-sm font-semibold text-slate-900 underline underline-offset-4"
            >
              See cloud kitchen features →
            </Link>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
            <p className="text-xs font-semibold uppercase tracking-wider text-sky-700">
              Restaurants &amp; Cafes
            </p>
            <h2 className="mt-2 text-xl font-bold text-slate-900">
              Built for fast table service &amp; takeaway
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Manage tables and floors, route KOTs by kitchen station, handle
              split payments, and track staff shifts with ease.
            </p>
            <Link
              href="/restaurants"
              className="mt-4 inline-block text-sm font-semibold text-slate-900 underline underline-offset-4"
            >
              See restaurant features →
            </Link>
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="border-y border-slate-200 bg-slate-50 py-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="max-w-2xl">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Everything you need to run daily operations
            </h2>
            <p className="mt-2 text-sm text-slate-600 sm:text-base">
              Designed in plain English so your cashiers, kitchen staff, and
              managers learn it in minutes.
            </p>
          </div>

          <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <div
                  key={feature.title}
                  className="rounded-2xl border border-slate-200 bg-white p-6"
                >
                  <div className="inline-flex rounded-xl bg-slate-100 p-2.5 text-slate-900">
                    <Icon className="size-5" />
                  </div>
                  <h3 className="mt-4 text-base font-semibold text-slate-900">
                    {feature.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">
                    {feature.description}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3 Steps */}
      <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <div className="text-center">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            How it works in 3 simple steps
          </h2>
        </div>

        <div className="mt-10 grid gap-6 md:grid-cols-3">
          {STEPS.map((item) => (
            <div
              key={item.step}
              className="rounded-2xl border border-slate-200 bg-white p-6"
            >
              <span className="inline-flex size-8 items-center justify-center rounded-full bg-slate-900 text-sm font-bold text-white">
                {item.step}
              </span>
              <h3 className="mt-4 text-lg font-semibold text-slate-900">
                {item.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                {item.description}
              </p>
            </div>
          ))}
        </div>

        {/* Secondary Screenshot Placeholders */}
        <div className="mt-12 grid gap-6 md:grid-cols-2">
          <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
            <p className="text-sm font-semibold text-slate-700">
              [SCREENSHOT PLACEHOLDER — Inventory &amp; Recipe Costing]
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Add screenshot of stock balance, purchase entry, and low-stock
              alerts.
            </p>
          </div>
          <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
            <p className="text-sm font-semibold text-slate-700">
              [SCREENSHOT PLACEHOLDER — Staff Attendance &amp; Salary Sheet]
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Add screenshot of monthly attendance grid and payslip PDF export.
            </p>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="border-t border-slate-200 bg-slate-50 py-16">
        <div className="mx-auto max-w-4xl px-4 sm:px-6">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Frequently asked questions
          </h2>
          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            {FAQS.map((faq) => (
              <div
                key={faq.q}
                className="rounded-xl border border-slate-200 bg-white p-5"
              >
                <h3 className="text-sm font-semibold text-slate-900">{faq.q}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  {faq.a}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Bottom CTA */}
      <section className="bg-slate-900 py-14 text-white">
        <div className="mx-auto flex max-w-5xl flex-col items-center justify-between gap-6 px-4 text-center sm:px-6 md:flex-row md:text-left">
          <div>
            <h2 className="text-2xl font-bold">
              Ready to simplify your kitchen operations?
            </h2>
            <p className="mt-1 text-sm text-slate-300">
              Start your 14-day free trial today or book a 15-minute live demo
              with our team.
            </p>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <TrialCtaLink
              source="bottom-cta"
              className="rounded-xl bg-white px-5 py-3 text-center text-sm font-semibold text-slate-900 hover:bg-slate-100"
            >
              Start free trial
            </TrialCtaLink>
            <Link
              href="/demo"
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-600 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800"
            >
              <CreditCard className="size-4" />
              Book a demo
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
