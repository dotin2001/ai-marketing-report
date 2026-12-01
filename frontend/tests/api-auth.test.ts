import { beforeEach, expect, it, vi } from "vitest";
vi.unmock("@/lib/auth-api");
import { request } from "@/lib/api-client";
import { clearAuthSession } from "@/lib/auth-api";
const session = { principal_id: "00000000-0000-4000-8000-000000000001", username: "admin", expires_at: "2099-01-01T00:00:00Z", csrf_token: "c".repeat(43) };
const fetcher = vi.fn();
beforeEach(() => { clearAuthSession(); fetcher.mockReset(); vi.stubGlobal("fetch", fetcher); });
it("preserves payloads and idempotency while coalescing CSRF preflight for all writes", async () => {
  fetcher.mockImplementation(async (path: string) => new Response(JSON.stringify(path.endsWith("/auth/session") ? { data: session } : { data: {} })));
  const body = JSON.stringify({ expected_revision: 2 });
  await Promise.all(["/reports", "/sources", "/analysis-jobs", "/versions", "/pdf-exports", "/restore"].map(path => request(path, { method: "POST", body, headers: { "Idempotency-Key": "captured-key", "Content-Type": "application/json", "X-CSRF-Token": "attacker" } })));
  expect(fetcher.mock.calls.filter(c => c[0].endsWith("/auth/session"))).toHaveLength(1);
  for (const [,init] of fetcher.mock.calls.slice(1)) {
    expect(init.body).toBe(body); expect(init.headers.get("Idempotency-Key")).toBe("captured-key");
    expect(init.headers.get("X-CSRF-Token")).toBe(session.csrf_token);
  }
  const form = new FormData(); form.append("file", "data");
  await request("/source", { method: "POST", body: form });
  expect(fetcher.mock.lastCall?.[1].body).toBe(form); expect(fetcher.mock.lastCall?.[1].headers.has("Content-Type")).toBe(false);
});
it("never replays on auth or CSRF failure and clears metadata before explicit review", async () => {
  fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ data: session }))).mockResolvedValueOnce(new Response("{}", { status: 403 }));
  await expect(request("/versions", { method: "POST" })).rejects.toMatchObject({ status: 403, code: "forbidden" });
  expect(fetcher).toHaveBeenCalledTimes(2);
  fetcher.mockResolvedValueOnce(new Response("{}", { status: 401 }));
  await expect(request("/versions", { method: "POST" })).rejects.toMatchObject({ status: 401 });
  expect(fetcher).toHaveBeenCalledTimes(3);
});
