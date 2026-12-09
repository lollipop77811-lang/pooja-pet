import { NextResponse } from "next/server";
import { SITE_CONFIG } from "@/lib/site-config";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const forwardedFor = request.headers.get("x-forwarded-for");

    const response = await fetch(`${SITE_CONFIG.apiUrl}/leads`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(forwardedFor ? { "x-forwarded-for": forwardedFor } : {}),
      },
      body: JSON.stringify(body),
    });

    const text = await response.text();
    let payload: unknown = {};
    try {
      payload = text ? JSON.parse(text) : {};
    } catch {
      payload = { message: "Unexpected response from server." };
    }

    return NextResponse.json(payload, { status: response.status });
  } catch {
    return NextResponse.json(
      { message: "Could not reach the server. Please try again shortly." },
      { status: 502 }
    );
  }
}
