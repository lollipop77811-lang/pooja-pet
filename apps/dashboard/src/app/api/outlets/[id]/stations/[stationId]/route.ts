import { proxyJsonMutation } from "@/lib/onboarding-proxy";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; stationId: string }> }
) {
  const { id, stationId } = await context.params;
  return proxyJsonMutation(
    request,
    `/outlets/${id}/stations/${stationId}`,
    "PATCH",
    "Could not update kitchen station."
  );
}
