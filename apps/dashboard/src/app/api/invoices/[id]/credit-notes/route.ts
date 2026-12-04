import { proxyJsonMutation } from "@/lib/onboarding-proxy";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyJsonMutation(
    request,
    `/invoices/${id}/credit-notes`,
    "POST",
    "Could not issue credit note."
  );
}
