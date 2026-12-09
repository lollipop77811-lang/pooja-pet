import { NextResponse } from "next/server";
import { SessionRunner, readRequestJson } from "@/lib/onboarding-proxy";
import type { OnboardingResponse } from "@/lib/types";

const USERNAME_REGEX = /^[a-zA-Z0-9._-]{3,60}$/;
const PIN_REGEX = /^\d{4,6}$/;

export async function POST(request: Request) {
  const parsed = await readRequestJson(request);
  if (!parsed.ok) {
    return parsed.response;
  }

  const name =
    typeof parsed.data.name === "string" ? parsed.data.name.trim() : "";
  const username =
    typeof parsed.data.username === "string" ? parsed.data.username.trim() : "";
  const roleId =
    typeof parsed.data.roleId === "string" ? parsed.data.roleId.trim() : "";
  const pin = typeof parsed.data.pin === "string" ? parsed.data.pin.trim() : "";

  if (name.length < 2) {
    return NextResponse.json(
      { message: "Staff name must be at least 2 characters." },
      { status: 400 }
    );
  }

  if (!USERNAME_REGEX.test(username)) {
    return NextResponse.json(
      {
        message:
          "Username must be 3 to 60 characters using letters, numbers, dots, underscores, or hyphens.",
      },
      { status: 400 }
    );
  }

  if (!roleId) {
    return NextResponse.json(
      { message: "Please select a staff role." },
      { status: 400 }
    );
  }

  if (!PIN_REGEX.test(pin)) {
    return NextResponse.json(
      { message: "PIN must be 4 to 6 digits." },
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

  const outletId =
    (typeof parsed.data.outletId === "string" &&
    parsed.data.outletId.length > 0
      ? parsed.data.outletId
      : null) ??
    currentRes.data.outlet?.id ??
    currentRes.data.outletId;

  const staffRes = await runner.call<{ id: string }>(
    "/staff",
    {
      method: "POST",
      body: JSON.stringify({
        name,
        username,
        roleId,
        outletIds: outletId ? [outletId] : [],
      }),
    },
    "Could not create staff member."
  );
  if (staffRes.status !== "ok") {
    return runner.toErrorResponse(staffRes);
  }

  const pinRes = await runner.call<{ message: string }>(
    `/staff/${staffRes.data.id}/pin`,
    {
      method: "POST",
      body: JSON.stringify({ pin }),
    },
    "Staff created, but PIN could not be saved."
  );
  if (pinRes.status !== "ok") {
    return runner.toErrorResponse(pinRes);
  }

  const completedSteps = Array.from(
    new Set([...currentRes.data.completedSteps, 4])
  );
  const onboardingRes = await runner.call<OnboardingResponse>(
    "/onboarding",
    {
      method: "PATCH",
      body: JSON.stringify({
        currentStep: 5,
        completedSteps,
      }),
    },
    "Staff saved, but onboarding progress could not be updated."
  );
  if (onboardingRes.status !== "ok") {
    return runner.toErrorResponse(onboardingRes);
  }

  return runner.toSuccessResponse(onboardingRes.data, 200);
}
