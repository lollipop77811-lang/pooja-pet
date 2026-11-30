import { SessionRunner, readRequestJson } from "@/lib/onboarding-proxy";
import type { OnboardingResponse } from "@/lib/types";

export async function GET() {
  const runner = await SessionRunner.fromCookies();
  const result = await runner.call<OnboardingResponse>(
    "/onboarding",
    { method: "GET" },
    "Unable to load onboarding details."
  );

  if (result.status !== "ok") {
    return runner.toErrorResponse(result);
  }
  return runner.toSuccessResponse(result.data, result.statusCode);
}

export async function PATCH(request: Request) {
  const parsed = await readRequestJson(request);
  if (!parsed.ok) {
    return parsed.response;
  }

  const runner = await SessionRunner.fromCookies();
  const result = await runner.call<OnboardingResponse>(
    "/onboarding",
    {
      method: "PATCH",
      body: JSON.stringify(parsed.data),
    },
    "Unable to update onboarding progress."
  );

  if (result.status !== "ok") {
    return runner.toErrorResponse(result);
  }
  return runner.toSuccessResponse(result.data, result.statusCode);
}
