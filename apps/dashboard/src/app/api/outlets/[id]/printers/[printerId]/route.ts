import { proxyJsonMutation } from "@/lib/onboarding-proxy";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; printerId: string }> }
) {
  const { id, printerId } = await context.params;
  return proxyJsonMutation(
    request,
    `/outlets/${id}/printers/${printerId}`,
    "PATCH",
    "Could not update printer."
  );
}
