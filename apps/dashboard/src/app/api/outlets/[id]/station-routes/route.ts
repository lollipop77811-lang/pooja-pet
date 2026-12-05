import { proxyGet, proxyJsonMutation } from "@/lib/onboarding-proxy";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyGet(`/outlets/${id}/station-routes`, "Could not load station routes.");
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return proxyJsonMutation(
    request,
    `/outlets/${id}/station-routes`,
    "PUT",
    "Could not save station routes."
  );
}
