import { ImageResponse } from "next/og";
import { SITE_CONFIG } from "@/lib/site-config";

export const size = {
  width: 1200,
  height: 630,
};

export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          height: "100%",
          width: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          backgroundColor: "#0f172a",
          color: "#ffffff",
          padding: "64px",
        }}
      >
        <div style={{ fontSize: 28, fontWeight: 700, color: "#38bdf8" }}>
          {SITE_CONFIG.brandName}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          <div style={{ fontSize: 58, fontWeight: 800, lineHeight: 1.15 }}>
            Billing, menu, inventory &amp; staff in one app
          </div>
          <div style={{ fontSize: 28, color: "#cbd5e1" }}>
            Built for Indian cloud kitchens, restaurants, and multi-outlet brands.
          </div>
        </div>
        <div style={{ fontSize: 22, color: "#94a3b8" }}>
          14-day free trial • GST-ready • No setup fee
        </div>
      </div>
    ),
    size
  );
}
