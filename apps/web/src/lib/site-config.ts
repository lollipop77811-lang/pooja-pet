export const SITE_CONFIG = {
  brandName: process.env.NEXT_PUBLIC_BRAND_NAME || "[YOUR BRAND NAME]",
  legalEntityName:
    process.env.NEXT_PUBLIC_LEGAL_ENTITY_NAME || "[YOUR LEGAL COMPANY NAME]",
  tagline:
    "Billing, menu, inventory and staff in one app for cloud kitchens and restaurants.",
  siteUrl: process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3003",
  dashboardUrl:
    process.env.NEXT_PUBLIC_DASHBOARD_URL || "http://localhost:3001",
  apiUrl:
    process.env.API_BASE_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    "http://localhost:3000",
  supportEmail:
    process.env.NEXT_PUBLIC_SUPPORT_EMAIL || "support@[yourdomain].com",
  salesEmail: process.env.NEXT_PUBLIC_SALES_EMAIL || "sales@[yourdomain].com",
  supportPhone: process.env.NEXT_PUBLIC_SUPPORT_PHONE || "+91 98XXX XXXXX",
  supportWhatsapp:
    process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP || "9198XXXXXXXX",
  officeAddress:
    process.env.NEXT_PUBLIC_OFFICE_ADDRESS ||
    "[YOUR OFFICE ADDRESS, CITY, STATE, PINCODE, INDIA]",
  analyticsProvider: (
    process.env.NEXT_PUBLIC_ANALYTICS_PROVIDER || "none"
  ).toLowerCase(),
  analyticsDomain: process.env.NEXT_PUBLIC_ANALYTICS_DOMAIN || "",
  analyticsSrc: process.env.NEXT_PUBLIC_ANALYTICS_SRC || "",
  analyticsWebsiteId: process.env.NEXT_PUBLIC_ANALYTICS_WEBSITE_ID || "",
} as const;
