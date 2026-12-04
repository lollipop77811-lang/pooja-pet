import { proxyJsonMutation } from "@/lib/onboarding-proxy";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; areaId: string }> }
) {
  const { id, areaId } = await context.params;
  return proxyJsonMutation(
    request,
    `/outlets/${id}/areas/${areaId}`,
    "PATCH",
    "Could not update dining area."
  );
}
