import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PaginatedAdminTenantsResponse } from "@/lib/types";
import { AdminLoginForm } from "./admin-login-form";
import { TenantsTable } from "./tenants-table";

const replaceMock = vi.fn();
const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: replaceMock,
    refresh: refreshMock,
  }),
}));

describe("Admin UI components", () => {
  beforeEach(() => {
    replaceMock.mockReset();
    refreshMock.mockReset();
  });

  it("logs in super admin without touching localStorage and shows API errors", async () => {
    const user = userEvent.setup();
    const localStorageSpy = vi.spyOn(Storage.prototype, "setItem");

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "Invalid email or password" }), {
          status: 401,
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ admin: { id: "a1", email: "admin@poojapos.local" } }),
          { status: 200 }
        )
      );

    render(<AdminLoginForm sessionExpired />);
    expect(screen.getByText(/your admin session expired/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/email/i), "admin@poojapos.local");
    await user.type(screen.getByLabelText(/password/i), "wrongpass");
    await user.click(screen.getByRole("button", { name: /^sign in$/i }));

    expect(
      await screen.findByText(/invalid email or password/i)
    ).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/password/i));
    await user.type(screen.getByLabelText(/password/i), "correctpass");
    await user.click(screen.getByRole("button", { name: /^sign in$/i }));

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith("/tenants");
    });
    expect(localStorageSpy).not.toHaveBeenCalled();
  });

  it("renders tenants table with masked owner phone, search, and pagination", async () => {
    const user = userEvent.setup();
    const initial: PaginatedAdminTenantsResponse = {
      items: [
        {
          id: "t1",
          name: "Spice Route",
          status: "TRIAL",
          plan: { code: "trial", name: "Trial" },
          outletCount: 1,
          ownerPhone: "+******3210",
          createdAt: "2026-11-27T00:00:00.000Z",
        },
      ],
      total: 25,
      page: 1,
      limit: 20,
      totalPages: 2,
    };

    const page2: PaginatedAdminTenantsResponse = {
      items: [
        {
          id: "t2",
          name: "Curry Hub",
          status: "ACTIVE",
          plan: { code: "growth", name: "Growth" },
          outletCount: 4,
          ownerPhone: "+******9988",
          createdAt: "2026-11-26T00:00:00.000Z",
        },
      ],
      total: 25,
      page: 2,
      limit: 20,
      totalPages: 2,
    };

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(page2), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(initial), { status: 200 })
      );

    render(<TenantsTable initialData={initial} />);

    expect(screen.getByText("Spice Route")).toBeInTheDocument();
    expect(screen.getByText("+******3210")).toBeInTheDocument();
    expect(screen.getByText("Trial")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /next/i }));
    expect(await screen.findByText("Curry Hub")).toBeInTheDocument();
    expect(screen.getByText("+******9988")).toBeInTheDocument();

    await user.type(
      screen.getByLabelText(/search tenants by name or phone/i),
      "Spice"
    );
    await user.click(screen.getByRole("button", { name: /^search$/i }));
    expect(await screen.findByText("Spice Route")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/admin/tenants?page=1&limit=20&search=Spice",
      { cache: "no-store" }
    );
  });
});
