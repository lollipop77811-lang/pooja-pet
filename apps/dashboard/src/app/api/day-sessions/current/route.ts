import { proxyGet } from "@/lib/onboarding-proxy";

export async function GET(request: Request) {
  const { search } = new URL(request.url);
  return proxyGet(
    `/day-sessions/current${search}`,
    "Unable to load day session status.",
  );
}
