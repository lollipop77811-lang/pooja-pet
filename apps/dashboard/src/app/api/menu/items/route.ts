import { proxyGet, proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { MenuItemRecord, PaginatedItemsResponse } from "@/lib/types";

export async function GET(request: Request) {
  const { search } = new URL(request.url);
  return proxyGet<PaginatedItemsResponse>(
    `/items${search}`,
    "Unable to load menu items."
  );
}

export async function POST(request: Request) {
  return proxyJsonMutation<MenuItemRecord>(
    request,
    "/items",
    "POST",
    "Could not create menu item."
  );
}
