import type { Metadata } from "next";
import { DemoForm } from "@/components/demo-form";
import { SITE_CONFIG } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "Book a Demo",
  description: `Schedule a 15-minute live walkthrough of ${SITE_CONFIG.brandName} for your cloud kitchen or restaurant.`,
};

export default function DemoPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6 sm:py-20">
      <div className="mb-8">
        <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
          Book a 15-minute live demo
        </h1>
        <p className="mt-3 text-base text-slate-600">
          Tell us a bit about your kitchen or restaurant. We will show you
          billing, kitchen display, inventory, and staff salary setup live.
        </p>
      </div>

      <DemoForm />
    </div>
  );
}
