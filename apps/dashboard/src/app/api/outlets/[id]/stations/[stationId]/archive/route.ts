import { proxyJsonMutation } from "@/lib/onboarding-proxy";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; stationId: string }> }
) {
  const { id, stationId } = await context.params;
  return proxyJsonMutation(
    request,
    `/outlets/${id}/stations/${stationId}/archive`,
    "POST",
    "Could not archive kitchen station."
  );
}
