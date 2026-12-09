import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

const WEBHOOK_SECRET = "rzp_e2e_webhook_secret";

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

test.describe("Subscription & Platform Billing (Dashboard)", () => {
  let apiProc: ChildProcess | null = null;
  let webProc: ChildProcess | null = null;
  const otpWatcher = new OtpLogWatcher();
  const starterRazorpayPlanId = "plan_mock_starter";

  test.beforeAll(async () => {
    const fileEnv = loadRootEnv();
    const sharedEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ...fileEnv,
      OTP_RATE_LIMIT_IP_MAX: "1000",
      RAZORPAY_KEY_ID: "rzp_test_mock",
      RAZORPAY_KEY_SECRET: "rzp_test_mock_secret",
      RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
      DISABLE_SUBSCRIPTION_WORKER: "true",
      DISABLE_TRIAL_EXPIRY_JOB: "true",
    };

    const apiDir = path.resolve(__dirname, "../../api");
    // Ensure starter plan has razorpayPlanId set for checkout
    execFileSync(
      "node",
      [
        "-e",
        `const { PrismaClient } = require('@prisma/client');
         const p = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL_MIGRATE || process.env.DATABASE_URL } } });
         p.plan.update({ where: { code: 'starter' }, data: { maxOutlets: 5, razorpayPlanId: '${starterRazorpayPlanId}' } })
           .then(() => p.$disconnect());`,
      ],
      { cwd: apiDir, env: sharedEnv },
    );

    apiProc = spawn("node", ["dist/main.js"], {
      cwd: apiDir,
      env: { ...sharedEnv, PORT: "3127" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    apiProc.stdout?.on("data", (buf: Buffer) => otpWatcher.append(buf.toString("utf8")));
    apiProc.stderr?.on("data", (buf: Buffer) => otpWatcher.append(buf.toString("utf8")));
    await waitForHttpReady("http://127.0.0.1:3127/");

    const dashboardDir = path.resolve(__dirname, "..");
    const nextBin = path.resolve(dashboardDir, "node_modules/next/dist/bin/next");
    webProc = spawn("node", [nextBin, "start", "-p", "3128"], {
      cwd: dashboardDir,
      env: {
        ...sharedEnv,
        NEXT_PUBLIC_API_URL: "http://127.0.0.1:3127",
        API_INTERNAL_URL: "http://127.0.0.1:3127",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForHttpReady("http://127.0.0.1:3128/login");
  });

  test.afterAll(() => {
    webProc?.kill("SIGTERM");
    apiProc?.kill("SIGTERM");
  });

  test("trial user sees banner, upgrades to starter with 2 outlets, sees ACTIVE, creates 2nd outlet, and is refused 3rd with upgrade dialog", async ({
    page,
  }) => {
    const suffix = String(Date.now()).slice(-7);
    const ownerPhone = `+91966${suffix}`;
    const apiDir = path.resolve(__dirname, "../../api");
    const fileEnv = loadRootEnv();

    // Mock window.Razorpay Checkout in browser
    let capturedSubscriptionId = "";
    await page.addInitScript(() => {
      (window as unknown as Record<string, unknown>).Razorpay = class {
        private opts: { subscription_id?: string; handler?: (r: unknown) => void };
        constructor(opts: { subscription_id?: string; handler?: (r: unknown) => void }) {
          this.opts = opts;
          (window as unknown as Record<string, unknown>).__lastRazorpaySubId =
            opts.subscription_id ?? "";
        }
        open() {
          this.opts.handler?.({ razorpay_payment_id: "pay_mock_e2e" });
        }
      };
    });

    // 1. Sign up Owner & onboard (1st outlet created)
    await page.goto("http://127.0.0.1:3128/signup");
    await page.getByLabel(/business name/i).fill(`Sub Cafe ${suffix}`);
    await page.getByLabel(/owner name/i).fill("Sub Owner");
    await page.getByLabel(/phone number/i).fill(ownerPhone);
    await page.getByRole("button", { name: /send verification code/i }).click();
    await expect(page.getByText(/we sent a 6-digit verification code/i)).toBeVisible();
    const otp = await otpWatcher.waitForOtp(ownerPhone);
    await page.getByLabel(/verification code/i).fill(otp);
    await page.getByRole("button", { name: /verify and create account/i }).click();
    await page.waitForURL("**/onboarding");
    await page.getByLabel(/outlet name/i).fill("Koramangala");
    await page.getByLabel(/outlet address/i).fill("80ft Road");
    await page.getByRole("button", { name: /^next$/i }).click();
    await page.getByRole("button", { name: /skip setup/i }).click();
    await page.waitForURL("**/app");

    // 2. Set trialEndsAt = now + 2 days so trial-ending-soon banner appears
    execFileSync(
      "node",
      [
        "-e",
        `const { PrismaClient } = require('@prisma/client');
         const p = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL_MIGRATE || process.env.DATABASE_URL } } });
         p.tenant.updateMany({ where: { name: 'Sub Cafe ${suffix}' }, data: { trialEndsAt: new Date(Date.now() + 2 * 86400000) } })
           .then(() => p.$disconnect());`,
      ],
      { cwd: apiDir, env: { ...process.env, ...fileEnv } },
    );

    await page.reload();
    await expect(page.getByTestId("subscription-banner-trial")).toBeVisible();
    await expect(page.getByTestId("subscription-banner-trial")).toContainText(
      /trial ending soon/i,
    );

    // 3. Go to /app/settings/subscription and upgrade to Starter with 2 outlets
    await page.goto("http://127.0.0.1:3128/app/settings/subscription");
    await page.getByLabel(/outlets count/i).fill("2");
    await page.getByRole("button", { name: /choose starter/i }).click();

    await expect(page.getByText(/Payment submitted/i)).toBeVisible();
    capturedSubscriptionId = await page.evaluate(
      () =>
        ((window as unknown as Record<string, unknown>).__lastRazorpaySubId as string) ||
        "",
    );
    expect(capturedSubscriptionId).toMatch(/^sub_mock_/);

    // 4. Deliver signed Razorpay subscription.charged webhook
    const periodEndSec = Math.floor(Date.now() / 1000) + 30 * 86_400;
    const webhookBody = JSON.stringify({
      event: "subscription.charged",
      payload: {
        subscription: {
          entity: {
            id: capturedSubscriptionId,
            plan_id: starterRazorpayPlanId,
            status: "active",
            quantity: 2,
            current_end: periodEndSec,
          },
        },
        payment: {
          entity: {
            id: `pay_e2e_${suffix}`,
            subscription_id: capturedSubscriptionId,
          },
        },
      },
    });
    const sig = createHmac("sha256", WEBHOOK_SECRET)
      .update(webhookBody, "utf8")
      .digest("hex");

    const webhookRes = await fetch("http://127.0.0.1:3127/webhooks/razorpay", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-razorpay-signature": sig,
        "x-razorpay-event-id": `evt_e2e_${suffix}`,
      },
      body: webhookBody,
    });
    expect(webhookRes.ok).toBe(true);

    // 5. Reload subscription page -> sees ACTIVE and 1 / 2 outlets
    await page.reload();
    await expect(page.getByTestId("subscription-status-badge")).toHaveText("ACTIVE");
    await expect(page.getByTestId("outlets-usage")).toHaveText("1 / 2");

    // 6. Go to /app/outlets: create 2nd outlet (succeeds), try 3rd outlet (refused with upgrade dialog)
    await page.goto("http://127.0.0.1:3128/app/outlets");
    await page.getByRole("button", { name: /add outlet/i }).click();
    await page.getByLabel(/outlet name/i).fill("HSR Layout");
    await page.getByRole("button", { name: /create outlet/i }).click();
    await expect(page.getByText("HSR Layout")).toBeVisible();

    // Try 3rd outlet -> triggers 403 PLAN_LIMIT & global upgrade dialog
    await page.getByRole("button", { name: /add outlet/i }).click();
    await page.getByLabel(/outlet name/i).fill("Whitefield");
    await page.getByRole("button", { name: /create outlet/i }).click();

    await expect(page.getByTestId("entitlement-error-dialog")).toBeVisible();
    await expect(page.getByTestId("entitlement-error-dialog")).toContainText(
      /Plan Limit Reached/i,
    );
    await expect(
      page.getByRole("link", { name: /Upgrade \/ Manage Plan/i }),
    ).toBeVisible();
  });
});
