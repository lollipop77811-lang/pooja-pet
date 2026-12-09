"use client";

import type { MouseEvent, ReactNode } from "react";
import { trackEvent } from "@/lib/analytics";
import { SITE_CONFIG } from "@/lib/site-config";
import { buildSignupUrl, captureUtmParams } from "@/lib/utm";

interface TrialCtaLinkProps {
  children: ReactNode;
  className?: string;
  source?: string;
}

export function TrialCtaLink({
  children,
  className,
  source = "cta",
}: TrialCtaLinkProps) {
  const defaultHref = buildSignupUrl(SITE_CONFIG.dashboardUrl, {});

  function syncHref(element: HTMLAnchorElement) {
    element.href = buildSignupUrl(SITE_CONFIG.dashboardUrl, captureUtmParams());
  }

  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    syncHref(event.currentTarget);
    trackEvent("start trial", { source });
  }

  return (
    <a
      href={defaultHref}
      onMouseEnter={(e) => syncHref(e.currentTarget)}
      onFocus={(e) => syncHref(e.currentTarget)}
      onClick={handleClick}
      className={className}
    >
      {children}
    </a>
  );
}
