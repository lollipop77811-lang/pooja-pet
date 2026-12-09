import type { Metadata } from "next";
import {
  PricingView,
  type PublicPlanItem,
} from "@/components/pricing-view";
import { SITE_CONFIG } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "Pricing",
  description:
    "Simple per-outlet pricing for cloud kitchens and restaurants. 14-day free trial, no setup fee, monthly or yearly billing (+ GST).",
};

const FALLBACK_PLANS: PublicPlanItem[] = [
  {
    id: "trial",
    code: "trial",
    name: "14-Day Free Trial",
    pricePerOutletPaise: 0,
    priceMonthlyPaise: 0,
    billingPeriod: "MONTHLY",
    maxOutlets: 1,
    maxUsersPerOutlet: 10,
    maxUsers: 10,
    modules: ["orders", "reports", "kds", "inventory", "payroll", "multiOutlet"],
    sortOrder: 0,
  },
  {
    id: "starter",
    code: "starter",
    name: "Starter",
    pricePerOutletPaise: 99900,
    priceMonthlyPaise: 99900,
    billingPeriod: "MONTHLY",
    maxOutlets: 1,
    maxUsersPerOutlet: 10,
    maxUsers: 10,
    modules: ["orders", "reports", "kds"],
    sortOrder: 1,
  },
  {
    id: "growth",
    code: "growth",
    name: "Growth",
    pricePerOutletPaise: 199900,
    priceMonthlyPaise: 199900,
    billingPeriod: "MONTHLY",
    maxOutlets: 10,
    maxUsersPerOutlet: 30,
    maxUsers: 300,
    modules: ["orders", "reports", "kds", "inventory", "payroll", "multiOutlet"],
    sortOrder: 2,
  },
];

async function fetchPublicPlans(): Promise<{
  trialDays: number;
  plans: PublicPlanItem[];
}> {
  try {
    const res = await fetch(`${SITE_CONFIG.apiUrl}/plans/public`, {
      next: { revalidate: 300 },
    });
    if (!res.ok) {
      return { trialDays: 14, plans: FALLBACK_PLANS };
    }
    const data = (await res.json()) as {
      trialDays?: number;
      plans?: PublicPlanItem[];
    };
    if (!Array.isArray(data.plans) || data.plans.length === 0) {
      return { trialDays: 14, plans: FALLBACK_PLANS };
    }
    return {
      trialDays: data.trialDays ?? 14,
      plans: data.plans,
    };
  } catch {
    return { trialDays: 14, plans: FALLBACK_PLANS };
  }
}

export default async function PricingPage() {
  const { trialDays, plans } = await fetchPublicPlans();

  return (
    <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
      <div className="mx-auto max-w-2xl text-center">
        <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
          Simple, transparent pricing per outlet
        </h1>
        <p className="mt-3 text-base text-slate-600">
          Start with a {trialDays}-day free trial with full features. No setup
          fee. Prices shown below are exclusive of GST (+ GST).
        </p>
      </div>

      <div className="mt-12">
        <PricingView plans={plans} trialDays={trialDays} />
      </div>
    </div>
  );
}
