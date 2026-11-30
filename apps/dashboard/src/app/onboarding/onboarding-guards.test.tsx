import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MeResponse, OnboardingResponse } from "@/lib/types";

const redirectMock = vi.fn((url: string): never => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});

vi.mock("next/navigation", () => ({
  redirect: (url: string) => redirectMock(url),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) =>
      name === "pooja_access_token"
        ? { name, value: "access-token" }
        : { name, value: "refresh-token" },
  })),
}));

const resolveSessionMock = vi.fn();
const fetchApiWithSessionMock = vi.fn();

vi.mock("@/lib/api-client", () => ({
  resolveSession: (...args: unknown[]) => resolveSessionMock(...args),
  fetchApiWithSession: (...args: unknown[]) => fetchApiWithSessionMock(...args),
}));

import AuthenticatedAppLayout from "../app/layout";
import OnboardingPage from "./page";

function makeMe(roleName: string, isComplete: boolean): MeResponse {
  return {
    user: {
      id: "u1",
      tenantId: "t1",
      name: "User",
      phone: "+919876543210",
      email: null,
      username: "user1",
      status: "ACTIVE",
      lastLoginAt: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    role: { id: "r1", name: roleName, isSystem: true, tenantId: "t1" },
    permissions: [],
    outlets: [],
    onboarding: {
      currentStep: isComplete ? 4 : 2,
      completedSteps: isComplete ? [1, 2, 3, 4] : [1],
      skippedSteps: [],
      isComplete,
    },
  };
}

describe("Onboarding redirect guards", () => {
  beforeEach(() => {
    redirectMock.mockClear();
    resolveSessionMock.mockReset();
    fetchApiWithSessionMock.mockReset();
  });

  it("redirects incomplete Owners from /app to /onboarding, but lets Managers and completed Owners stay", async () => {
    resolveSessionMock.mockResolvedValueOnce({
      status: "authenticated",
      me: makeMe("Owner", false),
      refreshedTokens: null,
    });

    await expect(
      AuthenticatedAppLayout({ children: <div>Dash</div> })
    ).rejects.toThrow("NEXT_REDIRECT:/onboarding");

    resolveSessionMock.mockResolvedValueOnce({
      status: "authenticated",
      me: makeMe("Manager", false),
      refreshedTokens: null,
    });

    await expect(
      AuthenticatedAppLayout({ children: <div>Dash</div> })
    ).resolves.toBeDefined();

    resolveSessionMock.mockResolvedValueOnce({
      status: "authenticated",
      me: makeMe("Owner", true),
      refreshedTokens: null,
    });

    await expect(
      AuthenticatedAppLayout({ children: <div>Dash</div> })
    ).resolves.toBeDefined();
  });

  it("redirects non-Owners and completed Owners away from /onboarding to /app", async () => {
    resolveSessionMock.mockResolvedValueOnce({
      status: "authenticated",
      me: makeMe("Manager", false),
      refreshedTokens: null,
    });

    await expect(OnboardingPage()).rejects.toThrow("NEXT_REDIRECT:/app");

    resolveSessionMock.mockResolvedValueOnce({
      status: "authenticated",
      me: makeMe("Owner", true),
      refreshedTokens: null,
    });

    await expect(OnboardingPage()).rejects.toThrow("NEXT_REDIRECT:/app");
  });

  it("renders OnboardingWizard for an incomplete Owner resuming at their saved step", async () => {
    resolveSessionMock.mockResolvedValueOnce({
      status: "authenticated",
      me: makeMe("Owner", false),
      refreshedTokens: null,
    });
    const onboarding: OnboardingResponse = {
      currentStep: 2,
      completedSteps: [1],
      skippedSteps: [],
      outletId: "outlet-1",
      isComplete: false,
      outlet: null,
      roles: [],
    };
    fetchApiWithSessionMock.mockResolvedValueOnce({
      status: "ok",
      statusCode: 200,
      data: onboarding,
      refreshedTokens: null,
    });

    const element = await OnboardingPage();
    expect(element).toBeDefined();
    expect(redirectMock).not.toHaveBeenCalled();
  });
});
