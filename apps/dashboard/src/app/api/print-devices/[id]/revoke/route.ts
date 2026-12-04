import { proxyJsonMutation } from "@/lib/onboarding-proxy";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyJsonMutation(
    null,
    `/print-devices/${id}/revoke`,
    "POST",
    "Could not revoke print device."
  );
}
