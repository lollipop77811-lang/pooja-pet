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

test.describe("Menu items management and live Price preview", () => {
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

  test("creates an item with two variants and an Online price, and verifies 5% GST preview numbers", async ({
    page,
  }) => {
    const suffix = String(Date.now()).slice(-7);
    const ownerPhone = `+91933${suffix}`;

    // 1. Owner signs up and creates first outlet
    await page.goto("/signup");
    await page.getByLabel(/business name/i).fill(`Menu Bistro ${suffix}`);
    await page.getByLabel(/owner name/i).fill("Menu Owner");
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
    await page.getByLabel(/outlet name/i).fill("Flagship Kitchen");
    await page.getByLabel(/outlet address/i).fill("Indiranagar, Bengaluru");
    await page.getByRole("button", { name: /^next$/i }).click();
    await expect(page.getByText("Step 2 of 4")).toBeVisible();

    await page.getByRole("button", { name: /skip setup/i }).click();
    await page.waitForURL("**/app");

    // 2. Create a category in /app/menu/settings
    await page.goto("/app/menu/settings");
    await page.getByRole("button", { name: /add category/i }).first().click();
    await page.getByLabel(/category name/i).fill("Starters");
    await page.locator("form").getByRole("button", { name: /add category/i }).click();
    await expect(page.getByText('Added category "Starters"')).toBeVisible();

    // 3. Go to /app/menu and open Add item drawer
    await page.goto("/app/menu");
    await page.getByRole("button", { name: /add item/i }).click();

    await page.getByLabel(/item name/i).fill("Paneer Tikka");
    await page.getByLabel(/variant 1 name/i).fill("Half");
    await page.getByLabel(/variant 1 default price/i).fill("200.00");
    await page.getByLabel(/variant 1 online price/i).fill("220.00");

    await page.getByRole("button", { name: /add variant/i }).click();
    await page.getByLabel(/variant 2 name/i).fill("Full");
    await page.getByLabel(/variant 2 default price/i).fill("400.00");

    // 4. Verify live Price preview for 5% GST exclusive
    const halfDineIn = page.getByTestId("preview-Half-Dine-in");
    await expect(halfDineIn).toContainText("₹200.00");
    await expect(halfDineIn).toContainText("₹5.00 + ₹5.00 (₹10.00)");
    await expect(halfDineIn).toContainText("₹210.00");

    const halfOnline = page.getByTestId("preview-Half-Online");
    await expect(halfOnline).toContainText("₹220.00");
    await expect(halfOnline).toContainText("₹5.50 + ₹5.50 (₹11.00)");
    await expect(halfOnline).toContainText("₹231.00");

    const fullDineIn = page.getByTestId("preview-Full-Dine-in");
    await expect(fullDineIn).toContainText("₹400.00");
    await expect(fullDineIn).toContainText("₹10.00 + ₹10.00 (₹20.00)");
    await expect(fullDineIn).toContainText("₹420.00");

    // 5. Toggle "Prices include GST" and verify inclusive breakdown (200.00 at 5% inclusive)
    await page.getByLabel(/prices include gst/i).check();
    await expect(halfDineIn).toContainText("₹190.48");
    await expect(halfDineIn).toContainText("₹4.76 + ₹4.76 (₹9.52)");
    await expect(halfDineIn).toContainText("₹200.00");

    // Uncheck back to exclusive and create item
    await page.getByLabel(/prices include gst/i).uncheck();
    await page.getByRole("button", { name: /create item/i }).click();

    await expect(page.getByText('Created "Paneer Tikka"')).toBeVisible();
    await expect(page.getByText("Paneer Tikka", { exact: true })).toBeVisible();
    await expect(page.getByText(/2 variants · ₹200\.00 – ₹400\.00/)).toBeVisible();
  });
});
