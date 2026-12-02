import { proxyGet, proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { TaxRuleRecord } from "@/lib/types";

export async function GET() {
  return proxyGet<TaxRuleRecord[]>("/tax-rules", "Unable to load tax rules.");
}

export async function POST(request: Request) {
  return proxyJsonMutation<TaxRuleRecord>(
    request,
    "/tax-rules",
    "POST",
    "Could not create tax rule."
  );
}
