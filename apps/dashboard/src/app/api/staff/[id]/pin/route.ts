import { NextResponse } from "next/server";
import { SessionRunner, readRequestJson } from "@/lib/onboarding-proxy";

const PIN_REGEX = /^\d{4,6}$/;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const parsed = await readRequestJson(request);
  if (!parsed.ok) {
    return parsed.response;
  }

  const pin = typeof parsed.data.pin === "string" ? parsed.data.pin.trim() : "";
  if (!PIN_REGEX.test(pin)) {
    return NextResponse.json(
      { message: "PIN must be 4 to 6 digits." },
      { status: 400 }
    );
  }

  const { id } = await context.params;
  const runner = await SessionRunner.fromCookies();
  const result = await runner.call<{ message: string }>(
    `/staff/${id}/pin`,
    {
      method: "POST",
      body: JSON.stringify({ pin }),
    },
    "Could not update staff PIN."
  );

  if (result.status !== "ok") {
    return runner.toErrorResponse(result);
  }
  return runner.toSuccessResponse(result.data, result.statusCode);
}
