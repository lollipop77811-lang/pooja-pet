import { proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { SalesChannelRecord } from "@/lib/types";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyJsonMutation<SalesChannelRecord>(
    request,
    `/sales-channels/${id}`,
    "PATCH",
    "Could not update sales channel."
  );
}
