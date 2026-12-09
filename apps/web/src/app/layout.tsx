import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AnalyticsScript } from "@/components/analytics-script";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { UtmCapture } from "@/components/utm-capture";
import { SITE_CONFIG } from "@/lib/site-config";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_CONFIG.siteUrl),
  title: {
    default: `${SITE_CONFIG.brandName} — Restaurant & Cloud Kitchen POS, Inventory & Staff`,
    template: `%s | ${SITE_CONFIG.brandName}`,
  },
  description: SITE_CONFIG.tagline,
  openGraph: {
    type: "website",
    locale: "en_IN",
    url: SITE_CONFIG.siteUrl,
    siteName: SITE_CONFIG.brandName,
    title: `${SITE_CONFIG.brandName} — Restaurant & Cloud Kitchen Software`,
    description: SITE_CONFIG.tagline,
  },
  twitter: {
    card: "summary_large_image",
    title: `${SITE_CONFIG.brandName} — Restaurant & Cloud Kitchen Software`,
    description: SITE_CONFIG.tagline,
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const organizationJsonLd = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: SITE_CONFIG.brandName,
    legalName: SITE_CONFIG.legalEntityName,
    url: SITE_CONFIG.siteUrl,
    email: SITE_CONFIG.supportEmail,
    telephone: SITE_CONFIG.supportPhone,
  };

  const productJsonLd = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: SITE_CONFIG.brandName,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web, Android, Windows",
    description: SITE_CONFIG.tagline,
    offers: {
      "@type": "Offer",
      priceCurrency: "INR",
      price: "0",
      description: "14-day free trial, no setup fee.",
    },
  };

  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col bg-white text-slate-900">
        <AnalyticsScript />
        <UtmCapture />
        <SiteHeader />
        <main className="flex-1">{children}</main>
        <SiteFooter />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify([organizationJsonLd, productJsonLd]),
          }}
        />
      </body>
    </html>
  );
}
