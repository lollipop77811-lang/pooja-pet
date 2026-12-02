import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  MenuCategoryRecord,
  SalesChannelRecord,
  TaxRuleRecord,
} from "@/lib/types";
import { MenuSettingsManager } from "./menu-settings-manager";

const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: refreshMock,
  }),
}));

const CATEGORIES: MenuCategoryRecord[] = [
  {
    id: "cat-1",
    tenantId: "t-1",
    name: "Starters",
    sortOrder: 0,
    archivedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "cat-2",
    tenantId: "t-1",
    name: "Mains",
    sortOrder: 1,
    archivedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

const TAX_RULES: TaxRuleRecord[] = [
  {
    id: "tax-5",
    tenantId: "t-1",
    name: "GST 5%",
    rateBp: 500,
    hsnCode: "9963",
    isDefault: true,
    archivedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "tax-12",
    tenantId: "t-1",
    name: "GST 12.5%",
    rateBp: 1250,
    hsnCode: null,
    isDefault: false,
    archivedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

const CHANNELS: SalesChannelRecord[] = [
  {
    id: "ch-1",
    tenantId: "t-1",
    code: "DINE_IN",
    name: "Dine-in",
    sortOrder: 1,
    archivedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "ch-2",
    tenantId: "t-1",
    code: "SWIGGY",
    name: "Swiggy",
    sortOrder: 4,
    archivedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

describe("MenuSettingsManager", () => {
  beforeEach(() => {
    refreshMock.mockReset();
    vi.restoreAllMocks();
  });

  it("hides edit controls for read-only users (order.create without menu.edit)", async () => {
    const user = userEvent.setup();
    render(
      <MenuSettingsManager
        initialCategories={CATEGORIES}
        initialTaxRules={TAX_RULES}
        initialSalesChannels={CHANNELS}
        permissions={["order.create"]}
      />
    );

    expect(screen.getByText("View only")).toBeInTheDocument();
    expect(screen.getByText("Starters")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /add category/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /rename/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Tax rules" }));
    expect(screen.getByText("5%")).toBeInTheDocument();
    expect(screen.getByText("12.5%")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /add tax rule/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Sales channels" }));
    expect(screen.getByText("Dine-in")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /add sales channel/i })).not.toBeInTheDocument();
  });

  it("shows 409 error clearly when archiving a category with active items", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          message: "Category cannot be archived because it still has active menu items",
        }),
        { status: 409, headers: { "Content-Type": "application/json" } }
      )
    );

    render(
      <MenuSettingsManager
        initialCategories={CATEGORIES}
        initialTaxRules={TAX_RULES}
        initialSalesChannels={CHANNELS}
        permissions={["menu.edit"]}
      />
    );

    const archiveButtons = screen.getAllByRole("button", { name: /archive/i });
    await user.click(archiveButtons[0]);

    const confirmBtn = screen.getByRole("button", { name: "Archive category" });
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(
        screen.getByText(
          "Category cannot be archived because it still has active menu items"
        )
      ).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/menu-setup/categories/cat-1/archive",
      { method: "POST" }
    );
  });

  it("reorders categories via drag-and-drop and locks default sales channels with tooltip", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify([CATEGORIES[1], CATEGORIES[0]]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    render(
      <MenuSettingsManager
        initialCategories={CATEGORIES}
        initialTaxRules={TAX_RULES}
        initialSalesChannels={CHANNELS}
        permissions={["menu.edit"]}
      />
    );

    const starterRow = screen.getByText("Starters").closest("li")!;
    const mainsRow = screen.getByText("Mains").closest("li")!;

    fireEvent.dragStart(starterRow);
    fireEvent.dragOver(mainsRow);
    fireEvent.drop(mainsRow);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/menu-setup/categories/reorder",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ orderedIds: ["cat-2", "cat-1"] }),
        })
      );
    });

    await user.click(screen.getByRole("tab", { name: "Sales channels" }));
    const lockedBtn = screen.getByRole("button", {
      name: /dine-in cannot be archived/i,
    });
    expect(lockedBtn).toBeDisabled();
    expect(lockedBtn.closest("span")).toHaveAttribute(
      "title",
      "Default sales channels (Dine-in, Takeaway, Online) cannot be archived."
    );
  });
});
