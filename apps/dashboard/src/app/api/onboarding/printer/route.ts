import { NextResponse } from "next/server";
import { SessionRunner, readRequestJson } from "@/lib/onboarding-proxy";
import type { OnboardingResponse } from "@/lib/types";

export async function POST(request: Request) {
  const parsed = await readRequestJson(request);
  if (!parsed.ok) {
    return parsed.response;
  }

  const name =
    typeof parsed.data.name === "string" ? parsed.data.name.trim() : "";
  const rawType =
    typeof parsed.data.type === "string" ? parsed.data.type.trim() : "BROWSER";
  const connection =
    rawType === "NETWORK_TCP" || rawType === "LAN"
      ? "LAN"
      : rawType === "USB_AGENT" || rawType === "AGENT_USB"
        ? "AGENT_USB"
        : "BROWSER";
  const paperWidth =
    typeof parsed.data.paperWidthMm === "number" && parsed.data.paperWidthMm === 58
      ? 58
      : 80;
  const host =
    typeof parsed.data.host === "string" && parsed.data.host.trim().length > 0
      ? parsed.data.host.trim()
      : undefined;
  const port =
    typeof parsed.data.port === "number" && Number.isInteger(parsed.data.port)
      ? parsed.data.port
      : undefined;

  if (name.length < 2) {
    return NextResponse.json(
      { message: "Printer name must be at least 2 characters." },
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

  const outletId = currentRes.data.outlet?.id ?? currentRes.data.outletId;
  if (!outletId) {
    return NextResponse.json(
      { message: "Please create an outlet in Step 1 first." },
      { status: 400 }
    );
  }

  const printerRes = await runner.call<{ id: string }>(
    `/outlets/${outletId}/printers`,
    {
      method: "POST",
      body: JSON.stringify({
        name,
        role: "RECEIPT",
        connection,
        paperWidth,
        ...(host ? { host } : {}),
        ...(port ? { port } : {}),
        isDefault: true,
      }),
    },
    "Could not save printer."
  );
  if (printerRes.status !== "ok") {
    return runner.toErrorResponse(printerRes);
  }

  const completedSteps = Array.from(
    new Set([...currentRes.data.completedSteps, 5])
  );
  const onboardingRes = await runner.call<OnboardingResponse>(
    "/onboarding",
    {
      method: "PATCH",
      body: JSON.stringify({
        currentStep: 6,
        completedSteps,
      }),
    },
    "Printer saved, but onboarding progress could not be updated."
  );
  if (onboardingRes.status !== "ok") {
    return runner.toErrorResponse(onboardingRes);
  }

  return runner.toSuccessResponse(onboardingRes.data, 200);
}
