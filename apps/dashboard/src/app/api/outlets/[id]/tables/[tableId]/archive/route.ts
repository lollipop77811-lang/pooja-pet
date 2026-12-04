import { proxyJsonMutation } from "@/lib/onboarding-proxy";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string; tableId: string }> }
) {
  const { id, tableId } = await context.params;
  return proxyJsonMutation(
    null,
    `/outlets/${id}/tables/${tableId}/archive`,
    "POST",
    "Could not archive dining table."
  );
}
