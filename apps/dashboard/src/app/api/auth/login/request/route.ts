import { forwardAuthRequest } from "@/lib/route-proxy";

export async function POST(request: Request) {
  return forwardAuthRequest(
    request,
    "/auth/login/request",
    "Could not send verification code. Please try again."
  );
}
