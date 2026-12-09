import { proxyGet, proxyJsonMutation } from "@/lib/onboarding-proxy";

export async function GET() {
  return proxyGet<unknown[]>("/support/tickets", "Unable to load support tickets.");
}

export async function POST(request: Request) {
  return proxyJsonMutation<unknown>(
    request,
    "/support/tickets",
    "POST",
    "Could not submit support ticket."
  );
}
