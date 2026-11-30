import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

function loadRootEnv(): Record<string, string> {
  const envPath = path.resolve(__dirname, "../../../.env");
  const result: Record<string, string> = {};
  if (!fs.existsSync(envPath)) {
    return result;
  }
  const raw = fs.readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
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
      if (response.status < 500) {
        return;
      }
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
    const startLength = 0;
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      const slice = this.logs.slice(startLength);
      let lastMatch: string | null = null;
      for (const match of slice.matchAll(regex)) {
        if (match[1]) {
          lastMatch = match[1];
        }
      }
      if (lastMatch) {
        return lastMatch;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error(`Timed out waiting for OTP for ${phone}`);
  }
}

test.describe("Owner creates Cashier and Cashier is blocked with 403 on restricted pages", () => {
  let apiProc: ChildProcess | null = null;
  let webProc: ChildProcess | null = null;
  const otpWatcher = new OtpLogWatcher();

  test.beforeAll(async () => {
    const fileEnv = loadRootEnv();
    const sharedEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ...fileEnv,
    };

    const apiDir = path.resolve(__dirname, "../../api");
    apiProc = spawn("node", ["dist/main.js"], {
      cwd: apiDir,
      env: {
        ...sharedEnv,
        PORT: "3100",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    apiProc.stdout?.on("data", (buf: Buffer) => {
      otpWatcher.append(buf.toString("utf8"));
    });
    apiProc.stderr?.on("data", (buf: Buffer) => {
      otpWatcher.append(buf.toString("utf8"));
    });

    await waitForHttpReady("http://127.0.0.1:3100/");

    const dashboardDir = path.resolve(__dirname, "..");
    const nextBin = path.resolve(
      dashboardDir,
      "node_modules/next/dist/bin/next"
    );
    webProc = spawn("node", [nextBin, "start", "-p", "3101"], {
      cwd: dashboardDir,
      env: {
        ...sharedEnv,
        NODE_ENV: "production",
        API_URL: "http://127.0.0.1:3100",
        COOKIE_SECURE: "false",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    await waitForHttpReady("http://localhost:3101/login");
  });

  test.afterAll(async () => {
    if (webProc && !webProc.killed) {
      webProc.kill();
    }
    if (apiProc && !apiProc.killed) {
      apiProc.kill();
    }
  });

  test("owner creates Cashier staff member and cashier session receives 403 on /app/staff and /app/outlets", async ({
    page,
  }) => {
    const suffix = String(Date.now()).slice(-7);
    const ownerPhone = `+91911${suffix}`;
    const cashierPhone = `+91922${suffix}`;
    const cashierUsername = `cashier_${suffix}`;

    // 1. Owner signs up and completes onboarding
    await page.goto("/signup");
    await page.getByLabel(/business name/i).fill(`Bistro ${suffix}`);
    await page.getByLabel(/owner name/i).fill("Test Owner");
    await page.getByLabel(/phone number/i).fill(ownerPhone);
    await page.getByRole("button", { name: /send verification code/i }).click();

    await expect(
      page.getByText(/we sent a 6-digit verification code/i)
    ).toBeVisible();
    const signupOtp = await otpWatcher.waitForOtp(ownerPhone);

    await page.getByLabel(/verification code/i).fill(signupOtp);
    await page
      .getByRole("button", { name: /verify and create account/i })
      .click();

    await page.waitForURL("**/onboarding");

    // Create first outlet in onboarding Step 1, then skip remaining setup
    await page.getByLabel(/outlet name/i).fill("Main Outlet");
    await page.getByLabel(/outlet address/i).fill("MG Road, Bengaluru");
    await page.getByRole("button", { name: /^next$/i }).click();
    await expect(page.getByText("Step 2 of 4")).toBeVisible();

    await page.getByRole("button", { name: /skip setup/i }).click();
    await page.waitForURL("**/app");

    // 2. Owner opens Staff page and creates a Cashier
    await page.getByRole("link", { name: "Staff" }).click();
    await page.waitForURL("**/app/staff");

    await page.getByRole("button", { name: /add staff/i }).click();
    await page.getByLabel(/^name$/i).fill("Kiran Cashier");
    await page.getByLabel(/username/i).fill(cashierUsername);
    await page.getByLabel(/phone/i).fill(cashierPhone);
    await page.getByLabel(/role/i).selectOption({ label: "Cashier" });
    await page.getByLabel(/pos pin/i).fill("2468");
    await page.getByRole("button", { name: /create staff/i }).click();

    await expect(page.getByText("Kiran Cashier")).toBeVisible();
    await expect(page.getByText(cashierUsername)).toBeVisible();

    // 3. Sign out as Owner and sign in as Cashier
    await page.getByRole("button", { name: /sign out/i }).click();
    await page.waitForURL("**/login");

    await page.getByLabel(/phone number/i).fill(cashierPhone);
    await page.getByRole("button", { name: /send verification code/i }).click();
    await expect(
      page.getByText(/we sent a 6-digit verification code/i)
    ).toBeVisible();
    const cashierOtp = await otpWatcher.waitForOtp(cashierPhone);

    await page.getByLabel(/verification code/i).fill(cashierOtp);
    await page.getByRole("button", { name: /verify and sign in/i }).click();
    await page.waitForURL("**/app");

    // Cashier sidebar only shows Dashboard
    await expect(page.getByRole("link", { name: "Dashboard" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Staff" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Outlets" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Settings" })).toHaveCount(0);

    // 4. Direct navigation to /app/staff, /app/outlets, and /app/settings returns 403 page
    const staffResponse = await page.goto("/app/staff");
    expect(staffResponse?.status()).toBe(403);
    await expect(page.getByText(/403 — access denied/i)).toBeVisible();

    const outletsResponse = await page.goto("/app/outlets");
    expect(outletsResponse?.status()).toBe(403);
    await expect(page.getByText(/403 — access denied/i)).toBeVisible();

    const settingsResponse = await page.goto("/app/settings");
    expect(settingsResponse?.status()).toBe(403);
    await expect(page.getByText(/403 — access denied/i)).toBeVisible();
  });

  test("resumes onboarding wizard at saved step after closing the browser", async ({
    browser,
  }) => {
    const suffix = String(Date.now()).slice(-7);
    const ownerPhone = `+91933${suffix}`;

    // Context 1: Owner signs up, completes Step 1, reaches Step 2, then closes browser context
    const context1 = await browser.newContext();
    const page1 = await context1.newPage();

    await page1.goto("http://localhost:3101/signup");
    await page1.getByLabel(/business name/i).fill(`Resume Cafe ${suffix}`);
    await page1.getByLabel(/owner name/i).fill("Resume Owner");
    await page1.getByLabel(/phone number/i).fill(ownerPhone);
    await page1.getByRole("button", { name: /send verification code/i }).click();

    const signupOtp = await otpWatcher.waitForOtp(ownerPhone);
    await page1.getByLabel(/verification code/i).fill(signupOtp);
    await page1
      .getByRole("button", { name: /verify and create account/i })
      .click();

    await page1.waitForURL("**/onboarding");
    await page1.getByLabel(/outlet name/i).fill("Resume Outlet");
    await page1.getByLabel(/outlet address/i).fill("Indiranagar 12th Main");
    await page1.getByRole("button", { name: /^next$/i }).click();
    await expect(page1.getByText("Step 2 of 4")).toBeVisible();

    await context1.close();

    // Context 2: Fresh browser session logs back in and resumes directly at Step 2
    const context2 = await browser.newContext();
    const page2 = await context2.newPage();

    await page2.goto("http://localhost:3101/login");
    await page2.getByLabel(/phone number/i).fill(ownerPhone);
    await page2.getByRole("button", { name: /send verification code/i }).click();

    await expect(
      page2.getByText(/we sent a 6-digit verification code/i)
    ).toBeVisible();
    const loginOtp = await otpWatcher.waitForOtp(ownerPhone);

    await page2.getByLabel(/verification code/i).fill(loginOtp);
    await page2.getByRole("button", { name: /verify and sign in/i }).click();

    await page2.waitForURL("**/onboarding");
    await expect(page2.getByText("Step 2 of 4")).toBeVisible();
    await expect(page2.getByLabel(/gstin/i)).toBeVisible();

    await context2.close();
  });
});
