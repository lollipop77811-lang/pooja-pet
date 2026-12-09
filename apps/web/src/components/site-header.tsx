import Link from "next/link";
import { Menu } from "lucide-react";
import { SITE_CONFIG } from "@/lib/site-config";
import { TrialCtaLink } from "./trial-cta-link";

const NAV_LINKS = [
  { href: "/cloud-kitchens", label: "Cloud Kitchens" },
  { href: "/restaurants", label: "Restaurants" },
  { href: "/pricing", label: "Pricing" },
  { href: "/about", label: "About" },
  { href: "/contact", label: "Contact" },
] as const;

export function SiteHeader() {
  const loginUrl = `${SITE_CONFIG.dashboardUrl.replace(/\/+$/, "")}/login`;

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link
          href="/"
          className="text-lg font-bold tracking-tight text-slate-900"
        >
          {SITE_CONFIG.brandName}
        </Link>

        <nav
          aria-label="Main navigation"
          className="hidden items-center gap-6 md:flex"
        >
          {NAV_LINKS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="text-sm font-medium text-slate-600 transition-colors hover:text-slate-900"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="hidden items-center gap-3 md:flex">
          <a
            href={loginUrl}
            className="rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900"
          >
            Log in
          </a>
          <Link
            href="/demo"
            className="rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            Book a demo
          </Link>
          <TrialCtaLink
            source="header"
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Start free trial
          </TrialCtaLink>
        </div>

        <details className="relative md:hidden">
          <summary
            aria-label="Toggle menu"
            className="flex cursor-pointer list-none items-center justify-center rounded-lg border border-slate-200 p-2 text-slate-700"
          >
            <Menu className="size-5" />
          </summary>
          <div className="absolute right-0 mt-2 w-64 rounded-xl border border-slate-200 bg-white p-3 shadow-lg">
            <nav className="flex flex-col gap-1">
              {NAV_LINKS.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                >
                  {item.label}
                </Link>
              ))}
              <hr className="my-2 border-slate-200" />
              <a
                href={loginUrl}
                className="rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
              >
                Log in
              </a>
              <Link
                href="/demo"
                className="rounded-lg border border-slate-300 px-3 py-2 text-center text-sm font-medium text-slate-800"
              >
                Book a demo
              </Link>
              <TrialCtaLink
                source="mobile-header"
                className="mt-1 rounded-lg bg-slate-900 px-3 py-2 text-center text-sm font-semibold text-white"
              >
                Start free trial
              </TrialCtaLink>
            </nav>
          </div>
        </details>
      </div>
    </header>
  );
}
