import { proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { StaffMemberRecord } from "@/lib/types";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyJsonMutation<StaffMemberRecord>(
    request,
    `/staff/${id}`,
    "PATCH",
    "Could not update staff member."
  );
}
