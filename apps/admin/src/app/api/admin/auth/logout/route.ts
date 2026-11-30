import { NextResponse } from "next/server";
import { clearAdminCookie } from "@/lib/admin-auth";

export async function POST() {
  const response = NextResponse.json(
    { message: "Signed out." },
    { status: 200 }
  );
  clearAdminCookie(response);
  return response;
}
