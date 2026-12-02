import { proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { TaxRuleRecord } from "@/lib/types";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyJsonMutation<TaxRuleRecord>(
    request,
    `/tax-rules/${id}`,
    "PATCH",
    "Could not update tax rule."
  );
}
