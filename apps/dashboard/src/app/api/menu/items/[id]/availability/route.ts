import { proxyJsonMutation } from "@/lib/onboarding-proxy";

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyJsonMutation<{
    itemId: string;
    outletId: string;
    isAvailable: boolean;
  }>(
    request,
    `/items/${id}/availability`,
    "PUT",
    "Could not update item availability."
  );
}
