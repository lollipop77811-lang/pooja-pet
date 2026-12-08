import { execSync, spawn, type ChildProcess } from "node:child_process";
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

function getLastMonthRangeIst(): { fromDate: string; toDate: string; midDate: string } {
  const todayIst = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  const [y, m] = todayIst.split("-").map(Number);
  const firstOfThisMonth = new Date(Date.UTC(y, m - 1, 1));
  const lastOfPrevMonth = new Date(firstOfThisMonth.getTime() - 86_400_000);
  const prevY = lastOfPrevMonth.getUTCFullYear();
  const prevM = String(lastOfPrevMonth.getUTCMonth() + 1).padStart(2, "0");
  const prevLastD = String(lastOfPrevMonth.getUTCDate()).padStart(2, "0");
  return {
    fromDate: `${prevY}-${prevM}-01`,
    toDate: `${prevY}-${prevM}-${prevLastD}`,
    midDate: `${prevY}-${prevM}-15`,
  };
}

test.describe("Reports (/app/reports)", () => {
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
      env: { ...sharedEnv, PORT: "3103" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    apiProc.stdout?.on("data", (buf: Buffer) => otpWatcher.append(buf.toString("utf8")));
    apiProc.stderr?.on("data", (buf: Buffer) => otpWatcher.append(buf.toString("utf8")));
    await waitForHttpReady("http://127.0.0.1:3103/");

    const dashboardDir = path.resolve(__dirname, "..");
    const nextBin = path.resolve(dashboardDir, "node_modules/next/dist/bin/next");
    webProc = spawn("node", [nextBin, "start", "-p", "3104"], {
      cwd: dashboardDir,
      env: {
        ...sharedEnv,
        NEXT_PUBLIC_API_URL: "http://127.0.0.1:3103",
        API_INTERNAL_URL: "http://127.0.0.1:3103",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForHttpReady("http://127.0.0.1:3104/login");
  });

  test.afterAll(() => {
    webProc?.kill("SIGTERM");
    apiProc?.kill("SIGTERM");
  });

  test.use({ baseURL: "http://127.0.0.1:3104" });

  test("opens daily sales report for last month, verifies total matches API, and downloads Excel file", async ({
    page,
  }) => {
    const suffix = String(Date.now()).slice(-7);
    const ownerPhone = `+91942${suffix}`;

    // 1. Sign up & complete onboarding
    await page.goto("/signup");
    await page.getByLabel(/business name/i).fill(`Demo Restaurant ${suffix}`);
    await page.getByLabel(/owner name/i).fill("Reports Owner");
    await page.getByLabel(/phone number/i).fill(ownerPhone);
    await page.getByRole("button", { name: /send verification code/i }).click();
    await expect(page.getByText(/we sent a 6-digit verification code/i)).toBeVisible();

    const otp = await otpWatcher.waitForOtp(ownerPhone);
    await page.getByLabel(/verification code/i).fill(otp);
    await page.getByRole("button", { name: /verify and create account/i }).click();
    await page.waitForURL("**/onboarding");

    await page.getByLabel(/outlet name/i).fill("Koramangala");
    await page.getByLabel(/outlet address/i).fill("80 Feet Road");
    await page.getByRole("button", { name: /^next$/i }).click();
    await expect(page.getByText("Step 2 of 4")).toBeVisible();
    await page.getByRole("button", { name: /skip setup/i }).click();
    await page.waitForURL("**/app");

    // 2. Seed one settled order via API and stamp it to last month's midDate
    const loginRes = await fetch("http://127.0.0.1:3103/auth/login/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: ownerPhone }),
    });
    expect(loginRes.ok).toBe(true);
    const loginOtp = await otpWatcher.waitForOtp(ownerPhone);
    const verifyRes = await fetch("http://127.0.0.1:3103/auth/login/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: ownerPhone, otp: loginOtp }),
    });
    const authData = (await verifyRes.json()) as {
      accessToken: string;
      user: { tenantId: string };
    };
    const token = authData.accessToken;
    const tenantId = authData.user.tenantId;

    const outletsRes = await fetch("http://127.0.0.1:3103/outlets", {
      headers: { Authorization: `Bearer ${token}` },
    });
    const outlets = (await outletsRes.json()) as Array<{ id: string }>;
    const outletId = outlets[0].id;

    // Fetch default tax rule, create category and item
    const taxRes = await fetch("http://127.0.0.1:3103/tax-rules", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(taxRes.ok).toBe(true);
    const taxRules = (await taxRes.json()) as Array<{ id: string; rateBp: number }>;
    const taxRule = taxRules.find((r) => r.rateBp === 500) ?? taxRules[0];
    expect(taxRule).toBeTruthy();

    const catRes = await fetch("http://127.0.0.1:3103/categories", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ name: "Mains", sortOrder: 1 }),
    });
    expect(catRes.ok).toBe(true);
    const category = (await catRes.json()) as { id: string };

    const itemRes = await fetch("http://127.0.0.1:3103/items", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        categoryId: category.id,
        name: "Paneer Tikka",
        foodType: "VEG",
        taxRuleId: taxRule.id,
        variants: [{ name: "Full", pricePaise: 20000 }],
      }),
    });
    expect(itemRes.ok).toBe(true);
    const item = (await itemRes.json()) as { variants: Array<{ id: string }> };

    const orderRes = await fetch("http://127.0.0.1:3103/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        clientId: randomUUID(),
        outletId,
        orderType: "TAKEAWAY",
        channelCode: "TAKEAWAY",
        items: [{ clientId: randomUUID(), variantId: item.variants[0].id, qty: 1 }],
      }),
    });
    const order = (await orderRes.json()) as {
      id: string;
      version: number;
      totals: { grandTotalPaise: number };
    };

    const settleRes = await fetch(`http://127.0.0.1:3103/orders/${order.id}/settle`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        version: order.version,
        payments: [
          {
            clientId: randomUUID(),
            method: "CASH",
            amountPaise: order.totals.grandTotalPaise,
            tenderedPaise: order.totals.grandTotalPaise,
          },
        ],
      }),
    });
    expect(settleRes.ok).toBe(true);

    const { fromDate, toDate, midDate } = getLastMonthRangeIst();
    const repoRoot = path.resolve(__dirname, "../../..");
    execSync(
      `docker compose exec -T postgres psql -U app -d restaurant -c "UPDATE invoice SET business_date = '${midDate}' WHERE tenant_id = '${tenantId}'::uuid; UPDATE pos_order SET business_date = '${midDate}' WHERE tenant_id = '${tenantId}'::uuid;"`,
      { cwd: repoRoot, stdio: "inherit" },
    );

    // Fetch expected API total directly
    const apiReportRes = await fetch(
      `http://127.0.0.1:3103/reports/daily-sales?outletIds=${outletId}&fromDate=${fromDate}&toDate=${toDate}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    expect(apiReportRes.ok).toBe(true);
    const apiReport = (await apiReportRes.json()) as {
      totals: { grandTotalPaise: number; bills: number };
    };
    expect(apiReport.totals.bills).toBe(1);

    // 3. Open /app/reports -> Daily Sales -> select Last month
    await page.goto("/app/reports");
    await page.getByRole("link", { name: /daily sales/i }).click();
    await page.waitForURL("**/app/reports/daily-sales");

    await page.getByRole("button", { name: "Last month" }).click();

    const totalsRow = page.getByTestId("report-totals-row");
    await expect(totalsRow).toBeVisible();
    await expect(totalsRow).toContainText("₹210.00");

    // 4. Download Excel file
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: /excel/i }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toContain(".xlsx");
    const downloadedPath = await download.path();
    expect(downloadedPath).toBeTruthy();
    expect(fs.statSync(downloadedPath!).size).toBeGreaterThan(500);
  });
});
