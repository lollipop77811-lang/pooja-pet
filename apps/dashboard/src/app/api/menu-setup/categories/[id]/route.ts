import { proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { MenuCategoryRecord } from "@/lib/types";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyJsonMutation<MenuCategoryRecord>(
    request,
    `/categories/${id}`,
    "PATCH",
    "Could not update category."
  );
}
