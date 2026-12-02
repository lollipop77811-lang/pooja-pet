import { proxyGet, proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { SalesChannelRecord } from "@/lib/types";

export async function GET() {
  return proxyGet<SalesChannelRecord[]>(
    "/sales-channels",
    "Unable to load sales channels."
  );
}

export async function POST(request: Request) {
  return proxyJsonMutation<SalesChannelRecord>(
    request,
    "/sales-channels",
    "POST",
    "Could not create sales channel."
  );
}
