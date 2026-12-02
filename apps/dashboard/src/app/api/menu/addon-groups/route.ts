import { proxyGet, proxyJsonMutation } from "@/lib/onboarding-proxy";
import type { AddonGroupRecord } from "@/lib/types";

export async function GET() {
  return proxyGet<AddonGroupRecord[]>(
    "/addon-groups",
    "Unable to load add-on groups."
  );
}

export async function POST(request: Request) {
  return proxyJsonMutation<AddonGroupRecord>(
    request,
    "/addon-groups",
    "POST",
    "Could not create add-on group."
  );
}
