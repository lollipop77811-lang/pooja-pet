import { proxyGet } from "@/lib/onboarding-proxy";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyGet(`/outlets/${id}/print-devices`, "Could not load print devices.");
}
