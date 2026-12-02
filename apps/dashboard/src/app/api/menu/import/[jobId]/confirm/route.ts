import { proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { ConfirmImportResponse } from "@/lib/types";

export async function POST(
  request: Request,
  context: { params: Promise<{ jobId: string }> }
) {
  const { jobId } = await context.params;
  const { search } = new URL(request.url);
  return proxyJsonMutation<ConfirmImportResponse>(
    null,
    `/menu/import/${jobId}/confirm${search}`,
    "POST",
    "Could not confirm menu import."
  );
}
