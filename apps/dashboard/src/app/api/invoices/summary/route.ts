import { proxyGet } from "@/lib/onboarding-proxy";

export async function GET(request: Request) {
  const { search } = new URL(request.url);
  return proxyGet(`/invoices/summary${search}`, "Could not load billing summary.");
}
