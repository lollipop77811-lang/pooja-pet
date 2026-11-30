import { NextResponse } from "next/server";
import { SessionRunner, readRequestJson } from "@/lib/onboarding-proxy";
import type { BusinessType, OnboardingResponse } from "@/lib/types";

const DEFAULT_MODULES_BY_BUSINESS_TYPE: Record<
  BusinessType,
  Record<string, boolean>
> = {
  CLOUD_KITCHEN: { tables: false, kds: true, aggregators: true, dineIn: false },
  RESTAURANT: { tables: true, kds: true, aggregators: false, dineIn: true },
  HYBRID: { tables: true, kds: true, aggregators: true, dineIn: true },
};

const VALID_BUSINESS_TYPES = new Set<BusinessType>([
  "CLOUD_KITCHEN",
  "RESTAURANT",
  "HYBRID",
]);

export async function POST(request: Request) {
  const parsed = await readRequestJson(request);
  if (!parsed.ok) {
    return parsed.response;
  }

  const name =
    typeof parsed.data.name === "string" ? parsed.data.name.trim() : "";
  const businessType = parsed.data.businessType as BusinessType;
  const address =
    typeof parsed.data.address === "string" ? parsed.data.address.trim() : "";
  const outletId =
    typeof parsed.data.outletId === "string" && parsed.data.outletId.length > 0
      ? parsed.data.outletId
      : null;

  if (name.length < 2) {
    return NextResponse.json(
      { message: "Outlet name must be at least 2 characters." },
      { status: 400 }
    );
  }

  if (!VALID_BUSINESS_TYPES.has(businessType)) {
    return NextResponse.json(
      { message: "Please select a valid business type." },
      { status: 400 }
    );
  }

  if (address.length < 3) {
    return NextResponse.json(
      { message: "Please enter the outlet address." },
      { status: 400 }
    );
  }

  const runner = await SessionRunner.fromCookies();

  const currentRes = await runner.call<OnboardingResponse>(
    "/onboarding",
    { method: "GET" },
    "Unable to load onboarding state."
  );
  if (currentRes.status !== "ok") {
    return runner.toErrorResponse(currentRes);
  }

  const existingOutletId = outletId ?? currentRes.data.outlet?.id ?? null;

  const outletResult = existingOutletId
    ? await runner.call<{ id: string }>(
        `/outlets/${existingOutletId}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            name,
            businessType,
            address,
            modules: DEFAULT_MODULES_BY_BUSINESS_TYPE[businessType],
          }),
        },
        "Could not update outlet details."
      )
    : await runner.call<{ id: string }>(
        "/outlets",
        {
          method: "POST",
          body: JSON.stringify({ name, businessType, address }),
        },
        "Could not create outlet."
      );

  if (outletResult.status !== "ok") {
    return runner.toErrorResponse(outletResult);
  }

  const completedSteps = Array.from(
    new Set([...currentRes.data.completedSteps, 1])
  );

  const onboardingRes = await runner.call<OnboardingResponse>(
    "/onboarding",
    {
      method: "PATCH",
      body: JSON.stringify({
        currentStep: 2,
        completedSteps,
        outletId: outletResult.data.id,
      }),
    },
    "Outlet saved, but onboarding progress could not be updated."
  );

  if (onboardingRes.status !== "ok") {
    return runner.toErrorResponse(onboardingRes);
  }

  return runner.toSuccessResponse(onboardingRes.data, 200);
}
