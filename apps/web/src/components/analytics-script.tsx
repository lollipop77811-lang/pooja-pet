import Script from "next/script";
import { SITE_CONFIG } from "@/lib/site-config";

export function AnalyticsScript() {
  const provider = SITE_CONFIG.analyticsProvider;

  if (provider === "plausible" && SITE_CONFIG.analyticsDomain) {
    const src =
      SITE_CONFIG.analyticsSrc || "https://plausible.io/js/script.js";
    return (
      <Script
        defer
        data-domain={SITE_CONFIG.analyticsDomain}
        src={src}
        strategy="afterInteractive"
      />
    );
  }

  if (
    provider === "umami" &&
    SITE_CONFIG.analyticsSrc &&
    SITE_CONFIG.analyticsWebsiteId
  ) {
    return (
      <Script
        defer
        src={SITE_CONFIG.analyticsSrc}
        data-website-id={SITE_CONFIG.analyticsWebsiteId}
        strategy="afterInteractive"
      />
    );
  }

  return null;
}
