export type AnalyticsEventName = "start trial" | "book demo";

declare global {
  interface Window {
    plausible?: (
      eventName: string,
      options?: { props?: Record<string, string | number> }
    ) => void;
    umami?: {
      track: (
        eventName: string,
        props?: Record<string, string | number>
      ) => void;
    };
  }
}

export function trackEvent(
  eventName: AnalyticsEventName,
  props?: Record<string, string | number>
): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    if (typeof window.plausible === "function") {
      window.plausible(eventName, props ? { props } : undefined);
    }
    if (typeof window.umami?.track === "function") {
      window.umami.track(eventName, props);
    }
  } catch {
    // Analytics must never break navigation or form submission.
  }
}
