import { proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { MenuCategoryRecord } from "@/lib/types";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyJsonMutation<MenuCategoryRecord>(
    request,
    `/categories/${id}/archive`,
    "POST",
    "Could not archive category."
  );
}
