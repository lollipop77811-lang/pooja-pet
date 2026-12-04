import { proxyJsonMutation } from "@/lib/onboarding-proxy";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string; areaId: string }> }
) {
  const { id, areaId } = await context.params;
  return proxyJsonMutation(
    null,
    `/outlets/${id}/areas/${areaId}/archive`,
    "POST",
    "Could not archive dining area."
  );
}
