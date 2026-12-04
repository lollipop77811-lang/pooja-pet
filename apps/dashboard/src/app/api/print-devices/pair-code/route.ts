import { proxyJsonMutation } from "@/lib/onboarding-proxy";

export async function POST(request: Request) {
  return proxyJsonMutation(
    request,
    "/print-devices/pair-code",
    "POST",
    "Could not generate pairing code."
  );
}
