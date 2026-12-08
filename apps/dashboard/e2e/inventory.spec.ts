import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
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

test.describe("Inventory (/app/inventory)", () => {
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
      env: { ...sharedEnv, PORT: "3105" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    apiProc.stdout?.on("data", (buf: Buffer) => otpWatcher.append(buf.toString("utf8")));
    apiProc.stderr?.on("data", (buf: Buffer) => otpWatcher.append(buf.toString("utf8")));
    await waitForHttpReady("http://127.0.0.1:3105/");

    const dashboardDir = path.resolve(__dirname, "..");
    const nextBin = path.resolve(dashboardDir, "node_modules/next/dist/bin/next");
    webProc = spawn("node", [nextBin, "start", "-p", "3106"], {
      cwd: dashboardDir,
      env: {
        ...sharedEnv,
        NEXT_PUBLIC_API_URL: "http://127.0.0.1:3105",
        API_INTERNAL_URL: "http://127.0.0.1:3105",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForHttpReady("http://127.0.0.1:3106/login");
  });

  test.afterAll(() => {
    webProc?.kill("SIGTERM");
    apiProc?.kill("SIGTERM");
  });

  test.use({ baseURL: "http://127.0.0.1:3106" });

  test("creates an ingredient, posts a purchase, adds a recipe, sells the dish via API, and sees stock drop", async ({
    page,
  }) => {
    const suffix = String(Date.now()).slice(-7);
    const ownerPhone = `+91943${suffix}`;

    // 1. Sign up & onboard
    await page.goto("/signup");
    await page.getByLabel(/business name/i).fill(`Inv Kitchen ${suffix}`);
    await page.getByLabel(/owner name/i).fill("Inv Owner");
    await page.getByLabel(/phone number/i).fill(ownerPhone);
    await page.getByRole("button", { name: /send verification code/i }).click();
    await expect(page.getByText(/we sent a 6-digit verification code/i)).toBeVisible();
    const otp = await otpWatcher.waitForOtp(ownerPhone);
    await page.getByLabel(/verification code/i).fill(otp);
    await page.getByRole("button", { name: /verify and create account/i }).click();
    await page.waitForURL("**/onboarding");
    await page.getByLabel(/outlet name/i).fill("Indiranagar");
    await page.getByLabel(/outlet address/i).fill("100 Feet Road");
    await page.getByRole("button", { name: /^next$/i }).click();
    await page.getByRole("button", { name: /skip setup/i }).click();
    await page.waitForURL("**/app");

    // 2. Get API token & create menu item (Paneer Tikka) via API
    const loginRes = await fetch("http://127.0.0.1:3105/auth/login/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: ownerPhone }),
    });
    expect(loginRes.ok).toBe(true);
    const loginOtp = await otpWatcher.waitForOtp(ownerPhone);
    const verifyRes = await fetch("http://127.0.0.1:3105/auth/login/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: ownerPhone, otp: loginOtp }),
    });
    const authData = (await verifyRes.json()) as { accessToken: string };
    const token = authData.accessToken;

    const outletsRes = await fetch("http://127.0.0.1:3105/outlets", {
      headers: { Authorization: `Bearer ${token}` },
    });
    const outlets = (await outletsRes.json()) as Array<{ id: string }>;
    const outletId = outlets[0].id;

    const [catRes, taxRes, chanRes] = await Promise.all([
      fetch("http://127.0.0.1:3105/categories", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ name: "Starters", sortOrder: 1 }),
      }),
      fetch("http://127.0.0.1:3105/tax-rules", {
        headers: { Authorization: `Bearer ${token}` },
      }),
      fetch("http://127.0.0.1:3105/sales-channels", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    ]);
    const category = (await catRes.json()) as { id: string };
    const taxRules = (await taxRes.json()) as Array<{ id: string }>;
    const channels = (await chanRes.json()) as Array<{ code: string }>;

    const itemRes = await fetch("http://127.0.0.1:3105/items", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        categoryId: category.id,
        name: "Paneer Tikka",
        foodType: "VEG",
        taxRuleId: taxRules[0].id,
        variants: [{ name: "Half", pricePaise: 20_000 }],
      }),
    });
    expect(itemRes.ok).toBe(true);
    const createdItem = (await itemRes.json()) as {
      variants: Array<{ id: string }>;
    };
    const variantId = createdItem.variants[0].id;

    // 3. Create ingredient Paneer on /app/inventory/ingredients
    await page.goto("/app/inventory/ingredients");
    await page.getByRole("button", { name: "New ingredient" }).click();
    await page.getByLabel("Name").fill("Paneer");
    await page.getByLabel("Category").fill("Dairy");
    await page.getByRole("button", { name: "Create ingredient" }).click();
    await expect(page.getByText("Paneer")).toBeVisible();

    // 4. Create supplier & post purchase of 5 kg Paneer on /app/inventory/purchases
    await page.goto("/app/inventory/purchases");
    await page.getByRole("button", { name: /Suppliers/i }).click();
    await page.getByRole("button", { name: "New supplier" }).click();
    await page.getByLabel("Name").fill("Fresh Dairy Co");
    await page.getByRole("button", { name: "Save supplier" }).click();
    await expect(page.getByText("Fresh Dairy Co")).toBeVisible();

    await page.getByRole("button", { name: "Purchases" }).click();
    await page.getByRole("button", { name: "New purchase" }).click();
    await page.getByLabel("Quantity").fill("5");
    await page.getByLabel("Unit", { exact: true }).selectOption({ label: "kg" });
    await page.getByLabel("Unit Price (₹)").fill("400");
    await page.getByRole("button", { name: "Save & post" }).click();
    await expect(page.getByText("POSTED", { exact: true })).toBeVisible();

    // 5. Add recipe for Paneer Tikka — Half (200 g Paneer) on /app/inventory/recipes
    await page.goto("/app/inventory/recipes");
    await page.getByRole("button", { name: /Paneer Tikka — Half/i }).click();
    await page.getByRole("button", { name: "+ Paneer" }).click();
    await page.getByLabel("Quantity").fill("200");
    await page.getByLabel("Unit", { exact: true }).selectOption({ label: "g" });
    await page.getByRole("button", { name: "Save recipe" }).click();
    await expect(page.getByText("Recipe saved.")).toBeVisible();

    // 6. Sell 2 portions of Paneer Tikka via API and wait for outbox worker to deduct 400g -> 4.6 kg
    const orderRes = await fetch("http://127.0.0.1:3105/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        clientId: randomUUID(),
        outletId,
        orderType: "TAKEAWAY",
        channelCode: channels[0].code,
        items: [{ clientId: randomUUID(), variantId, qty: 2 }],
      }),
    });
    expect(orderRes.ok).toBe(true);
    const order = (await orderRes.json()) as {
      id: string;
      version: number;
      totals: { grandTotalPaise: number };
    };

    const settleRes = await fetch(`http://127.0.0.1:3105/orders/${order.id}/settle`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        version: order.version,
        payments: [
          {
            clientId: randomUUID(),
            method: "CASH",
            amountPaise: order.totals.grandTotalPaise,
          },
        ],
      }),
    });
    expect(settleRes.ok).toBe(true);

    // Wait up to 10s for BullMQ outbox worker to deduct 400g -> 4.6 kg
    await expect
      .poll(
        async () => {
          const stkRes = await fetch(
            `http://127.0.0.1:3105/stock?outletId=${outletId}`,
            { headers: { Authorization: `Bearer ${token}` } },
          );
          const list = (await stkRes.json()) as Array<{ name: string; qtyBase: string }>;
          return Number(list.find((i) => i.name === "Paneer")?.qtyBase ?? 0);
        },
        { timeout: 10_000 },
      )
      .toBe(4600);

    // 7. Verify stock drop on /app/inventory/stock
    await page.goto("/app/inventory/stock");
    const paneerRow = page.getByTestId("stock-row-Paneer");
    await expect(paneerRow).toContainText("4.6 kg");
  });
});
