import { proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { MenuCategoryRecord } from "@/lib/types";

export async function POST(request: Request) {
  return proxyJsonMutation<MenuCategoryRecord[]>(
    request,
    "/categories/reorder",
    "POST",
    "Could not reorder categories."
  );
}
