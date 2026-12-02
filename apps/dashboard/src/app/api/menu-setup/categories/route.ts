import { proxyGet, proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { MenuCategoryRecord } from "@/lib/types";

export async function GET() {
  return proxyGet<MenuCategoryRecord[]>("/categories", "Unable to load categories.");
}

export async function POST(request: Request) {
  return proxyJsonMutation<MenuCategoryRecord>(
    request,
    "/categories",
    "POST",
    "Could not create category."
  );
}
