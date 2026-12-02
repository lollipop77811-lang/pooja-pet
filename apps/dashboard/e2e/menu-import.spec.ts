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

function build100RowCsv(): Buffer {
  const lines = [
    "Category,Item Name,Description,Food Type,GST %,Variant Name,Price (Rs)",
  ];
  for (let i = 1; i <= 100; i++) {
    const category = `Category ${Math.ceil(i / 20)}`;
    const foodType = i % 2 === 0 ? "VEG" : "NON_VEG";
    const price = `${100 + i}.00`;
    lines.push(`${category},Dish ${i},Item ${i} desc,${foodType},5,Regular,${price}`);
  }
  return Buffer.from(lines.join("\n"), "utf8");
}

test.describe("Bulk menu import 3-step flow", () => {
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

  test("uploads a 100-row fixture, previews, confirms, and verifies items in /app/menu", async ({
    page,
  }) => {
    const suffix = String(Date.now()).slice(-7);
    const ownerPhone = `+91966${suffix}`;

    // 1. Owner signs up and creates first outlet
    await page.goto("/signup");
    await page.getByLabel(/business name/i).fill(`Import Bistro ${suffix}`);
    await page.getByLabel(/owner name/i).fill("Import Owner");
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
    await page.getByLabel(/outlet name/i).fill("Import Kitchen");
    await page.getByLabel(/outlet address/i).fill("HSR Layout, Bengaluru");
    await page.getByRole("button", { name: /^next$/i }).click();
    await expect(page.getByText("Step 2 of 4")).toBeVisible();
    await page.getByRole("button", { name: /skip setup/i }).click();
    await page.waitForURL("**/app");

    // 2. Navigate to /app/menu/import and upload 100-row CSV
    await page.goto("/app/menu/import");
    await expect(page.getByText(/maximum file size/i)).toBeVisible();

    await page.getByLabel(/upload menu file/i).setInputFiles({
      name: "menu-100.csv",
      mimeType: "text/csv",
      buffer: build100RowCsv(),
    });

    // 3. Preview step
    await expect(page.getByText(/preview for/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /all \(100\)/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /ok \(100\)/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /errors \(0\)/i })).toBeVisible();

    // 4. Confirm import
    await page.getByRole("button", { name: /confirm import/i }).click();
    await expect(page.getByText("Menu import complete")).toBeVisible();

    // 5. Navigate to /app/menu and verify imported items & prices
    await page.getByRole("link", { name: /view menu/i }).click();
    await page.waitForURL("**/app/menu");

    await expect(page.getByText("Dish 1", { exact: true })).toBeVisible();
    await expect(page.getByText(/1 variant · ₹101\.00/)).toBeVisible();
    await expect(page.getByText("Dish 100", { exact: true })).toBeVisible();
    await expect(page.getByText(/1 variant · ₹200\.00/)).toBeVisible();
  });
});
