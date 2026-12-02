import { proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { AddonGroupRecord } from "@/lib/types";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyJsonMutation<AddonGroupRecord>(
    request,
    `/addon-groups/${id}`,
    "PATCH",
    "Could not update add-on group."
  );
}
