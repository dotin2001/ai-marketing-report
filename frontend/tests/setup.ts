import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { webcrypto } from "node:crypto";

// jsdom supplies randomUUID but not the browser SubtleCrypto implementation.
Object.defineProperty(crypto, "subtle", { configurable: true, value: webcrypto.subtle });

afterEach(cleanup);


// Existing feature tests use a deterministic authenticated session preflight.
// Auth-specific tests unmock this module to exercise its actual network boundary.
vi.mock("@/lib/auth-api", async original => ({
  ...await original<typeof import("@/lib/auth-api")>(),
  getAuthSession: vi.fn(async () => ({ principal_id: "00000000-0000-4000-8000-000000000001", username: "admin", expires_at: "2099-01-01T00:00:00Z", csrf_token: "c".repeat(43) })),
}));
beforeEach(async () => {
  const auth = await import("@/lib/auth-api");
  auth.clearAuthSession();
});
