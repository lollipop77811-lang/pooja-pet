import { NextResponse } from "next/server";
import {
  SessionRunner,
  proxyGet,
  readRequestJson,
} from "@/lib/onboarding-proxy";
import type { StaffMemberRecord } from "@/lib/types";

const USERNAME_REGEX = /^[a-zA-Z0-9._-]{3,60}$/;
const PHONE_REGEX = /^\+?[1-9]\d{7,14}$/;
const PIN_REGEX = /^\d{4,6}$/;

export async function GET() {
  return proxyGet<StaffMemberRecord[]>(
    "/staff",
    "Unable to load staff members."
  );
}

export async function POST(request: Request) {
  const parsed = await readRequestJson(request);
  if (!parsed.ok) {
    return parsed.response;
  }

  const name =
    typeof parsed.data.name === "string" ? parsed.data.name.trim() : "";
  const phone =
    typeof parsed.data.phone === "string" ? parsed.data.phone.trim() : "";
  const username =
    typeof parsed.data.username === "string" ? parsed.data.username.trim() : "";
  const roleId =
    typeof parsed.data.roleId === "string" ? parsed.data.roleId.trim() : "";
  const pin = typeof parsed.data.pin === "string" ? parsed.data.pin.trim() : "";
  const outletIds = Array.isArray(parsed.data.outletIds)
    ? parsed.data.outletIds.filter(
        (item): item is string => typeof item === "string" && item.length > 0
      )
    : [];

  if (name.length < 2) {
    return NextResponse.json(
      { message: "Staff name must be at least 2 characters." },
      { status: 400 }
    );
  }

  if (phone.length > 0 && !PHONE_REGEX.test(phone)) {
    return NextResponse.json(
      { message: "Enter a valid phone number with country code, or leave blank." },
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
      { message: "Please select a role." },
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
  const staffRes = await runner.call<StaffMemberRecord>(
    "/staff",
    {
      method: "POST",
      body: JSON.stringify({
        name,
        ...(phone.length > 0 ? { phone } : {}),
        username,
        roleId,
        outletIds,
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
    "Staff member was created, but PIN could not be set."
  );

  if (pinRes.status !== "ok") {
    return runner.toErrorResponse(pinRes);
  }

  return runner.toSuccessResponse(staffRes.data, 201);
}
