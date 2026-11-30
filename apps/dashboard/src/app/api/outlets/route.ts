import { proxyGet, proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { OutletRecord } from "@/lib/types";

export async function GET() {
  return proxyGet<OutletRecord[]>("/outlets", "Unable to load outlets.");
}

export async function POST(request: Request) {
  return proxyJsonMutation<OutletRecord>(
    request,
    "/outlets",
    "POST",
    "Could not create outlet."
  );
}
