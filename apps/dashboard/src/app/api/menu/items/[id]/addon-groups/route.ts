import { proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { MenuItemRecord } from "@/lib/types";

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyJsonMutation<MenuItemRecord>(
    request,
    `/items/${id}/addon-groups`,
    "PUT",
    "Could not update item add-on groups."
  );
}
