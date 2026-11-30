import { forwardVerifyAndSetCookies } from "@/lib/route-proxy";

export async function POST(request: Request) {
  return forwardVerifyAndSetCookies(
    request,
    "/auth/login/verify",
    "Sign in failed. Please check the verification code and try again."
  );
}
