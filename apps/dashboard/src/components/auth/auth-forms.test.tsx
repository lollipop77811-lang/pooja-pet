import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LoginForm } from "./login-form";
import { SignupForm } from "./signup-form";

const replaceMock = vi.fn();
const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: replaceMock,
    refresh: refreshMock,
  }),
}));

describe("SignupForm & LoginForm", () => {
  beforeEach(() => {
    replaceMock.mockReset();
    refreshMock.mockReset();
  });

  it("completes the signup and OTP verification flow without touching localStorage", async () => {
    const user = userEvent.setup();
    const localStorageSpy = vi.spyOn(Storage.prototype, "setItem");

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "OTP sent" }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ user: { id: "u1", name: "Aarav" } }), {
          status: 201,
        })
      );

    render(<SignupForm />);

    await user.type(screen.getByLabelText(/business name/i), "Spice Kitchen");
    await user.type(screen.getByLabelText(/owner name/i), "Aarav Mehta");
    await user.type(screen.getByLabelText(/phone number/i), "+919876543210");
    await user.click(
      screen.getByRole("button", { name: /send verification code/i })
    );

    expect(
      await screen.findByText(/we sent a 6-digit verification code/i)
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText(/verification code/i), "654321");
    await user.click(
      screen.getByRole("button", { name: /verify and create account/i })
    );

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith("/app");
    });

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "/api/auth/signup",
      expect.objectContaining({ method: "POST" })
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/auth/signup/verify",
      expect.objectContaining({ method: "POST" })
    );
    expect(localStorageSpy).not.toHaveBeenCalled();
  });

  it("shows OTP errors and verifies login flow", async () => {
    const user = userEvent.setup();

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "OTP sent" }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "Incorrect verification code" }), {
          status: 400,
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ user: { id: "u1", name: "Aarav" } }), {
          status: 200,
        })
      );

    render(<LoginForm sessionExpired />);

    expect(
      screen.getByText(/your session expired\. please sign in again\./i)
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText(/phone number/i), "+919876543210");
    await user.click(
      screen.getByRole("button", { name: /send verification code/i })
    );

    const otpInput = await screen.findByLabelText(/verification code/i);
    await user.type(otpInput, "000000");
    await user.click(
      screen.getByRole("button", { name: /verify and sign in/i })
    );

    expect(
      await screen.findByText(/incorrect verification code/i)
    ).toBeInTheDocument();

    await user.clear(otpInput);
    await user.type(otpInput, "123456");
    await user.click(
      screen.getByRole("button", { name: /verify and sign in/i })
    );

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith("/app");
    });
  });
});
