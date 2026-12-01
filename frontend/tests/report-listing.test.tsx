import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { SessionControls } from "@/app/session-controls";
import { ReportApiError } from "@/lib/api-client";
vi.mock("@/lib/auth-api", async original => ({ ...await original<typeof import("@/lib/auth-api")>(), getAuthSession: vi.fn(), logout: vi.fn() }));
const replace = vi.fn(), refresh = vi.fn(); vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, refresh }) }));
const auth = await import("@/lib/auth-api");
const session = { principal_id: "id", username: "admin", csrf_token: "csrf", expires_at: "2099-01-01" };
beforeEach(() => { vi.mocked(auth.getAuthSession).mockReset().mockResolvedValue(session); vi.mocked(auth.logout).mockReset(); replace.mockReset(); refresh.mockReset(); });
it("signs out and clears listing data only on confirmed logout", async () => {
  const cleared = vi.fn(); vi.mocked(auth.logout).mockResolvedValue();
  render(<SessionControls onSignedOut={cleared} />); await screen.findByText("admin");
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  await waitFor(() => expect(cleared).toHaveBeenCalledTimes(1)); expect(replace).toHaveBeenCalledWith("/login");
});
it("reconciles an ambiguous logout and refuses to claim success during service failure", async () => {
  const cleared = vi.fn(); vi.mocked(auth.logout).mockRejectedValue(new Error("lost"));
  render(<SessionControls onSignedOut={cleared} />); await screen.findByText("admin");
  vi.mocked(auth.getAuthSession).mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  await screen.findByText(/Sign-out could not be confirmed/); expect(cleared).not.toHaveBeenCalled();
  vi.mocked(auth.getAuthSession).mockRejectedValueOnce(new ReportApiError(401, "unauthenticated", "Authentication required", false));
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  await waitFor(() => expect(cleared).toHaveBeenCalledTimes(1));
});
