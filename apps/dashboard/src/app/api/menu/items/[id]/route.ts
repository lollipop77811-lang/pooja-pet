import { proxyGet, proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { MenuItemRecord } from "@/lib/types";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyGet<MenuItemRecord>(`/items/${id}`, "Unable to load menu item.");
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyJsonMutation<MenuItemRecord>(
    request,
    `/items/${id}`,
    "PATCH",
    "Could not update menu item."
  );
}
