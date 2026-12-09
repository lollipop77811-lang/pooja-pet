import { beforeEach, describe, expect, it, vi } from "vitest";
import { trackEvent } from "./analytics";
import { buildSignupUrl, captureUtmParams } from "./utm";

describe("UTM capture and signup URL building", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.history.replaceState({}, "", "/");
  });

  it("captures UTM query parameters and builds dashboard signup URL", () => {
    window.history.replaceState(
      {},
      "",
      "/?utm_source=google&utm_medium=cpc&utm_campaign=launch"
    );
    const utm = captureUtmParams();
    expect(utm).toEqual({
      utm_source: "google",
      utm_medium: "cpc",
      utm_campaign: "launch",
    });

    const url = buildSignupUrl("https://app.example.com/", utm);
    expect(url).toBe(
      "https://app.example.com/signup?utm_source=google&utm_medium=cpc&utm_campaign=launch"
    );
  });

  it("falls back to stored UTM parameters after navigation", () => {
    window.sessionStorage.setItem(
      "web_utm_params",
      JSON.stringify({ utm_source: "instagram", utm_campaign: "reel" })
    );
    const utm = captureUtmParams();
    expect(utm.utm_source).toBe("instagram");
    expect(utm.utm_campaign).toBe("reel");
  });

  it("dispatches start trial and book demo events when analytics provider is loaded", () => {
    const plausibleSpy = vi.fn();
    window.plausible = plausibleSpy;
    trackEvent("start trial", { source: "hero" });
    trackEvent("book demo", { outlets: 2 });
    expect(plausibleSpy).toHaveBeenCalledWith("start trial", {
      props: { source: "hero" },
    });
    expect(plausibleSpy).toHaveBeenCalledWith("book demo", {
      props: { outlets: 2 },
    });
  });
});
