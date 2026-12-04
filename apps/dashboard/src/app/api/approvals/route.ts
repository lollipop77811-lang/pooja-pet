import { proxyJsonMutation } from "@/lib/onboarding-proxy";

export async function POST(request: Request) {
  return proxyJsonMutation(
    request,
    "/approvals",
    "POST",
    "Could not verify manager approval."
  );
}
