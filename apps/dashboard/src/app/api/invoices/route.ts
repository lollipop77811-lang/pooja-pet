import { proxyGet } from "@/lib/onboarding-proxy";

export async function GET(request: Request) {
  const { search } = new URL(request.url);
  return proxyGet(`/invoices${search}`, "Could not load invoices.");
}
