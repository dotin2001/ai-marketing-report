import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.unmock("@/lib/auth-api");
import { clearAuthSession, getAuthSession, login, logout, safeReturnTo } from "@/lib/auth-api";

const session = { principal_id: "00000000-0000-4000-8000-000000000001", username: "admin", expires_at: "2099-01-01T00:00:00Z", csrf_token: "c".repeat(43) };
const fetcher = vi.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(() => { clearAuthSession(); fetcher.mockReset(); vi.stubGlobal("fetch", fetcher); });
afterEach(() => vi.unstubAllGlobals());

describe("auth boundary", () => {
  it("coalesces reads, confirms login and revokes logout without persistent tokens", async () => {
    fetcher.mockImplementation(async () => json({ data: session }));
    const [a,b] = await Promise.all([getAuthSession(),getAuthSession()]);
    expect(a).toEqual(session); expect(b).toEqual(session); expect(fetcher).toHaveBeenCalledTimes(1);
    await login("admin", "private-password");
    expect(fetcher.mock.calls[1][0]).toBe("/api/v1/auth/login");
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ username: "admin", password: "private-password" });
    expect(fetcher.mock.calls[1][1]).toMatchObject({ credentials: "same-origin", cache: "no-store" });
    expect(fetcher.mock.calls[2][0]).toBe("/api/v1/auth/session");
    fetcher.mockResolvedValueOnce(json({ data: { signed_out: true } }));
    await logout();
    expect(fetcher.mock.lastCall?.[1].headers["X-CSRF-Token"]).toBe(session.csrf_token);
    expect(localStorage.length).toBe(0); expect(sessionStorage.length).toBe(0);
  });
  it.each([401,403,422,429,503])("normalizes %s without rendering server messages", async status => {
    fetcher.mockResolvedValue(json({ error: { message: "provider-secret" } }, status));
    await expect(getAuthSession()).rejects.toMatchObject({ status });
    await expect(getAuthSession()).rejects.not.toHaveProperty("message", "provider-secret");
  });
  it("rejects malformed metadata and stale responses after a new session generation", async () => {
    fetcher.mockResolvedValueOnce(json({ data: { ...session, csrf_token: "bad" } }));
    await expect(getAuthSession()).rejects.toMatchObject({ code: "invalid_response" });
    let resolve!: (r: Response) => void;
    fetcher.mockReturnValueOnce(new Promise<Response>(r => { resolve = r; }));
    const previous = getAuthSession();
    clearAuthSession(); resolve(json({ data: session }));
    await expect(previous).rejects.toMatchObject({ code: "session_changed" });
    fetcher.mockRejectedValueOnce(new Error("secret"));
    await expect(getAuthSession()).rejects.toMatchObject({ code: "network_error" });
  });
  it("allows only known canonical local report return routes", () => {
    expect(safeReturnTo("/reports/new")).toBe("/reports/new");
    expect(safeReturnTo(`/reports/${session.principal_id}/edit`)).toContain("/edit");
    for (const target of ["//evil.test", "https://evil.test", "/\\evil.test", "/reports/%2f%2fevil", "/reports/new?next=https://evil"]) expect(safeReturnTo(target)).toBe("/");
  });
});
