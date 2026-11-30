import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  OutletRecord,
  StaffMemberRecord,
  StaffRoleOption,
} from "@/lib/types";
import { StaffManager } from "./staff-manager";

const replaceMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: replaceMock,
  }),
}));

const OUTLETS: OutletRecord[] = [
  {
    id: "outlet-1",
    tenantId: "tenant-1",
    name: "Indiranagar",
    code: "ABC234",
    businessType: "RESTAURANT",
    modules: {},
    settings: {},
    gstin: null,
    address: null,
    archivedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

const ROLES: StaffRoleOption[] = [
  { id: "role-cashier", name: "Cashier", isSystem: true },
  { id: "role-manager", name: "Manager", isSystem: true },
];

function makeStaff(overrides: Partial<StaffMemberRecord> = {}): StaffMemberRecord {
  return {
    id: "staff-1",
    tenantId: "tenant-1",
    name: "Rohan Counter",
    phone: "+919876543211",
    email: null,
    username: "rohan1",
    roleId: "role-cashier",
    status: "ACTIVE",
    lastLoginAt: null,
    archivedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    role: { id: "role-cashier", name: "Cashier", isSystem: true },
    outletIds: ["outlet-1"],
    ...overrides,
  };
}

describe("StaffManager", () => {
  beforeEach(() => {
    replaceMock.mockReset();
  });

  it("adds a new staff member with role, outlet, and PIN, and shows friendly API errors", async () => {
    const user = userEvent.setup();
    const created = makeStaff({
      id: "staff-2",
      name: "Meera Floor",
      username: "meera1",
    });

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ message: "Username is already taken in this tenant" }),
          { status: 409 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(created), { status: 201 })
      );

    render(
      <StaffManager
        initialStaff={[]}
        roles={ROLES}
        outlets={OUTLETS}
        currentUserId="owner-1"
        currentUserRole="Owner"
      />
    );

    expect(screen.getByText("No staff members yet")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: /add your first staff member/i })
    );

    await user.type(screen.getByLabelText(/^name$/i), "Meera Floor");
    await user.type(screen.getByLabelText(/username/i), "meera1");
    await user.type(screen.getByLabelText(/phone/i), "+919876543222");
    await user.type(screen.getByLabelText(/pos pin/i), "2468");

    await user.click(screen.getByRole("button", { name: /create staff/i }));
    expect(
      await screen.findByText(/username is already taken in this tenant/i)
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /create staff/i }));
    expect(await screen.findByText("Meera Floor")).toBeInTheDocument();
    expect(screen.getByText("Cashier")).toBeInTheDocument();
    expect(screen.getByText("Indiranagar")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
  });

  it("supports editing staff, resetting PIN, and archiving with confirmation", async () => {
    const user = userEvent.setup();
    const initial = makeStaff();
    const edited = makeStaff({
      name: "Rohan Updated",
      status: "DISABLED",
    });

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(edited), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "PIN updated successfully" }), {
          status: 200,
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ...edited, archivedAt: "2026-11-27" }), {
          status: 200,
        })
      );

    render(
      <StaffManager
        initialStaff={[initial]}
        roles={ROLES}
        outlets={OUTLETS}
        currentUserId="owner-1"
        currentUserRole="Owner"
      />
    );

    await user.click(screen.getByRole("button", { name: /edit/i }));
    const nameInput = screen.getByLabelText(/^name$/i);
    await user.clear(nameInput);
    await user.type(nameInput, "Rohan Updated");
    await user.selectOptions(screen.getByLabelText(/status/i), "DISABLED");
    await user.click(screen.getByRole("button", { name: /save changes/i }));

    expect(await screen.findByText("Rohan Updated")).toBeInTheDocument();
    expect(screen.getByText("Disabled")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /reset pin/i }));
    await user.type(screen.getByLabelText(/new pin/i), "9876");
    await user.click(screen.getByRole("button", { name: /update pin/i }));
    expect(
      await screen.findByText(/pos pin updated for rohan updated/i)
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /archive/i }));
    expect(
      await screen.findByText(/archive rohan updated\?/i)
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^archive staff$/i }));

    await waitFor(() => {
      expect(screen.getByText("No staff members yet")).toBeInTheDocument();
    });
  });

  it("hides management buttons on Owner rows when viewed by a Manager", () => {
    const ownerRow = makeStaff({
      id: "owner-1",
      name: "Boss Owner",
      username: "boss",
      role: { id: "role-owner", name: "Owner", isSystem: true },
    });

    render(
      <StaffManager
        initialStaff={[ownerRow]}
        roles={ROLES}
        outlets={OUTLETS}
        currentUserId="mgr-1"
        currentUserRole="Manager"
      />
    );

    expect(screen.getByText("Owner account")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /edit/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /reset pin/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /archive/i })
    ).not.toBeInTheDocument();
  });
});
