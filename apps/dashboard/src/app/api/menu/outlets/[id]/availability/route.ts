import { proxyGet } from "@/lib/onboarding-proxy";
import type { OutletAvailabilityResponse } from "@/lib/types";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyGet<OutletAvailabilityResponse>(
    `/outlets/${id}/availability`,
    "Unable to load outlet availability."
  );
}
