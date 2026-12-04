import { proxyJsonMutation } from "@/lib/onboarding-proxy";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; tableId: string }> }
) {
  const { id, tableId } = await context.params;
  return proxyJsonMutation(
    request,
    `/outlets/${id}/tables/${tableId}`,
    "PATCH",
    "Could not update dining table."
  );
}
