import { proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { MenuItemRecord } from "@/lib/types";

export async function POST(request: Request) {
  return proxyJsonMutation<MenuItemRecord[]>(
    request,
    "/items/reorder",
    "POST",
    "Could not reorder items."
  );
}
