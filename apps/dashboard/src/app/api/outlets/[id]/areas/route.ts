import { proxyGet, proxyJsonMutation } from "@/lib/onboarding-proxy";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyGet(`/outlets/${id}/areas`, "Could not load dining areas.");
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyJsonMutation(
    request,
    `/outlets/${id}/areas`,
    "POST",
    "Could not create dining area."
  );
}
