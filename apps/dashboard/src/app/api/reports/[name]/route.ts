import { proxyGet } from "@/lib/onboarding-proxy";

export async function GET(
  request: Request,
  context: { params: Promise<{ name: string }> },
) {
  const { name } = await context.params;
  const { search } = new URL(request.url);
  return proxyGet(
    `/reports/${encodeURIComponent(name)}${search}`,
    "Unable to load report.",
  );
}
