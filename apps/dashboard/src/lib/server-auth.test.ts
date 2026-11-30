import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MeResponse } from "@/lib/types";

const forbiddenMock = vi.fn((): never => {
  throw new Error("NEXT_HTTP_ERROR_FALLBACK;403");
});
const redirectMock = vi.fn((url: string): never => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});

vi.mock("next/navigation", () => ({
  forbidden: () => forbiddenMock(),
  redirect: (url: string) => redirectMock(url),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) =>
      name === "pooja_access_token"
        ? { name, value: "access" }
        : { name, value: "refresh" },
  })),
}));

const resolveSessionMock = vi.fn();
vi.mock("@/lib/api-client", () => ({
  resolveSession: (...args: unknown[]) => resolveSessionMock(...args),
  fetchApiWithSession: vi.fn(),
}));

import { requireServerPermissions } from "./server-auth";

function makeMe(roleName: string, permissions: string[]): MeResponse {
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
    permissions,
    outlets: [],
    plan: null,
    onboarding: {
      currentStep: 4,
      completedSteps: [1, 2, 3, 4],
      skippedSteps: [],
      isComplete: true,
    },
  };
}

describe("requireServerPermissions", () => {
  beforeEach(() => {
    forbiddenMock.mockClear();
    redirectMock.mockClear();
    resolveSessionMock.mockReset();
  });

  it("blocks Cashier with 403 forbidden() on outlets, staff, and settings pages", async () => {
    resolveSessionMock.mockResolvedValue({
      status: "authenticated",
      me: makeMe("Cashier", ["order.create", "payment.collect"]),
      refreshedTokens: null,
    });

    await expect(
      requireServerPermissions(["outlet.manage", "staff.manage"])
    ).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;403");
    await expect(requireServerPermissions(["staff.manage"])).rejects.toThrow(
      "NEXT_HTTP_ERROR_FALLBACK;403"
    );
    await expect(requireServerPermissions(["settings.manage"])).rejects.toThrow(
      "NEXT_HTTP_ERROR_FALLBACK;403"
    );
    expect(forbiddenMock).toHaveBeenCalledTimes(3);
  });

  it("allows Manager on outlets and staff but blocks settings with 403", async () => {
    resolveSessionMock.mockResolvedValue({
      status: "authenticated",
      me: makeMe("Manager", ["staff.manage", "order.create"]),
      refreshedTokens: null,
    });

    await expect(
      requireServerPermissions(["outlet.manage", "staff.manage"])
    ).resolves.toBeDefined();
    await expect(
      requireServerPermissions(["staff.manage"])
    ).resolves.toBeDefined();
    await expect(requireServerPermissions(["settings.manage"])).rejects.toThrow(
      "NEXT_HTTP_ERROR_FALLBACK;403"
    );
  });
});
