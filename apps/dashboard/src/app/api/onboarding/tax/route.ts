import { NextResponse } from "next/server";
import { SessionRunner, readRequestJson } from "@/lib/onboarding-proxy";
import type { OnboardingResponse } from "@/lib/types";

const GSTIN_REGEX =
  /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export async function POST(request: Request) {
  const parsed = await readRequestJson(request);
  if (!parsed.ok) {
    return parsed.response;
  }

  const rawGstin =
    typeof parsed.data.gstin === "string"
      ? parsed.data.gstin.trim().toUpperCase()
      : "";
  const pricesIncludeGst = parsed.data.pricesIncludeGst;
  const serviceChargeRaw = parsed.data.serviceChargePercent;
  const serviceChargePercent =
    typeof serviceChargeRaw === "number"
      ? serviceChargeRaw
      : Number(serviceChargeRaw);

  if (rawGstin.length > 0 && !GSTIN_REGEX.test(rawGstin)) {
    return NextResponse.json(
      {
        message:
          "Please enter a valid 15-character GSTIN (or leave it blank).",
      },
      { status: 400 }
    );
  }

  if (typeof pricesIncludeGst !== "boolean") {
    return NextResponse.json(
      { message: "Please choose whether menu prices include GST." },
      { status: 400 }
    );
  }

  if (
    !Number.isFinite(serviceChargePercent) ||
    serviceChargePercent < 0 ||
    serviceChargePercent > 100
  ) {
    return NextResponse.json(
      { message: "Service charge percentage must be between 0 and 100." },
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

  const targetOutletId =
    (typeof parsed.data.outletId === "string" &&
    parsed.data.outletId.length > 0
      ? parsed.data.outletId
      : null) ??
    currentRes.data.outlet?.id ??
    currentRes.data.outletId;

  if (!targetOutletId) {
    return NextResponse.json(
      { message: "Please create an outlet in Step 1 before saving tax settings." },
      { status: 400 }
    );
  }

  const outletRes = await runner.call<{ id: string }>(
    `/outlets/${targetOutletId}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        gstin: rawGstin.length > 0 ? rawGstin : null,
        settings: {
          pricesIncludeGst,
          serviceCharge: {
            enabled: serviceChargePercent > 0,
            rateBp: Math.round(serviceChargePercent * 100),
            taxRateBp: 0,
          },
        },
      }),
    },
    "Could not save tax settings."
  );
  if (outletRes.status !== "ok") {
    return runner.toErrorResponse(outletRes);
  }

  const completedSteps = Array.from(
    new Set([...currentRes.data.completedSteps, 2])
  );
  const onboardingRes = await runner.call<OnboardingResponse>(
    "/onboarding",
    {
      method: "PATCH",
      body: JSON.stringify({
        currentStep: 3,
        completedSteps,
      }),
    },
    "Tax settings saved, but onboarding progress could not be updated."
  );

  if (onboardingRes.status !== "ok") {
    return runner.toErrorResponse(onboardingRes);
  }
  return runner.toSuccessResponse(onboardingRes.data, 200);
}
