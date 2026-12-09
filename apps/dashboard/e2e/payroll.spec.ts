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

test.describe("Payroll (Dashboard)", () => {
  let apiProc: ChildProcess | null = null;
  let webProc: ChildProcess | null = null;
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
      env: { ...sharedEnv, PORT: "3117" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    apiProc.stdout?.on("data", (buf: Buffer) => otpWatcher.append(buf.toString("utf8")));
    apiProc.stderr?.on("data", (buf: Buffer) => otpWatcher.append(buf.toString("utf8")));
    await waitForHttpReady("http://127.0.0.1:3117/");

    const dashboardDir = path.resolve(__dirname, "..");
    const nextBin = path.resolve(dashboardDir, "node_modules/next/dist/bin/next");
    webProc = spawn("node", [nextBin, "start", "-p", "3118"], {
      cwd: dashboardDir,
      env: {
        ...sharedEnv,
        NEXT_PUBLIC_API_URL: "http://127.0.0.1:3117",
        API_INTERNAL_URL: "http://127.0.0.1:3117",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForHttpReady("http://127.0.0.1:3118/login");
  });

  test.afterAll(() => {
    webProc?.kill("SIGTERM");
    apiProc?.kill("SIGTERM");
  });

  test("generates a sheet, adds a bonus, finalizes, confirms editing is blocked, and downloads payslip PDF", async ({
    page,
  }) => {
    const suffix = String(Date.now()).slice(-7);
    const ownerPhone = `+91955${suffix}`;
    const currentMonth = new Date(Date.now() + 330 * 60_000)
      .toISOString()
      .slice(0, 7);

    // 1. Sign up Owner & onboard
    await page.goto("http://127.0.0.1:3118/signup");
    await page.getByLabel(/business name/i).fill(`Pay Kitchen ${suffix}`);
    await page.getByLabel(/owner name/i).fill("Pay Owner");
    await page.getByLabel(/phone number/i).fill(ownerPhone);
    await page.getByRole("button", { name: /send verification code/i }).click();
    await expect(page.getByText(/we sent a 6-digit verification code/i)).toBeVisible();
    const otp = await otpWatcher.waitForOtp(ownerPhone);
    await page.getByLabel(/verification code/i).fill(otp);
    await page.getByRole("button", { name: /verify and create account/i }).click();
    await page.waitForURL("**/onboarding");
    await page.getByLabel(/outlet name/i).fill("Indiranagar");
    await page.getByLabel(/outlet address/i).fill("100ft Road");
    await page.getByRole("button", { name: /^next$/i }).click();
    await page.getByRole("button", { name: /skip setup/i }).click();
    await page.waitForURL("**/app");

    // 2. Create a Cashier and a salary structure via API
    const loginRes = await fetch("http://127.0.0.1:3117/auth/login/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: ownerPhone }),
    });
    expect(loginRes.ok).toBe(true);
    const loginOtp = await otpWatcher.waitForOtp(ownerPhone);
    const verifyRes = await fetch("http://127.0.0.1:3117/auth/login/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: ownerPhone, otp: loginOtp }),
    });
    const token = ((await verifyRes.json()) as { accessToken: string }).accessToken;

    const [outletsRes, rolesRes] = await Promise.all([
      fetch("http://127.0.0.1:3117/outlets", {
        headers: { Authorization: `Bearer ${token}` },
      }),
      fetch("http://127.0.0.1:3117/staff/roles", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    ]);
    const outlets = (await outletsRes.json()) as Array<{ id: string }>;
    const roles = (await rolesRes.json()) as Array<{ id: string; name: string }>;
    const outletId = outlets[0].id;
    const cashierRole = roles.find((r) => r.name === "Cashier")!;

    const staffRes = await fetch("http://127.0.0.1:3117/staff", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        name: "Suresh Cashier",
        username: `suresh_${suffix}`,
        roleId: cashierRole.id,
        outletIds: [outletId],
      }),
    });
    expect(staffRes.ok).toBe(true);
    const staffId = ((await staffRes.json()) as { id: string }).id;

    const structRes = await fetch("http://127.0.0.1:3117/salary-structures", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        userId: staffId,
        effectiveFrom: `${currentMonth}-01`,
        payType: "MONTHLY",
        amountPaise: 2_000_000,
        dayDivisor: "FIXED_30",
      }),
    });
    expect(structRes.ok).toBe(true);

    // 3. Go to /app/payroll/sheets and generate draft
    await page.goto("http://127.0.0.1:3118/app/payroll/sheets");
    await expect(page.getByText(/Statutory deductions not included\./i)).toBeVisible();

    await page.getByRole("button", { name: /generate draft/i }).click();
    await expect(page.getByText("Suresh Cashier")).toBeVisible();
    await expect(page.getByTestId("sheet-status-badge")).toHaveText("DRAFT");

    // 4. Add a bonus and save
    const bonusInput = page.getByLabel("Bonus for Suresh Cashier");
    await expect(bonusInput).toBeVisible();
    await bonusInput.fill("500");
    await page.getByRole("button", { name: /^save$/i }).click();
    await expect(page.getByText("Line updated.")).toBeVisible();

    // 5. Finalize with confirmation dialog
    await page.getByRole("button", { name: /^finalize$/i }).click();
    await expect(page.getByText(/Finalize Salary Sheet\?/i)).toBeVisible();
    await page.getByRole("button", { name: /confirm finalize/i }).click();

    await expect(page.getByTestId("sheet-status-badge")).toHaveText("FINALIZED");

    // 6. Confirm editing is blocked
    await expect(page.getByLabel("Bonus for Suresh Cashier")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^save$/i })).toHaveCount(0);

    // 7. Download payslip PDF
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: /payslip pdf/i }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.pdf$/i);
    const filePath = await download.path();
    expect(filePath).toBeTruthy();
    const pdfContent = fs.readFileSync(filePath!, "ascii");
    expect(pdfContent).toContain("%PDF-1.4");
    expect(pdfContent).toContain("Suresh Cashier");
  });
});
