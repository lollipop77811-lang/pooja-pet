export interface UtmFields {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_term?: string;
  utm_content?: string;
}

const UTM_KEYS: Array<keyof UtmFields> = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
];

const UTM_STORAGE_KEY = "web_utm_params";

export function captureUtmParams(): UtmFields {
  if (typeof window === "undefined") {
    return {};
  }
  const params = new URLSearchParams(window.location.search);
  const fromUrl: UtmFields = {};
  let hasUrlUtm = false;

  for (const key of UTM_KEYS) {
    const value = params.get(key)?.trim();
    if (value) {
      fromUrl[key] = value;
      hasUrlUtm = true;
    }
  }

  if (hasUrlUtm) {
    try {
      window.sessionStorage.setItem(UTM_STORAGE_KEY, JSON.stringify(fromUrl));
    } catch {
      // Ignore storage errors in restricted browsers.
    }
    return fromUrl;
  }

  return getStoredUtmParams();
}

export function getStoredUtmParams(): UtmFields {
  if (typeof window === "undefined") {
    return {};
  }
  try {
    const raw = window.sessionStorage.getItem(UTM_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    return JSON.parse(raw) as UtmFields;
  } catch {
    return {};
  }
}

export function buildSignupUrl(dashboardUrl: string, utm: UtmFields): string {
  const base = `${dashboardUrl.replace(/\/+$/, "")}/signup`;
  const search = new URLSearchParams();
  for (const key of UTM_KEYS) {
    const value = utm[key]?.trim();
    if (value) {
      search.set(key, value);
    }
  }
  const query = search.toString();
  return query ? `${base}?${query}` : base;
}
