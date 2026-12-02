import { proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { SignedUploadResponse } from "@/lib/types";

export async function POST(request: Request) {
  return proxyJsonMutation<SignedUploadResponse>(
    request,
    "/uploads/menu-image/sign",
    "POST",
    "Could not prepare image upload."
  );
}
