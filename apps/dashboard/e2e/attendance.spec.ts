import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

function loadRootEnv(): Record<string, string> {
  const envPath = path.resolve(__dirname, "../../../.env");
  const result: Record<string, string> = {};
  if (!fs.existsSync(envPath)) return result;
  const raw = fs.readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const val = trimmed.slice(eqIndex + 1).trim().replace(/^["']|["']$/g, "");
    result[key] = val;
  }
  return result;
}

async function waitForHttpReady(url: string, timeoutMs = 45_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.status < 500) return;
    } catch {
      // Server still starting up.
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class OtpLogWatcher {
  private logs = "";
  append(chunk: string) {
    this.logs += chunk;
  }
  async waitForOtp(phone: string, timeoutMs = 15_000): Promise<string> {
    const escapedPhone = phone.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`Phone=${escapedPhone}\\s+OTP=(\\d{6})`, "g");
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      let lastMatch: string | null = null;
      for (const match of this.logs.matchAll(regex)) {
        if (match[1]) lastMatch = match[1];
      }
      if (lastMatch) return lastMatch;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error(`Timed out waiting for OTP for ${phone}`);
  }
}

test.describe("Attendance (POS + Dashboard)", () => {
  let apiProc: ChildProcess | null = null;
  let webProc: ChildProcess | null = null;
  let posProc: ChildProcess | null = null;
  const otpWatcher = new OtpLogWatcher();

  test.beforeAll(async () => {
    const fileEnv = loadRootEnv();
    const sharedEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ...fileEnv,
      OTP_RATE_LIMIT_IP_MAX: "1000",
    };

    const apiDir = path.resolve(__dirname, "../../api");
    apiProc = spawn("node", ["dist/main.js"], {
      cwd: apiDir,
      env: { ...sharedEnv, PORT: "3107" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    apiProc.stdout?.on("data", (buf: Buffer) => otpWatcher.append(buf.toString("utf8")));
    apiProc.stderr?.on("data", (buf: Buffer) => otpWatcher.append(buf.toString("utf8")));
    await waitForHttpReady("http://127.0.0.1:3107/");

    const dashboardDir = path.resolve(__dirname, "..");
    const nextBin = path.resolve(dashboardDir, "node_modules/next/dist/bin/next");
    webProc = spawn("node", [nextBin, "start", "-p", "3108"], {
      cwd: dashboardDir,
      env: {
        ...sharedEnv,
        NEXT_PUBLIC_API_URL: "http://127.0.0.1:3107",
        API_INTERNAL_URL: "http://127.0.0.1:3107",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForHttpReady("http://127.0.0.1:3108/login");

    const posDir = path.resolve(__dirname, "../../pos");
    posProc = spawn(
      "pnpm",
      ["exec", "vite", "--host", "127.0.0.1", "--port", "3109", "--strictPort"],
      {
        cwd: posDir,
        shell: true,
        env: {
          ...sharedEnv,
          VITE_API_ORIGIN: "http://127.0.0.1:3107",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    await waitForHttpReady("http://127.0.0.1:3109/");
  });

  test.afterAll(() => {
    posProc?.kill("SIGTERM");
    webProc?.kill("SIGTERM");
    apiProc?.kill("SIGTERM");
  });

  test("clocks in on POS, sees staff on today, corrects clock-out in month grid, and sees audit log", async ({
    page,
  }) => {
    const suffix = String(Date.now()).slice(-7);
    const ownerPhone = `+91944${suffix}`;
    const todayIst = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

    // 1. Sign up Owner & onboard in Dashboard
    await page.goto("http://127.0.0.1:3108/signup");
    await page.getByLabel(/business name/i).fill(`Att Kitchen ${suffix}`);
    await page.getByLabel(/owner name/i).fill("Att Owner");
    await page.getByLabel(/phone number/i).fill(ownerPhone);
    await page.getByRole("button", { name: /send verification code/i }).click();
    await expect(page.getByText(/we sent a 6-digit verification code/i)).toBeVisible();
    const otp = await otpWatcher.waitForOtp(ownerPhone);
    await page.getByLabel(/verification code/i).fill(otp);
    await page.getByRole("button", { name: /verify and create account/i }).click();
    await page.waitForURL("**/onboarding");
    await page.getByLabel(/outlet name/i).fill("Jayanagar");
    await page.getByLabel(/outlet address/i).fill("4th Block");
    await page.getByRole("button", { name: /^next$/i }).click();
    await page.getByRole("button", { name: /skip setup/i }).click();
    await page.waitForURL("**/app");

    // 2. Create a Cashier via API for PIN clock-in
    const loginRes = await fetch("http://127.0.0.1:3107/auth/login/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: ownerPhone }),
    });
    expect(loginRes.ok).toBe(true);
    const loginOtp = await otpWatcher.waitForOtp(ownerPhone);
    const verifyRes = await fetch("http://127.0.0.1:3107/auth/login/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: ownerPhone, otp: loginOtp }),
    });
    const token = ((await verifyRes.json()) as { accessToken: string }).accessToken;

    const [outletsRes, rolesRes] = await Promise.all([
      fetch("http://127.0.0.1:3107/outlets", {
        headers: { Authorization: `Bearer ${token}` },
      }),
      fetch("http://127.0.0.1:3107/staff/roles", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    ]);
    const outlets = (await outletsRes.json()) as Array<{ id: string; code: string }>;
    const roles = (await rolesRes.json()) as Array<{ id: string; name: string }>;
    const outlet = outlets[0];
    const cashierRole = roles.find((r) => r.name === "Cashier")!;
    const cashierUsername = `cashier_${suffix}`;

    const staffRes = await fetch("http://127.0.0.1:3107/staff", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        name: "Kiran Cashier",
        username: cashierUsername,
        roleId: cashierRole.id,
        outletIds: [outlet.id],
      }),
    });
    expect(staffRes.ok).toBe(true);
    const cashier = (await staffRes.json()) as { id: string };

    const pinRes = await fetch(`http://127.0.0.1:3107/staff/${cashier.id}/pin`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ pin: "1234" }),
    });
    expect(pinRes.ok).toBe(true);

    // 3. Clock in on POS (http://127.0.0.1:3109)
    await page.goto("http://127.0.0.1:3109/");
    await page.getByLabel(/outlet code/i).fill(outlet.code);
    await page.getByRole("button", { name: /save outlet code/i }).click();

    await page.getByLabel(/username/i).fill(cashierUsername);
    for (const d of ["1", "2", "3", "4"]) {
      await page.getByRole("button", { name: d, exact: true }).click();
    }
    await page.getByRole("button", { name: /clock in \/ clock out/i }).click();
    await expect(page.getByText("Kiran Cashier")).toBeVisible();
    await page.getByRole("button", { name: /confirm clock in/i }).click();
    await expect(page.getByText(/Kiran Cashier clocked in/i)).toBeVisible();

    // 4. See Kiran Cashier on /app/attendance/today in Dashboard
    await page.goto("http://127.0.0.1:3108/app/attendance/today");
    await expect(page.getByText("Kiran Cashier")).toBeVisible();
    await expect(page.getByText("IN", { exact: true })).toBeVisible();

    // 5. Correct clock-out in /app/attendance/month grid
    await page.goto("http://127.0.0.1:3108/app/attendance/month");
    await page.getByTestId(`att-cell-${cashier.id}-${todayIst}`).click();
    await page.getByLabel(/clock out \(ist\)/i).fill("18:00");
    await page.getByLabel(/correction reason/i).fill("Forgot to clock out");
    await page.getByRole("button", { name: /save correction/i }).click();
    await expect(page.getByText(/Attendance updated and audit-logged/i)).toBeVisible();

    // 6. Verify correction appears in the audit log API
    const auditRes = await page.request.get(
      "http://127.0.0.1:3107/audit-logs?action=ATTENDANCE_CORRECTED",
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );
    expect(auditRes.ok()).toBeTruthy();
    const auditBody = await auditRes.json();
    const auditItems = Array.isArray(auditBody) ? auditBody : auditBody.items ?? auditBody.data ?? [];
    const matchingAudit = auditItems.find(
      (entry: { action?: string; metadata?: { reason?: string } }) =>
        entry.action === "ATTENDANCE_CORRECTED" &&
        entry.metadata?.reason === "Forgot to clock out",
    );
    expect(matchingAudit).toBeTruthy();
  });
});
