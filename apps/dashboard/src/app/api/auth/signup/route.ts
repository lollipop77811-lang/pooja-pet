import { forwardAuthRequest } from "@/lib/route-proxy";

export async function POST(request: Request) {
  return forwardAuthRequest(
    request,
    "/auth/signup",
    "Could not start signup. Please check your details and try again."
  );
}
