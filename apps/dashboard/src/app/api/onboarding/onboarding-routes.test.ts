import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
} from "@/lib/auth-cookies";

const cookieMap = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => {
      const value = cookieMap.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
  })),
}));

import { GET as onboardingGet, PATCH as onboardingPatch } from "./route";
import { POST as onboardingOutletPost } from "./outlet/route";
import { POST as onboardingTaxPost } from "./tax/route";
import { POST as onboardingStaffPost } from "./staff/route";

describe("onboarding server route handlers", () => {
  beforeEach(() => {
    cookieMap.clear();
    cookieMap.set(ACCESS_TOKEN_COOKIE, "valid-access");
    cookieMap.set(REFRESH_TOKEN_COOKIE, "valid-refresh");
    vi.stubEnv("API_URL", "http://api.test:3000");
    vi.stubEnv("NODE_ENV", "production");
  });

  it("proxies GET and PATCH /api/onboarding with httpOnly session cookies", async () => {
    const mockState = {
      currentStep: 1,
      completedSteps: [],
      skippedSteps: [],
      outletId: null,
      isComplete: false,
      outlet: null,
      roles: [{ id: "r1", name: "Cashier" }],
    };

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(mockState), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...mockState,
            currentStep: 4,
            skippedSteps: [1, 2, 3, 4],
            isComplete: true,
          }),
          { status: 200 }
        )
      );

    const getRes = await onboardingGet();
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toEqual(mockState);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "http://api.test:3000/onboarding",
      expect.objectContaining({ method: "GET" })
    );

    const patchRes = await onboardingPatch(
      new Request("http://localhost:3001/api/onboarding", {
        method: "PATCH",
        body: JSON.stringify({ currentStep: 4, skippedSteps: [1, 2, 3, 4] }),
      })
    );
    expect(patchRes.status).toBe(200);
    expect((await patchRes.json()).isComplete).toBe(true);
  });

  it("validates Step 1 outlet input, creates outlet on first save, and updates outlet when re-submitted", async () => {
    const badRes = await onboardingOutletPost(
      new Request("http://localhost:3001/api/onboarding/outlet", {
        method: "POST",
        body: JSON.stringify({
          name: "A",
          businessType: "RESTAURANT",
          address: "123 Street",
        }),
      })
    );
    expect(badRes.status).toBe(400);

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      // First save: GET /onboarding -> POST /outlets -> PATCH /onboarding
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            currentStep: 1,
            completedSteps: [],
            skippedSteps: [],
            outletId: null,
            isComplete: false,
            outlet: null,
            roles: [],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "outlet-1" }), { status: 201 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            currentStep: 2,
            completedSteps: [1],
            skippedSteps: [],
            outletId: "outlet-1",
            isComplete: false,
            outlet: {
              id: "outlet-1",
              name: "Spice Hub",
              code: "ABC234",
              businessType: "RESTAURANT",
              gstin: null,
              address: "MG Road",
              settings: {},
            },
            roles: [],
          }),
          { status: 200 }
        )
      )
      // Second save (after Back): GET /onboarding -> PATCH /outlets/outlet-1 -> PATCH /onboarding
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            currentStep: 1,
            completedSteps: [1],
            skippedSteps: [],
            outletId: "outlet-1",
            isComplete: false,
            outlet: {
              id: "outlet-1",
              name: "Spice Hub",
              code: "ABC234",
              businessType: "RESTAURANT",
              gstin: null,
              address: "MG Road",
              settings: {},
            },
            roles: [],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "outlet-1" }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            currentStep: 2,
            completedSteps: [1],
            skippedSteps: [],
            outletId: "outlet-1",
            isComplete: false,
            outlet: null,
            roles: [],
          }),
          { status: 200 }
        )
      );

    const createRes = await onboardingOutletPost(
      new Request("http://localhost:3001/api/onboarding/outlet", {
        method: "POST",
        body: JSON.stringify({
          name: "Spice Hub",
          businessType: "RESTAURANT",
          address: "MG Road",
        }),
      })
    );
    expect(createRes.status).toBe(200);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "http://api.test:3000/outlets",
      expect.objectContaining({ method: "POST" })
    );

    const updateRes = await onboardingOutletPost(
      new Request("http://localhost:3001/api/onboarding/outlet", {
        method: "POST",
        body: JSON.stringify({
          outletId: "outlet-1",
          name: "Spice Cloud",
          businessType: "CLOUD_KITCHEN",
          address: "MG Road",
        }),
      })
    );
    expect(updateRes.status).toBe(200);
    expect(fetchMock).toHaveBeenNthCalledWith(
      5,
      "http://api.test:3000/outlets/outlet-1",
      expect.objectContaining({ method: "PATCH" })
    );
  });

  it("validates GSTIN/service charge on Step 2 and updates outlet.settings", async () => {
    const badGstin = await onboardingTaxPost(
      new Request("http://localhost:3001/api/onboarding/tax", {
        method: "POST",
        body: JSON.stringify({
          outletId: "outlet-1",
          gstin: "INVALID",
          pricesIncludeGst: true,
          serviceChargePercent: 5,
        }),
      })
    );
    expect(badGstin.status).toBe(400);

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            currentStep: 2,
            completedSteps: [1],
            skippedSteps: [],
            outletId: "outlet-1",
            isComplete: false,
            outlet: { id: "outlet-1" },
            roles: [],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "outlet-1" }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            currentStep: 3,
            completedSteps: [1, 2],
            skippedSteps: [],
            outletId: "outlet-1",
            isComplete: false,
            outlet: null,
            roles: [],
          }),
          { status: 200 }
        )
      );

    const okRes = await onboardingTaxPost(
      new Request("http://localhost:3001/api/onboarding/tax", {
        method: "POST",
        body: JSON.stringify({
          outletId: "outlet-1",
          gstin: "29ABCDE1234F1Z5",
          pricesIncludeGst: true,
          serviceChargePercent: 5,
        }),
      })
    );
    expect(okRes.status).toBe(200);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "http://api.test:3000/outlets/outlet-1",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({
          gstin: "29ABCDE1234F1Z5",
          settings: {
            pricesIncludeGst: true,
            serviceCharge: { enabled: true, rateBp: 500, taxRateBp: 0 },
          },
        }),
      })
    );
  });

  it("validates PIN before creating staff in Step 4 and sets PIN + finishes onboarding", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");

    const badPinRes = await onboardingStaffPost(
      new Request("http://localhost:3001/api/onboarding/staff", {
        method: "POST",
        body: JSON.stringify({
          name: "Rohan",
          username: "rohan1",
          roleId: "role-cashier",
          pin: "12",
        }),
      })
    );
    expect(badPinRes.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            currentStep: 4,
            completedSteps: [1, 2],
            skippedSteps: [3],
            outletId: "outlet-1",
            isComplete: false,
            outlet: { id: "outlet-1" },
            roles: [],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "staff-1" }), { status: 201 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "PIN set" }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            currentStep: 4,
            completedSteps: [1, 2, 4],
            skippedSteps: [3],
            outletId: "outlet-1",
            isComplete: true,
            outlet: null,
            roles: [],
          }),
          { status: 200 }
        )
      );

    const okRes = await onboardingStaffPost(
      new Request("http://localhost:3001/api/onboarding/staff", {
        method: "POST",
        body: JSON.stringify({
          name: "Rohan",
          username: "rohan1",
          roleId: "role-cashier",
          pin: "2468",
          outletId: "outlet-1",
        }),
      })
    );

    expect(okRes.status).toBe(200);
    expect((await okRes.json()).isComplete).toBe(true);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "http://api.test:3000/staff",
      expect.objectContaining({ method: "POST" })
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      "http://api.test:3000/staff/staff-1/pin",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ pin: "2468" }),
      })
    );
  });
});
