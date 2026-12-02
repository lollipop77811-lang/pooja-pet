import { proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { MenuItemRecord } from "@/lib/types";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyJsonMutation<MenuItemRecord>(
    request,
    `/items/${id}/restore`,
    "POST",
    "Could not restore menu item."
  );
}
