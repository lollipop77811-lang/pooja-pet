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

test.describe("Kitchen Settings (/app/settings/kitchen)", () => {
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
      env: {
        ...sharedEnv,
        PORT: "3101",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    apiProc.stdout?.on("data", (buf: Buffer) => {
      otpWatcher.append(buf.toString("utf8"));
    });
    apiProc.stderr?.on("data", (buf: Buffer) => {
      otpWatcher.append(buf.toString("utf8"));
    });

    await waitForHttpReady("http://127.0.0.1:3101/");

    const dashboardDir = path.resolve(__dirname, "..");
    const nextBin = path.resolve(
      dashboardDir,
      "node_modules/next/dist/bin/next"
    );
    webProc = spawn("node", [nextBin, "start", "-p", "3102"], {
      cwd: dashboardDir,
      env: {
        ...sharedEnv,
        NEXT_PUBLIC_API_URL: "http://127.0.0.1:3101",
        API_INTERNAL_URL: "http://127.0.0.1:3101",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    await waitForHttpReady("http://127.0.0.1:3102/login");
  });

  test.afterAll(() => {
    webProc?.kill("SIGTERM");
    apiProc?.kill("SIGTERM");
  });

  test.use({ baseURL: "http://127.0.0.1:3102" });

  test("routes Beverages category to a Bar station with its own printer and verifies preview sends Cold Coffee to Bar", async ({
    page,
  }) => {
    const suffix = String(Date.now()).slice(-7);
    const ownerPhone = `+91941${suffix}`;

    // 1. Owner signs up and completes onboarding Step 1
    await page.goto("/signup");
    await page.getByLabel(/business name/i).fill(`KitchenCafe ${suffix}`);
    await page.getByLabel(/owner name/i).fill("Kitchen Owner");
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

    await page.getByLabel(/outlet name/i).fill("Indiranagar");
    await page.getByLabel(/outlet address/i).fill("100 Feet Road");
    await page.getByRole("button", { name: /^next$/i }).click();
    await expect(page.getByText("Step 2 of 4")).toBeVisible();
    await page.getByRole("button", { name: /skip setup/i }).click();
    await page.waitForURL("**/app");

    // 2. Seed a KOT printer, a Beverages category, and a Cold Coffee item via authenticated dashboard proxy
    const seedResult = await page.evaluate(async () => {
      const outletsRes = await fetch("/api/outlets");
      const outlets = (await outletsRes.json()) as Array<{ id: string }>;
      const outletId = outlets[0].id;

      await fetch(`/api/outlets/${outletId}/printers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Bar KOT Printer",
          role: "KOT",
          connection: "LAN",
          host: "192.168.1.50",
          port: 9100,
          paperWidth: 80,
        }),
      });

      const catRes = await fetch("/api/menu-setup/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Beverages" }),
      });
      const category = (await catRes.json()) as { id: string };

      const taxRes = await fetch("/api/menu-setup/tax-rules");
      const taxRules = (await taxRes.json()) as Array<{ id: string }>;

      const itemRes = await fetch("/api/menu/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          categoryId: category.id,
          taxRuleId: taxRules[0].id,
          name: "Cold Coffee",
          foodType: "VEG",
          variants: [{ name: "Tall", pricePaise: 18000 }],
        }),
      });
      if (!itemRes.ok) {
        throw new Error(`Item create failed: ${await itemRes.text()}`);
      }

      return { outletId };
    });
    expect(seedResult.outletId).toBeTruthy();

    // 3. Open /app/settings/kitchen
    await page.goto("/app/settings/kitchen");
    await expect(page.getByText("Kitchen & Stations")).toBeVisible();

    // 4. Add "Bar" station and link "Bar KOT Printer" to it
    await page.getByLabel("New station name").fill("Bar");
    await page.getByRole("button", { name: "Add Station" }).click();
    await expect(page.getByTestId("station-card-Bar")).toBeVisible();

    await page.getByLabel("Link Bar KOT Printer to Bar").click();
    await expect(page.getByText(/Updated printers for Bar/i)).toBeVisible();
    await expect(page.getByLabel("Link Bar KOT Printer to Bar")).toBeChecked();

    // 5. Route Beverages category to Bar and save
    await page
      .getByLabel("Route category Beverages")
      .selectOption({ label: "Bar" });
    await page.getByTestId("save-routing-btn").click();
    await expect(page.getByText("Kitchen routing saved.")).toBeVisible();

    // 6. Verify preview sends Cold Coffee to Bar + Bar KOT Printer
    const pickBtn = page.getByTestId("preview-pick-Cold Coffee");
    await expect(pickBtn).toBeVisible();
    const previewRow = page.getByTestId("preview-row-Cold Coffee");
    if ((await previewRow.count()) === 0) {
      await pickBtn.click();
    }
    await expect(previewRow).toContainText("Station: Bar");
    await expect(previewRow).toContainText("Printers: Bar KOT Printer");
  });
});
