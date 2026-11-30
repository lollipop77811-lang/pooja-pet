import { proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { OutletRecord } from "@/lib/types";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyJsonMutation<OutletRecord>(
    request,
    `/outlets/${id}`,
    "PATCH",
    "Could not update outlet."
  );
}
