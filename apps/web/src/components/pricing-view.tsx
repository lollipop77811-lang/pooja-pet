"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, Minus } from "lucide-react";
import { TrialCtaLink } from "@/components/trial-cta-link";

export interface PublicPlanItem {
  id: string;
  code: string;
  name: string;
  pricePerOutletPaise: number;
  priceMonthlyPaise: number;
  billingPeriod: "MONTHLY" | "YEARLY";
  maxOutlets: number;
  maxUsersPerOutlet: number;
  maxUsers: number;
  modules: unknown;
  sortOrder: number;
}

const MODULE_LABELS: Array<{ key: string; label: string }> = [
  { key: "orders", label: "POS Billing, KOT & GST Invoices" },
  { key: "reports", label: "Sales Reports & Day Close" },
  { key: "kds", label: "Kitchen Display System (KDS)" },
  { key: "inventory", label: "Recipes & Stock Inventory" },
  { key: "payroll", label: "Staff Attendance & Salary" },
  { key: "multiOutlet", label: "Multi-Outlet Management" },
];

function formatRupees(paise: number): string {
  const rupees = Math.round(paise / 100);
  return `₹${rupees.toLocaleString("en-IN")}`;
}

function getModulesList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item));
  }
  return [];
}

export function PricingView({
  plans,
  trialDays,
}: {
  plans: PublicPlanItem[];
  trialDays: number;
}) {
  const [period, setPeriod] = useState<"MONTHLY" | "YEARLY">("MONTHLY");

  const matchingPlans = plans.filter((p) => p.billingPeriod === period);
  const displayPlans = matchingPlans.length > 0 ? matchingPlans : plans;

  return (
    <div className="space-y-12">
      {/* Billing period toggle */}
      <div className="flex flex-col items-center justify-center gap-3">
        <div
          role="group"
          aria-label="Billing period"
          className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1"
        >
          <button
            type="button"
            onClick={() => setPeriod("MONTHLY")}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
              period === "MONTHLY"
                ? "bg-white text-slate-900 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setPeriod("YEARLY")}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
              period === "YEARLY"
                ? "bg-white text-slate-900 shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Yearly
          </button>
        </div>
        <p className="text-xs text-slate-600">
          {trialDays}-day free trial • No setup fee • All prices exclude 18% GST
          (+ GST)
        </p>
      </div>

      {/* Plan cards */}
      <div className="grid gap-6 md:grid-cols-3">
        {displayPlans.map((plan) => {
          const modules = getModulesList(plan.modules);
          const isTrial = plan.code.toLowerCase() === "trial";
          const pricePaise =
            plan.pricePerOutletPaise > 0
              ? plan.pricePerOutletPaise
              : plan.priceMonthlyPaise;

          return (
            <div
              key={plan.id}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
            >
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  {plan.name}
                </h2>
                <div className="mt-4 flex items-baseline gap-1.5">
                  <span className="text-3xl font-extrabold text-slate-900">
                    {isTrial ? "Free" : formatRupees(pricePaise)}
                  </span>
                  {!isTrial ? (
                    <span className="text-sm text-slate-600">
                      / outlet / {plan.billingPeriod === "YEARLY" ? "year" : "month"} + GST
                    </span>
                  ) : (
                    <span className="text-sm text-slate-600">
                      for {trialDays} days
                    </span>
                  )}
                </div>

                <p className="mt-2 text-xs text-slate-600">
                  Up to {plan.maxOutlets}{" "}
                  {plan.maxOutlets === 1 ? "outlet" : "outlets"} •{" "}
                  {plan.maxUsersPerOutlet} staff per outlet
                </p>

                <ul className="mt-6 space-y-2.5 text-sm text-slate-700">
                  {MODULE_LABELS.map((mod) => {
                    const included = modules.includes(mod.key);
                    return (
                      <li
                        key={mod.key}
                        className={`flex items-center gap-2 ${
                          included ? "text-slate-800" : "text-slate-400"
                        }`}
                      >
                        {included ? (
                          <Check className="size-4 shrink-0 text-emerald-600" />
                        ) : (
                          <Minus className="size-4 shrink-0 text-slate-300" />
                        )}
                        <span>{mod.label}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div className="mt-8 space-y-2">
                <TrialCtaLink
                  source={`pricing-${plan.code}`}
                  className="block w-full rounded-xl bg-slate-900 px-4 py-2.5 text-center text-sm font-semibold text-white hover:bg-slate-800"
                >
                  Start {trialDays}-day free trial
                </TrialCtaLink>
                <Link
                  href="/demo"
                  className="block w-full rounded-xl border border-slate-200 px-4 py-2 text-center text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Book a demo
                </Link>
              </div>
            </div>
          );
        })}
      </div>

      {/* Comparison table */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-600">
            <tr>
              <th className="px-4 py-3">Feature / Limit</th>
              {displayPlans.map((plan) => (
                <th key={plan.id} className="px-4 py-3">
                  {plan.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            <tr>
              <td className="px-4 py-3 font-medium text-slate-900">
                Price per outlet
              </td>
              {displayPlans.map((plan) => {
                const pricePaise =
                  plan.pricePerOutletPaise > 0
                    ? plan.pricePerOutletPaise
                    : plan.priceMonthlyPaise;
                return (
                  <td key={plan.id} className="px-4 py-3 text-slate-700">
                    {plan.code.toLowerCase() === "trial"
                      ? `Free (${trialDays} days)`
                      : `${formatRupees(pricePaise)} + GST`}
                  </td>
                );
              })}
            </tr>
            <tr>
              <td className="px-4 py-3 font-medium text-slate-900">
                Max outlets
              </td>
              {displayPlans.map((plan) => (
                <td key={plan.id} className="px-4 py-3 text-slate-700">
                  {plan.maxOutlets}
                </td>
              ))}
            </tr>
            <tr>
              <td className="px-4 py-3 font-medium text-slate-900">
                Staff per outlet
              </td>
              {displayPlans.map((plan) => (
                <td key={plan.id} className="px-4 py-3 text-slate-700">
                  {plan.maxUsersPerOutlet}
                </td>
              ))}
            </tr>
            <tr>
              <td className="px-4 py-3 font-medium text-slate-900">
                Setup fee
              </td>
              {displayPlans.map((plan) => (
                <td key={plan.id} className="px-4 py-3 text-slate-700">
                  ₹0 (No setup fee)
                </td>
              ))}
            </tr>
            {MODULE_LABELS.map((mod) => (
              <tr key={mod.key}>
                <td className="px-4 py-3 font-medium text-slate-900">
                  {mod.label}
                </td>
                {displayPlans.map((plan) => {
                  const included = getModulesList(plan.modules).includes(
                    mod.key
                  );
                  return (
                    <td key={plan.id} className="px-4 py-3">
                      {included ? (
                        <span className="font-semibold text-emerald-700">
                          Included
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
