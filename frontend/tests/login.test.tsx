import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { LoginForm } from "@/app/login/login-form";
import { ReportApiError } from "@/lib/api-client";
vi.mock("@/lib/auth-api", async original => ({ ...await original<typeof import("@/lib/auth-api")>(), login: vi.fn(), getAuthSession: vi.fn() }));
const replace = vi.fn(), refresh = vi.fn(); vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, refresh }) }));
const auth = await import("@/lib/auth-api");
beforeEach(() => { vi.mocked(auth.login).mockReset(); vi.mocked(auth.getAuthSession).mockReset(); replace.mockReset(); refresh.mockReset(); });
function fill() {
  fireEvent.change(screen.getByLabelText("Username"), { target: { value: "admin" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "private-password" } });
}
it("labels fields, excludes duplicate submit and navigates after confirmed login", async () => {
  let finish!: () => void; vi.mocked(auth.login).mockReturnValue(new Promise(resolve => { finish = () => resolve({ principal_id: "id", username: "admin", csrf_token: "csrf", expires_at: "2099-01-01" }); }));
  render(<LoginForm returnTo="//evil.test" />); fill();
  expect(screen.getByLabelText("Password")).toHaveAttribute("autocomplete", "current-password");
  fireEvent.submit(screen.getByRole("button", { name: "Sign in" }).closest("form")!);
  fireEvent.submit(screen.getByRole("button", { name: "Signing in…" }).closest("form")!);
  expect(auth.login).toHaveBeenCalledTimes(1);
  await act(async () => finish()); expect(replace).toHaveBeenCalledWith("/"); expect(screen.getByLabelText("Password")).toHaveValue("");
});
it("clears passwords and focuses safe errors, with explicit uncertain-session recovery", async () => {
  vi.mocked(auth.login).mockRejectedValue(new ReportApiError(0, "network_error", "Could not connect to the report service.", true));
  vi.mocked(auth.getAuthSession).mockResolvedValue({ principal_id: "id", username: "admin", csrf_token: "csrf", expires_at: "2099-01-01" });
  render(<LoginForm />); fill(); fireEvent.submit(screen.getByRole("button", { name: "Sign in" }).closest("form")!);
  await waitFor(() => expect(screen.getByRole("alert")).toHaveFocus()); expect(screen.getByLabelText("Password")).toHaveValue("");
  fireEvent.click(screen.getByRole("button", { name: "Check session" }));
  await waitFor(() => expect(replace).toHaveBeenCalledWith("/")); expect(auth.login).toHaveBeenCalledTimes(1);
});
