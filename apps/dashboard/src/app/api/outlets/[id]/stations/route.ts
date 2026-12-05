import { proxyGet, proxyJsonMutation } from "@/lib/onboarding-proxy";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyGet(`/outlets/${id}/stations`, "Could not load kitchen stations.");
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyJsonMutation(
    request,
    `/outlets/${id}/stations`,
    "POST",
    "Could not create kitchen station."
  );
}
