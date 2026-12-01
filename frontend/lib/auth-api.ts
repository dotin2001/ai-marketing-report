/** Browser sessions: metadata and CSRF stay in memory; the cookie is HttpOnly. */
import { ReportApiError, record, invalidResponse, networkError } from "./api-client";

export interface AuthSession { principal_id: string; username: string; expires_at: string; csrf_token: string }
let cached: AuthSession | null = null;
let reading: Promise<AuthSession> | null = null;
let generation = 0;

export function clearAuthSession() { generation++; cached = null; reading = null; }

function parseSession(body: unknown): AuthSession {
  const data = record(record(body)?.data);
  if (!data || typeof data.principal_id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.principal_id) ||
    typeof data.username !== "string" || !/^[A-Za-z0-9._-]{1,100}$/.test(data.username) ||
    typeof data.expires_at !== "string" || !Number.isFinite(Date.parse(data.expires_at)) ||
    typeof data.csrf_token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(data.csrf_token)) throw invalidResponse();
  return { principal_id: data.principal_id, username: data.username, expires_at: data.expires_at, csrf_token: data.csrf_token };
}

async function authRequest(path: string, init?: RequestInit): Promise<unknown> {
  let response: Response;
  try { response = await fetch(`/api/v1/auth/${path}`, { ...init, credentials: "same-origin", cache: "no-store" }); }
  catch { throw networkError(); }
  let body: unknown;
  try { body = await response.json(); } catch { body = null; }
  if (!response.ok) {
    const messages: Record<number, string> = {
      401: "Sign-in failed. Check your username and password, and confirm local login is enabled.",
      403: "Your session could not be verified. Sign in using the configured browser address.",
      422: "Enter a valid username and password.",
      429: "Too many sign-in attempts. Wait a minute before trying again.",
      503: "Sign-in is temporarily unavailable. Check that the backend, database and Redis are running.",
    };
    throw new ReportApiError(response.status, response.status === 401 ? "unauthenticated" : "auth_failed", messages[response.status] ?? "Sign-in could not be completed. Try again.", response.status >= 500 || response.status === 429);
  }
  return body;
}

export function getAuthSession(force = false): Promise<AuthSession> {
  if (force) clearAuthSession();
  if (cached && Date.parse(cached.expires_at) > Date.now()) return Promise.resolve(cached);
  if (reading) return reading;
  const captured = generation;
  const pending = authRequest("session").then(parseSession).then(session => {
    if (captured !== generation) throw new ReportApiError(409, "session_changed", "The session changed. Review it before continuing.", false);
    cached = session; return session;
  }).catch(error => { if (captured === generation) cached = null; throw error; }).finally(() => { if (reading === pending) reading = null; });
  reading = pending;
  return pending;
}

export async function login(username: string, password: string): Promise<AuthSession> {
  clearAuthSession();
  const captured = generation;
  parseSession(await authRequest("login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }) }));
  if (captured !== generation) throw new ReportApiError(409, "session_changed", "The session changed. Check it before continuing.", false);
  return getAuthSession(true);
}

export async function logout(): Promise<void> {
  const session = await getAuthSession();
  const captured = generation;
  const body = record(await authRequest("logout", { method: "POST", headers: { "X-CSRF-Token": session.csrf_token } }));
  if (record(body?.data)?.signed_out !== true) throw invalidResponse();
  if (captured === generation) clearAuthSession();
}

export function loginHref(returnTo = "/"): string { return `/login?returnTo=${encodeURIComponent(safeReturnTo(returnTo))}`; }
export function safeReturnTo(value: string): string {
  const uuid = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
  return value === "/" || value === "/reports/new" || new RegExp(`^/reports/${uuid}/(?:import|analysis|edit|versions(?:/${uuid})?)$`).test(value) ? value : "/";
}
