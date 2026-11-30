import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MePlanSummary, OutletRecord } from "@/lib/types";
import { OutletsManager } from "./outlets-manager";

const replaceMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: replaceMock,
  }),
}));

const TRIAL_PLAN: MePlanSummary = {
  id: "plan-trial",
  code: "trial",
  name: "Trial",
  maxOutlets: 1,
  maxUsers: 5,
};

function makeOutlet(overrides: Partial<OutletRecord> = {}): OutletRecord {
  return {
    id: "outlet-1",
    tenantId: "tenant-1",
    name: "Indiranagar Kitchen",
    code: "ABC234",
    businessType: "RESTAURANT",
    modules: { tables: true, kds: true, aggregators: false, dineIn: true },
    settings: {},
    gstin: "29ABCDE1234F1Z5",
    address: "100 Feet Road",
    archivedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("OutletsManager", () => {
  beforeEach(() => {
    replaceMock.mockReset();
  });

  it("renders empty state when no outlets exist and lets Owner add an outlet", async () => {
    const user = userEvent.setup();
    const createdOutlet = makeOutlet({
      id: "outlet-new",
      name: "Cloud Hub",
      code: "XYZ789",
      businessType: "CLOUD_KITCHEN",
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify(createdOutlet), { status: 201 })
    );

    render(
      <OutletsManager
        initialOutlets={[]}
        permissions={["outlet.manage", "staff.manage"]}
        plan={TRIAL_PLAN}
      />
    );

    expect(screen.getByText("No outlets yet")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: /add your first outlet/i })
    );

    await user.type(screen.getByLabelText(/outlet name/i), "Cloud Hub");
    await user.selectOptions(
      screen.getByLabelText(/business type/i),
      "CLOUD_KITCHEN"
    );
    await user.click(screen.getByRole("button", { name: /create outlet/i }));

    expect(await screen.findByText("Cloud Hub")).toBeInTheDocument();
    expect(screen.getByText("Cloud kitchen")).toBeInTheDocument();
    expect(screen.getByText(/outlet limit reached \(1 of 1\)/i)).toBeInTheDocument();
  });

  it("shows plan limit message and friendly API error when outlet creation hits limit", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          message:
            "Outlet limit reached: your Trial plan allows a maximum of 1 outlet(s).",
        }),
        { status: 403 }
      )
    );

    render(
      <OutletsManager
        initialOutlets={[makeOutlet()]}
        permissions={["outlet.manage"]}
        plan={TRIAL_PLAN}
      />
    );

    expect(screen.getByText(/outlet limit reached \(1 of 1\)/i)).toBeInTheDocument();
    expect(screen.getByText("Restaurant")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^add outlet$/i }));
    await user.type(screen.getByLabelText(/outlet name/i), "Second Outlet");
    await user.click(screen.getByRole("button", { name: /create outlet/i }));

    expect(
      await screen.findByText(
        /outlet limit reached: your trial plan allows a maximum of 1 outlet/i
      )
    ).toBeInTheDocument();
  });

  it("hides Add and Archive buttons for Manager without outlet.manage while allowing Edit", async () => {
    const user = userEvent.setup();
    const updatedOutlet = makeOutlet({ name: "Updated Kitchen" });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify(updatedOutlet), { status: 200 })
    );

    render(
      <OutletsManager
        initialOutlets={[makeOutlet()]}
        permissions={["staff.manage"]}
        plan={TRIAL_PLAN}
      />
    );

    expect(
      screen.queryByRole("button", { name: /add outlet/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /archive/i })
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /edit/i }));
    const nameInput = screen.getByLabelText(/outlet name/i);
    await user.clear(nameInput);
    await user.type(nameInput, "Updated Kitchen");
    await user.click(screen.getByRole("button", { name: /save changes/i }));

    expect(await screen.findByText("Updated Kitchen")).toBeInTheDocument();
  });

  it("archives an outlet after confirmation", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify(makeOutlet({ archivedAt: "2026-11-27" })), {
        status: 200,
      })
    );

    render(
      <OutletsManager
        initialOutlets={[makeOutlet()]}
        permissions={["outlet.manage"]}
        plan={TRIAL_PLAN}
      />
    );

    await user.click(screen.getByRole("button", { name: /archive/i }));
    expect(
      await screen.findByText(/archive indiranagar kitchen\?/i)
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^archive outlet$/i }));

    await waitFor(() => {
      expect(screen.getByText("No outlets yet")).toBeInTheDocument();
    });
  });
});
