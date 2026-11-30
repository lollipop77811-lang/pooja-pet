import { proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { StaffMemberRecord } from "@/lib/types";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyJsonMutation<StaffMemberRecord>(
    null,
    `/staff/${id}/archive`,
    "POST",
    "Could not archive staff member."
  );
}
