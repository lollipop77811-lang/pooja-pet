import type { ReactNode } from "react";
import { SITE_CONFIG } from "@/lib/site-config";

export function LegalPageShell({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6 sm:py-20">
      <div className="mb-6 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-bold uppercase tracking-wide text-amber-900">
        DRAFT - TO BE REVIEWED BY A LAWYER
      </div>
      <h1 className="text-3xl font-extrabold tracking-tight text-slate-900">
        {title}
      </h1>
      <p className="mt-2 text-xs text-slate-500">
        Entity: {SITE_CONFIG.legalEntityName} • Brand: {SITE_CONFIG.brandName}
      </p>
      <div className="mt-8 space-y-5 text-sm leading-relaxed text-slate-700">
        {children}
      </div>
    </div>
  );
}
