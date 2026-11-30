import { forwardVerifyAndSetCookies } from "@/lib/route-proxy";

export async function POST(request: Request) {
  return forwardVerifyAndSetCookies(
    request,
    "/auth/signup/verify",
    "Verification failed. Please check the code and try again."
  );
}
