import type { MetadataRoute } from "next";
import { SITE_CONFIG } from "@/lib/site-config";

const ROUTES = [
  "/",
  "/cloud-kitchens",
  "/restaurants",
  "/pricing",
  "/demo",
  "/about",
  "/contact",
  "/terms",
  "/privacy",
  "/refund-policy",
  "/cancellation-policy",
  "/shipping-policy",
];

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = SITE_CONFIG.siteUrl.replace(/\/+$/, "");
  const now = new Date();

  return ROUTES.map((route) => ({
    url: `${baseUrl}${route}`,
    lastModified: now,
    changeFrequency: route === "/pricing" ? "weekly" : "monthly",
    priority: route === "/" ? 1 : route === "/pricing" ? 0.9 : 0.7,
  }));
}
