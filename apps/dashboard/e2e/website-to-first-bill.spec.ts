import { spawn, type ChildProcess } from "node:child_process";
import { randomInt } from "node:crypto";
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

test.describe("Website Pricing -> Trial Signup -> Wizard -> POS First Bill", () => {
  let apiProc: ChildProcess | null = null;
  let marketingProc: ChildProcess | null = null;
  let dashboardProc: ChildProcess | null = null;
  let posProc: ChildProcess | null = null;
  const otpWatcher = new OtpLogWatcher();

  test.beforeAll(async () => {
    const fileEnv = loadRootEnv();
    const sharedEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ...fileEnv,
      NODE_ENV: "development",
      OTP_PROVIDER: "console",
      EMAIL_PROVIDER: "console",
      OTP_RATE_LIMIT_IP_MAX: "1000",
    };

    const apiDir = path.resolve(__dirname, "../../api");
    apiProc = spawn("node", ["dist/main.js"], {
      cwd: apiDir,
      env: { ...sharedEnv, PORT: "3120" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    apiProc.stdout?.on("data", (d) => otpWatcher.append(String(d)));
    apiProc.stderr?.on("data", (d) => otpWatcher.append(String(d)));

    const webDir = path.resolve(__dirname, "../../web");
    const webNextBin = path.resolve(webDir, "node_modules/next/dist/bin/next");
    marketingProc = spawn("node", [webNextBin, "start", "-p", "3121", "-H", "127.0.0.1"], {
      cwd: webDir,
      env: {
        ...sharedEnv,
        NODE_ENV: "production",
        API_BASE_URL: "http://127.0.0.1:3120",
      },
      stdio: "ignore",
    });

    const dashboardDir = path.resolve(__dirname, "..");
    const dashNextBin = path.resolve(dashboardDir, "node_modules/next/dist/bin/next");
    dashboardProc = spawn("node", [dashNextBin, "start", "-p", "3122", "-H", "127.0.0.1"], {
      cwd: dashboardDir,
      env: {
        ...sharedEnv,
        NODE_ENV: "production",
        NEXT_PUBLIC_API_URL: "http://127.0.0.1:3120",
        API_INTERNAL_URL: "http://127.0.0.1:3120",
      },
      stdio: "ignore",
    });

    const posDir = path.resolve(__dirname, "../../pos");
    posProc = spawn(
      "pnpm",
      ["exec", "vite", "--host", "127.0.0.1", "--port", "3123", "--strictPort"],
      {
        cwd: posDir,
        shell: true,
        env: {
          ...sharedEnv,
          VITE_API_ORIGIN: "http://127.0.0.1:3120",
        },
        stdio: "ignore",
      }
    );

    await Promise.all([
      waitForHttpReady("http://127.0.0.1:3120/health"),
      waitForHttpReady("http://127.0.0.1:3121/pricing"),
      waitForHttpReady("http://127.0.0.1:3122/signup"),
      waitForHttpReady("http://127.0.0.1:3123"),
    ]);
  });

  test.afterAll(async () => {
    apiProc?.kill("SIGTERM");
    marketingProc?.kill("SIGTERM");
    dashboardProc?.kill("SIGTERM");
    posProc?.kill("SIGTERM");
  });

  test("starts trial from pricing, completes wizard with sample menu, and prints first bill on POS", async ({
    page,
    context,
  }) => {
    const startedAt = Date.now();
    const phone = `+919${randomInt(100_000_000, 999_999_999)}`;
    const username = `cashier.${randomInt(1000, 9999)}`;

    // 1. Start from website /pricing with UTM parameters
    await page.goto(
      "http://127.0.0.1:3121/pricing?utm_source=e2e&utm_medium=test&utm_campaign=launch"
    );
    await expect(
      page.getByRole("heading", { name: /transparent pricing/i })
    ).toBeVisible();

    const startTrialLink = page
      .getByRole("link", { name: /start 14-day free trial/i })
      .first();
    await expect(startTrialLink).toBeVisible();
    const trialHref = await startTrialLink.getAttribute("href");
    expect(trialHref).toContain("/signup");

    // Navigate to dashboard /signup carrying the UTM query string
    const parsedTrialUrl = new URL(trialHref ?? "http://127.0.0.1:3122/signup");
    await page.goto(
      `http://127.0.0.1:3122/signup${parsedTrialUrl.search || "?utm_source=e2e"}`
    );

    // 2. Signup + OTP
    await page.getByLabel("Business name").fill("E2E Kitchen");
    await page.getByLabel("Owner name").fill("Aarav Mehta");
    await page.getByLabel("Phone number").fill(phone);
    await page.getByRole("button", { name: /send verification code/i }).click();

    const otp = await otpWatcher.waitForOtp(phone);
    await page.getByLabel(/verification code|otp/i).fill(otp);
    await page.getByRole("button", { name: /verify and create account/i }).click();

    await page.waitForURL(/\/onboarding/);

    // 3. Wizard Step 1: Outlet
    await page.getByRole("button", { name: /Restaurant/i }).first().click();
    await page.getByLabel("Outlet name").fill("Main Kitchen");
    await page.getByLabel("Address").fill("MG Road, Bengaluru");
    await page.getByRole("button", { name: /^Next$/i }).click();

    // 4. Wizard Step 2: Tax settings
    await expect(page.getByLabel("GSTIN (optional)")).toBeVisible();
    await page.getByRole("button", { name: /^Next$/i }).click();

    // 5. Wizard Step 3: Sample menu
    await expect(page.getByText(/Pre-filled for/i)).toBeVisible();
    await page.getByRole("button", { name: /Use sample menu & continue/i }).click();

    // 6. Wizard Step 4: Staff member
    await expect(page.getByLabel("Staff member name")).toBeVisible();
    await page.getByLabel("Staff member name").fill("Rohan Cashier");
    await page.getByLabel("Username").fill(username);
    await page.getByLabel("POS PIN (4 to 6 digits)").fill("1234");
    await page.getByRole("button", { name: /^Next$/i }).click();

    // 7. Wizard Step 5: Virtual Printer
    await expect(page.getByLabel("Printer name")).toBeVisible();
    await page.getByRole("button", { name: /Save printer/i }).click();

    // 8. Wizard Step 6: Take your first order (get outlet code + finish setup)
    await expect(page.getByText(/Your outlet code is:/i)).toBeVisible();
    const posLink = page.getByRole("link", { name: /Open POS in new tab/i });
    const posHref = await posLink.getAttribute("href");
    expect(posHref).toMatch(/\?outlet=[A-Z0-9]+/);
    const outletQuery = new URL(posHref!).search;

    await page.getByRole("button", { name: /Finish setup/i }).click();
    await page.waitForURL(/\/app/);

    // Dashboard home shows onboarding checklist
    await expect(
      page.getByRole("region", { name: /getting started checklist/i })
    ).toBeVisible();

    // 9. Open POS with pre-filled outlet code in new tab & print first bill
    const posPage = await context.newPage();
    await posPage.goto(`http://127.0.0.1:3123/${outletQuery}`);

    await expect(posPage.getByText("Staff PIN Sign In")).toBeVisible();
    await posPage.getByPlaceholder("e.g. rest_cashier").fill(username);
    for (const digit of ["1", "2", "3", "4"]) {
      await posPage.getByRole("button", { name: digit, exact: true }).click();
    }
    await posPage.getByRole("button", { name: "Sign In" }).click();

    // First-visit tips visible and dismissible
    await expect(posPage.getByTestId("pos-first-visit-tips")).toBeVisible();
    await posPage.getByRole("button", { name: "Got it" }).click();

    // Switch to Orders / Takeaway and add item from sample menu
    const ordersTab = posPage.getByRole("button", { name: "Orders", exact: true });
    if (await ordersTab.isVisible().catch(() => false)) {
      await ordersTab.click();
    }
    const takeawayBtn = posPage.getByRole("button", { name: /Takeaway/i }).first();
    if (await takeawayBtn.isVisible().catch(() => false)) {
      await takeawayBtn.click();
    }

    const paneerBtn = posPage.getByRole("button", { name: /Paneer Tikka/i }).first();
    await expect(paneerBtn).toBeVisible({ timeout: 15_000 });
    await paneerBtn.click();
    await expect(posPage.getByText(/Subtotal/i)).toBeVisible();
    await expect(posPage.getByRole("button", { name: /Send to kitchen/i })).toBeEnabled({
      timeout: 10_000,
    });
    await posPage.getByRole("button", { name: "Billing", exact: true }).click();
    await expect(posPage.getByRole("button", { name: "UPI", exact: true })).toBeVisible({
      timeout: 10_000,
    });
    await posPage.getByRole("button", { name: "UPI", exact: true }).click();
    await posPage.getByRole("button", { name: /^Settle /i }).click();

    await expect(
      posPage
        .getByTestId("pos-toast")
        .or(posPage.getByTestId("print-status-message"))
        .or(posPage.getByRole("button", { name: /Reprint/i }))
        .first()
    ).toBeVisible({ timeout: 15_000 });

    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
    console.log(`E2E_WEBSITE_TO_FIRST_BILL_SECONDS=${elapsedSec}`);
  });
});
