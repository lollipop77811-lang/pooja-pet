import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MeResponse } from "@/lib/types";
import { AppShell } from "./app-shell";

const replaceMock = vi.fn();
const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  usePathname: () => "/app",
  useRouter: () => ({
    replace: replaceMock,
    refresh: refreshMock,
  }),
}));

function buildMe(roleName: string, permissions: string[]): MeResponse {
  return {
    user: {
      id: "user-1",
      tenantId: "tenant-1",
      name: "Aarav Mehta",
      phone: "+919876543210",
      email: null,
      username: null,
      status: "ACTIVE",
      lastLoginAt: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    role: {
      id: "role-1",
      name: roleName,
      isSystem: true,
      tenantId: "tenant-1",
    },
    permissions,
    outlets: [
      {
        id: "outlet-1",
        name: "Indiranagar",
        code: "ABC234",
        businessType: "RESTAURANT",
        archivedAt: null,
      },
    ],
    onboarding: {
      currentStep: 4,
      completedSteps: [1, 2, 3, 4],
      skippedSteps: [],
      isComplete: true,
    },
  };
}

describe("AppShell", () => {
  beforeEach(() => {
    replaceMock.mockReset();
    refreshMock.mockReset();
  });

  it("shows all five sidebar items for Owner permissions", () => {
    const ownerMe = buildMe("Owner", [
      "order.create",
      "payment.collect",
      "bill.void",
      "kitchen.update",
      "menu.edit",
      "stock.manage",
      "cost.view",
      "report.view",
      "staff.manage",
      "salary.view",
      "settings.manage",
      "outlet.manage",
    ]);

    render(
      <AppShell initialMe={ownerMe}>
        <div>Content</div>
      </AppShell>
    );

    expect(screen.getByRole("link", { name: "Dashboard" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Outlets" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Staff" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Settings" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Audit log" })).toBeInTheDocument();
  });

  it("hides Settings and Audit log for Manager permissions", () => {
    const managerMe = buildMe("Manager", [
      "order.create",
      "payment.collect",
      "bill.void",
      "kitchen.update",
      "menu.edit",
      "stock.manage",
      "cost.view",
      "report.view",
      "staff.manage",
    ]);

    render(
      <AppShell initialMe={managerMe}>
        <div>Content</div>
      </AppShell>
    );

    expect(screen.getByRole("link", { name: "Dashboard" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Outlets" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Staff" })).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Settings" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Audit log" })
    ).not.toBeInTheDocument();
  });

  it("shows only Dashboard for Cashier permissions", () => {
    const cashierMe = buildMe("Cashier", ["order.create", "payment.collect"]);

    render(
      <AppShell initialMe={cashierMe}>
        <div>Content</div>
      </AppShell>
    );

    expect(screen.getByRole("link", { name: "Dashboard" })).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Outlets" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Staff" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Settings" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Audit log" })
    ).not.toBeInTheDocument();
  });

  it("logs out automatically when silent session sync receives 401", async () => {
    const ownerMe = buildMe("Owner", ["settings.manage"]);
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));

    render(
      <AppShell initialMe={ownerMe} needsCookieSync>
        <div>Content</div>
      </AppShell>
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/me", {
        method: "GET",
        cache: "no-store",
      });
      expect(fetchMock).toHaveBeenCalledWith("/api/auth/logout", {
        method: "POST",
      });
      expect(replaceMock).toHaveBeenCalledWith("/login?expired=1");
    });
  });

  it("signs out cleanly when clicking Sign out", async () => {
    const user = userEvent.setup();
    const ownerMe = buildMe("Owner", ["settings.manage"]);
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 200 }));

    render(
      <AppShell initialMe={ownerMe}>
        <div>Content</div>
      </AppShell>
    );

    await user.click(screen.getByRole("button", { name: /sign out/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/auth/logout", {
        method: "POST",
      });
      expect(replaceMock).toHaveBeenCalledWith("/login");
    });
  });
});
