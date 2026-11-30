import { proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { OutletRecord } from "@/lib/types";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyJsonMutation<OutletRecord>(
    null,
    `/outlets/${id}/archive`,
    "POST",
    "Could not archive outlet."
  );
}
