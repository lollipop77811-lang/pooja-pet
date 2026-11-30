import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OnboardingResponse } from "@/lib/types";
import { OnboardingWizard } from "./onboarding-wizard";

const replaceMock = vi.fn();
const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: replaceMock,
    refresh: refreshMock,
  }),
}));

function buildOnboarding(
  overrides: Partial<OnboardingResponse> = {}
): OnboardingResponse {
  return {
    currentStep: 1,
    completedSteps: [],
    skippedSteps: [],
    outletId: null,
    isComplete: false,
    outlet: null,
    roles: [
      { id: "role-cashier", name: "Cashier" },
      { id: "role-manager", name: "Manager" },
    ],
    ...overrides,
  };
}

describe("OnboardingWizard", () => {
  beforeEach(() => {
    replaceMock.mockReset();
    refreshMock.mockReset();
  });

  it("walks through all 4 steps with validation, Back/Next, Step 3 skip, and redirects to /app on finish", async () => {
    const user = userEvent.setup();

    const step2State = buildOnboarding({
      currentStep: 2,
      completedSteps: [1],
      outletId: "outlet-1",
      outlet: {
        id: "outlet-1",
        name: "Spice Hub",
        code: "ABC234",
        businessType: "CLOUD_KITCHEN",
        gstin: null,
        address: "100 Feet Road",
        settings: {},
      },
    });
    const step3State = buildOnboarding({
      ...step2State,
      currentStep: 3,
      completedSteps: [1, 2],
    });
    const step4State = buildOnboarding({
      ...step3State,
      currentStep: 4,
      skippedSteps: [3],
    });
    const finishedState = buildOnboarding({
      ...step4State,
      completedSteps: [1, 2, 4],
      isComplete: true,
    });

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(step2State), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ...step2State, currentStep: 1 }), {
          status: 200,
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(step2State), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(step3State), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(step4State), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(finishedState), { status: 200 })
      );

    render(<OnboardingWizard initialData={buildOnboarding()} ownerName="Aarav" />);

    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");

    // Step 1 validation error when empty
    await user.click(screen.getByRole("button", { name: /^next$/i }));
    expect(
      await screen.findByText(/outlet name must be at least 2 characters/i)
    ).toBeInTheDocument();

    // Fill Step 1 and submit
    await user.click(screen.getByRole("button", { name: /cloud kitchen/i }));
    await user.type(screen.getByLabelText(/outlet name/i), "Spice Hub");
    await user.type(screen.getByLabelText(/outlet address/i), "100 Feet Road");
    await user.click(screen.getByRole("button", { name: /^next$/i }));

    expect(await screen.findByText("Step 2 of 4")).toBeInTheDocument();

    // Test Back from Step 2 -> Step 1, then Next back to Step 2
    await user.click(screen.getByRole("button", { name: /back/i }));
    expect(await screen.findByText("Step 1 of 4")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^next$/i }));
    expect(await screen.findByText("Step 2 of 4")).toBeInTheDocument();

    // Step 2 validation error on invalid GSTIN
    await user.type(screen.getByLabelText(/gstin/i), "BADGST");
    await user.click(screen.getByRole("button", { name: /^next$/i }));
    expect(
      await screen.findByText(/enter a valid 15-character gstin/i)
    ).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/gstin/i));
    await user.type(screen.getByLabelText(/gstin/i), "29ABCDE1234F1Z5");
    await user.click(screen.getByRole("button", { name: /yes, gst included/i }));
    await user.clear(screen.getByLabelText(/service charge/i));
    await user.type(screen.getByLabelText(/service charge/i), "5");
    await user.click(screen.getByRole("button", { name: /^next$/i }));

    // Step 3: Menu placeholder card with Skip button
    expect(await screen.findByText("Step 3 of 4")).toBeInTheDocument();
    expect(
      screen.getByText("Menu setup arrives in the next update")
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^skip$/i }));

    // Step 4: Staff validation & creation
    expect(await screen.findByText("Step 4 of 4")).toBeInTheDocument();
    await user.type(screen.getByLabelText(/staff member name/i), "Rohan");
    await user.type(screen.getByLabelText(/username/i), "rohan1");
    await user.type(screen.getByLabelText(/pos pin/i), "12");
    await user.click(screen.getByRole("button", { name: /^next$/i }));
    expect(
      await screen.findByText(/pin must be 4 to 6 digits/i)
    ).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/pos pin/i));
    await user.type(screen.getByLabelText(/pos pin/i), "2468");
    await user.click(screen.getByRole("button", { name: /^next$/i }));

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith("/app");
    });
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it("resumes where the owner left off with prefilled outlet settings and supports Skip setup", async () => {
    const user = userEvent.setup();

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify(
          buildOnboarding({
            currentStep: 4,
            skippedSteps: [1, 2, 3, 4],
            isComplete: true,
          })
        ),
        { status: 200 }
      )
    );

    render(
      <OnboardingWizard
        initialData={buildOnboarding({
          currentStep: 2,
          completedSteps: [1],
          outletId: "outlet-1",
          outlet: {
            id: "outlet-1",
            name: "Existing Bistro",
            code: "XYZ789",
            businessType: "RESTAURANT",
            gstin: "29ABCDE1234F1Z5",
            address: "Church Street",
            settings: {
              pricesIncludeGst: true,
              serviceChargePercent: 7.5,
            },
          },
        })}
        ownerName="Diya"
      />
    );

    expect(screen.getByText("Step 2 of 4")).toBeInTheDocument();
    expect(screen.getByLabelText(/gstin/i)).toHaveValue("29ABCDE1234F1Z5");
    expect(screen.getByLabelText(/service charge/i)).toHaveValue(7.5);

    await user.click(screen.getByRole("button", { name: /skip setup/i }));

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith("/app");
    });
  });
});
