import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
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

async function apiJson<T>(
  url: string,
  token: string,
  method: string,
  body?: unknown
): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`${method} ${url} failed (${res.status}): ${txt}`);
  }
  return (await res.json()) as T;
}

test.describe("Billing console: cancel bill with manager approval", () => {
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

  test("cancels a bill with approval, shows credit note, and updates totals card", async ({
    page,
  }) => {
    const suffix = String(Date.now()).slice(-7);
    const ownerPhone = `+91931${suffix}`;
    const managerPhone = `+91932${suffix}`;
    const managerUsername = `mgr_${suffix}`;
    const managerPin = "4321";

    // 1. Owner signs up and completes onboarding Step 1
    await page.goto("/signup");
    await page.getByLabel(/business name/i).fill(`BillingCafe ${suffix}`);
    await page.getByLabel(/owner name/i).fill("Billing Owner");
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

    await page.getByLabel(/outlet name/i).fill("Koramangala");
    await page.getByLabel(/outlet address/i).fill("80 Feet Road");
    await page.getByRole("button", { name: /^next$/i }).click();
    await expect(page.getByText("Step 2 of 4")).toBeVisible();
    await page.getByRole("button", { name: /skip setup/i }).click();
    await page.waitForURL("**/app");

    // 2. Owner creates a Manager via /app/staff so Manager can approve cancellation
    await page.goto("/app/staff");
    await page.getByRole("button", { name: /add staff/i }).click();
    await page.getByLabel(/^name$/i).fill("Store Manager");
    await page.getByLabel(/phone/i).fill(managerPhone);
    await page.getByLabel(/username/i).fill(managerUsername);
    await page.getByLabel(/role/i).selectOption({ label: "Manager" });
    await page.getByLabel(/pin/i).fill(managerPin);
    await page.getByRole("button", { name: /create staff/i }).click();
    await expect(page.getByText("Store Manager")).toBeVisible();

    // 3. Get outlet code from /app/outlets and create + settle an order via API
    await page.goto("/app/outlets");
    const outletCodeText = await page
      .locator("text=/[A-Z0-9]{4,8}/")
      .first()
      .textContent();
    expect(outletCodeText).toBeTruthy();

    // Fetch outlets via dashboard proxy inside browser context to get exact outletId and code
    const outlets = await page.evaluate(async () => {
      const r = await fetch("/api/outlets");
      return r.json();
    });
    const outlet = outlets[0] as { id: string; code: string };

    // PIN login as Manager on API to seed a menu item and settle an order
    const pinLoginRes = await fetch("http://127.0.0.1:3100/auth/pin-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        outletCode: outlet.code,
        username: managerUsername,
        pin: managerPin,
      }),
    });
    expect(pinLoginRes.ok).toBe(true);
    const { accessToken } = (await pinLoginRes.json()) as {
      accessToken: string;
    };

    const channels = await apiJson<Array<{ id: string; code: string }>>(
      "http://127.0.0.1:3100/sales-channels",
      accessToken,
      "GET"
    );
    const channelCode = channels[0].code;

    const category = await apiJson<{ id: string }>(
      "http://127.0.0.1:3100/categories",
      accessToken,
      "POST",
      { name: "Beverages" }
    );

    const taxRules = await apiJson<Array<{ id: string }>>(
      "http://127.0.0.1:3100/tax-rules",
      accessToken,
      "GET"
    );
    const taxRuleId = taxRules[0].id;

    const item = await apiJson<{
      id: string;
      variants: Array<{ id: string }>;
    }>("http://127.0.0.1:3100/items", accessToken, "POST", {
      categoryId: category.id,
      taxRuleId,
      name: "Filter Coffee",
      foodType: "VEG",
      variants: [{ name: "Regular", pricePaise: 20000 }],
    });

    const order = await apiJson<{
      id: string;
      version: number;
      totals: { grandTotalPaise: number };
    }>("http://127.0.0.1:3100/orders", accessToken, "POST", {
      clientId: randomUUID(),
      outletId: outlet.id,
      channelCode,
      orderType: "TAKEAWAY",
      items: [
        {
          clientId: randomUUID(),
          variantId: item.variants[0].id,
          qty: 1,
        },
      ],
    });

    const settled = await apiJson<{
      invoice: { id: string; invoiceNumber: string };
    }>(`http://127.0.0.1:3100/orders/${order.id}/settle`, accessToken, "POST", {
      version: order.version,
      payments: [
        {
          clientId: randomUUID(),
          method: "CASH",
          amountPaise: order.totals.grandTotalPaise,
          tenderedPaise: order.totals.grandTotalPaise,
        },
      ],
    });

    // 4. Open /app/billing, verify Today card & invoice row, cancel with approval
    await page.goto("/app/billing");
    await expect(page.getByTestId("today-bills-count")).toHaveText("1");
    await expect(page.getByTestId("today-net-sales")).not.toHaveText("₹0.00");
    await expect(page.getByText(settled.invoice.invoiceNumber)).toBeVisible();

    await page.getByText(settled.invoice.invoiceNumber).click();
    await expect(page.getByRole("button", { name: /cancel bill/i })).toBeVisible();

    await page.getByRole("button", { name: /cancel bill/i }).click();
    await page.getByLabel(/cancellation reason/i).fill("Customer cancelled order");
    await page.getByLabel(/manager username/i).fill(managerUsername);
    await page.getByLabel(/manager pin/i).fill(managerPin);
    await page.getByRole("button", { name: /approve & cancel bill/i }).click();

    // 5. Confirm credit note appears and totals card updates
    await expect(page.getByText(/credit note .* issued/i)).toBeVisible();
    await expect(page.getByText(/^[A-Z0-9]+-CN\//).first()).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(page.getByTestId("today-bills-count")).toHaveText("0");
    await expect(page.getByTestId("today-net-sales")).toHaveText("₹0.00");
  });
});
