import { proxyJsonMutation } from "@/lib/onboarding-proxy";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string; printerId: string }> }
) {
  const { id, printerId } = await context.params;
  return proxyJsonMutation(
    null,
    `/outlets/${id}/printers/${printerId}/archive`,
    "POST",
    "Could not archive printer."
  );
}
