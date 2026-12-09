import { SessionRunner, readRequestJson } from "@/lib/onboarding-proxy";
import type { OnboardingResponse } from "@/lib/types";

export async function POST(request: Request) {
  const parsed = await readRequestJson(request);
  if (!parsed.ok) {
    return parsed.response;
  }

  const runner = await SessionRunner.fromCookies();
  const sampleRes = await runner.call<{ createdItems: number }>(
    "/onboarding/sample-menu",
    {
      method: "POST",
      body: JSON.stringify(parsed.data),
    },
    "Could not apply sample menu."
  );

  if (sampleRes.status !== "ok") {
    return runner.toErrorResponse(sampleRes);
  }

  const currentRes = await runner.call<OnboardingResponse>(
    "/onboarding",
    { method: "GET" },
    "Unable to load onboarding state."
  );
  if (currentRes.status !== "ok") {
    return runner.toSuccessResponse(
      { createdItems: sampleRes.data.createdItems },
      200
    );
  }

  const completedSteps = Array.from(
    new Set([...currentRes.data.completedSteps, 3])
  );
  const onboardingRes = await runner.call<OnboardingResponse>(
    "/onboarding",
    {
      method: "PATCH",
      body: JSON.stringify({
        currentStep: 4,
        completedSteps,
      }),
    },
    "Menu added, but onboarding progress could not be updated."
  );

  if (onboardingRes.status !== "ok") {
    return runner.toErrorResponse(onboardingRes);
  }

  return runner.toSuccessResponse(onboardingRes.data, 200);
}
