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
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      let lastMatch: string | null = null;
      for (const match of this.logs.matchAll(regex)) {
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

test.describe("Add-ons, Cashier outlet availability toggle, and 403 on /app/menu/settings", () => {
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

  test("cashier can toggle availability on /app/menu/availability but gets 403 on /app/menu/settings", async ({
    page,
  }) => {
    const suffix = String(Date.now()).slice(-7);
    const ownerPhone = `+91944${suffix}`;
    const cashierPhone = `+91955${suffix}`;
    const cashierUsername = `cashier_${suffix}`;

    // 1. Owner signs up and creates first outlet
    await page.goto("/signup");
    await page.getByLabel(/business name/i).fill(`Stock Bistro ${suffix}`);
    await page.getByLabel(/owner name/i).fill("Stock Owner");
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
    await page.getByLabel(/outlet name/i).fill("Main Kitchen");
    await page.getByLabel(/outlet address/i).fill("Koramangala, Bengaluru");
    await page.getByRole("button", { name: /^next$/i }).click();
    await expect(page.getByText("Step 2 of 4")).toBeVisible();
    await page.getByRole("button", { name: /skip setup/i }).click();
    await page.waitForURL("**/app");

    // 2. Owner creates an add-on group, category, and item
    await page.goto("/app/menu/addons");
    await page.getByRole("button", { name: /add add-on group/i }).first().click();
    await page.getByLabel(/group name/i).fill("Extra Toppings");
    await page.getByLabel(/option 1 name/i).fill("Extra Cheese");
    await page.getByLabel(/option 1 price/i).fill("40.00");
    await page.getByRole("button", { name: /create group/i }).click();
    await expect(page.getByText('Created add-on group "Extra Toppings"')).toBeVisible();

    await page.goto("/app/menu/settings");
    await page.getByRole("button", { name: /add category/i }).first().click();
    await page.getByLabel(/category name/i).fill("Pizzas");
    await page.locator("form").getByRole("button", { name: /add category/i }).click();
    await expect(page.getByText('Added category "Pizzas"')).toBeVisible();

    await page.goto("/app/menu");
    await page.getByRole("button", { name: /add item/i }).click();
    await page.getByLabel(/item name/i).fill("Margherita Pizza");
    await page.getByLabel(/variant 1 default price/i).fill("250.00");
    await page.getByLabel("Extra Toppings").check();
    await page.getByRole("button", { name: /create item/i }).click();
    await expect(page.getByText('Created "Margherita Pizza"')).toBeVisible();

    // 3. Owner creates a Cashier staff member assigned to Main Kitchen
    await page.goto("/app/staff");
    await page.getByRole("button", { name: /add staff/i }).click();
    await page.getByLabel(/^name$/i).fill("Riya Cashier");
    await page.getByLabel(/username/i).fill(cashierUsername);
    await page.getByLabel(/phone/i).fill(cashierPhone);
    await page.getByLabel(/role/i).selectOption({ label: "Cashier" });
    await page.getByLabel(/pos pin/i).fill("2468");
    await page.getByRole("button", { name: /create staff/i }).click();
    await expect(page.getByText("Riya Cashier")).toBeVisible();

    // 4. Sign out and sign in as Cashier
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

    // 5. Cashier toggles availability on /app/menu/availability
    await page.goto("/app/menu/availability");
    const toggleBtn = page.getByRole("button", {
      name: /toggle margherita pizza availability/i,
    });
    await expect(toggleBtn).toHaveText(/in stock/i);
    await toggleBtn.click();
    await expect(toggleBtn).toHaveText(/out of stock/i);
    await expect(page.getByRole("button", { name: /unavailable \(1\)/i })).toBeVisible();

    // 6. Cashier gets 403 on /app/menu/settings
    const settingsResponse = await page.goto("/app/menu/settings");
    expect(settingsResponse?.status()).toBe(403);
    await expect(page.getByText(/403 — access denied/i)).toBeVisible();
  });
});
