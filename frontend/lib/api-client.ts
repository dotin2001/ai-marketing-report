import { clearAuthSession, getAuthSession } from "./auth-api";

/** Same-origin API transport and safe public error boundary. */
export interface ApiFieldDetail {
  code: string;
  message: string;
  path: (string | number)[];
}

export class ReportApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly retryable: boolean,
    public readonly details: ApiFieldDetail[] = [],
  ) {
    super(message);
    this.name = "ReportApiError";
  }
}

export function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

const messages: Record<string, string> = {
  unauthenticated: "Authentication is required.",
  resource_not_found: "The requested resource was not found.",
  payload_too_large: "The source exceeds the server size limit. Choose a smaller input.",
  unsupported_media_type: "The selected file type is not supported. Choose a CSV file.",
  unsupported_encoding: "The source encoding is not supported. Use UTF-8 content.",
  validation_failed: "The source input is invalid. Review the highlighted fields.",
  idempotency_conflict: "This submission key was used for another input. Select or enter a new input.",
  invalid_cursor: "The report list changed. Start from the first page.",
  storage_unavailable: "The source service is temporarily unavailable. Try again.",
  revision_conflict: "The saved mapping changed. Read the current mapping before saving again.",
  stale_input: "The reviewed input changed. Reload and validate the current mapping.",
  warning_acknowledgement_required: "Acknowledge every warning from the current validation.",
  validation_response_too_large: "The validation evidence is too large. Correct or reduce the source input.",
  request_failed: "The request could not be completed. Try again.",
  invalid_state: "Wait for analysis and PDF jobs to finish or fail before removing this report.",
};

const analysisMessages: Record<string, string> = {
  unauthenticated: "Authentication is required to view analysis.",
  resource_not_found: "The requested report or analysis was not found.",
  revision_conflict: "The analysis input or attempt changed. Refresh status before acting again.",
  idempotency_conflict: "This request key conflicts with another analysis command. Refresh and review the request.",
  job_not_retryable: "This analysis cannot be retried. Refresh its current status.",
  validation_failed: "The analysis request was invalid. Refresh the current report references.",
  invalid_cursor: "Analysis history changed or its cursor expired. Refresh status.",
  request_failed: "The analysis request could not be completed. Refresh status.",
};

const versionMessages: Record<string, string> = {
  unauthenticated: "Authentication is required to view saved versions.",
  resource_not_found: "The requested report, version or export was not found.",
  revision_conflict: "The draft or export attempt changed. Refresh and review before acting again.",
  stale_input: "The captured input changed. Refresh and review before acting again.",
  idempotency_conflict: "This command conflicts with a prior request. Review history before choosing a new intent.",
  lifecycle_conflict: "The saved inputs are not ready. Review source confirmation and analysis in the editor.",
  job_not_retryable: "This export cannot be retried. Refresh its current status.",
  export_not_ready: "The PDF is not ready to download. Refresh export status.",
  dependency_unavailable: "PDF storage is temporarily unavailable. Try the download again.",
  invalid_cursor: "History changed or its cursor expired. Restart from the first page.",
  validation_failed: "The version request was invalid. Review the current draft or export.",
  invalid_request: "The version request was invalid. Review before trying again.",
  rate_limited: "Too many requests. Wait before trying again.",
  internal_error: "The command outcome could not be confirmed. Review history or resend the identical request.",
  request_failed: "The version request could not be completed. Try an explicit refresh.",
};

function details(value: unknown): ApiFieldDetail[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const entry = record(item);
    if (!entry || typeof entry.code !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(entry.code) ||
      !Array.isArray(entry.path) || entry.path.length > 5 ||
      !entry.path.every((part) => typeof part === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(part) || Number.isInteger(part) && part >= 0)) return [];
    return [{ code: entry.code, path: entry.path as (string | number)[], message: "This field is invalid." }];
  });
}

export function errorFromResponse(status: number, body: unknown, context?: "analysis" | "versions"): ReportApiError {
  if (status === 401 || status === 403) clearAuthSession();
  if (status === 403) return new ReportApiError(403, "forbidden", "Your session needs review. Sign in again before retrying this action.", false);
  const envelope = record(record(body)?.error);
  const suppliedCode = envelope?.code;
  if (context === "versions") {
    const code = status === 401 ? "unauthenticated" : status === 404 ? "resource_not_found" : typeof suppliedCode === "string" && Object.hasOwn(versionMessages, suppliedCode) ? suppliedCode : "request_failed";
    const paths = new Set(["expected_draft_id", "expected_draft_revision", "expected_attempt_count", "input_identity", "template_version", "cursor", "limit"]);
    return new ReportApiError(status, code, versionMessages[code], envelope?.retryable === true, details(envelope?.details).filter(d => ["required", "unknown_field", "invalid_field"].includes(d.code) && d.path.every(p => typeof p === "string" && paths.has(p))));
  }
  if (context === "analysis") {
    const code = status === 401 ? "unauthenticated" : status === 404 ? "resource_not_found" : typeof suppliedCode === "string" && Object.hasOwn(analysisMessages, suppliedCode) ? suppliedCode : "request_failed";
    return new ReportApiError(status, code, analysisMessages[code], envelope?.retryable === true, details(envelope?.details));
  }
  const code = typeof suppliedCode === "string" && Object.hasOwn(messages, suppliedCode)
    ? suppliedCode : status === 401 ? "unauthenticated" : status === 404 ? "resource_not_found" : "request_failed";
  return new ReportApiError(status, code, messages[code], envelope?.retryable === true, details(envelope?.details));
}

export function networkError(): ReportApiError {
  return new ReportApiError(0, "network_error", "Could not connect to the report service.", true);
}

export function invalidResponse(): ReportApiError {
  return new ReportApiError(502, "invalid_response", "The report response was invalid.", true);
}

export async function request(path: string, init?: RequestInit, context?: "analysis" | "versions"): Promise<unknown> {
  let response: Response;
  const unsafe = !["GET", "HEAD", "OPTIONS"].includes((init?.method ?? "GET").toUpperCase());
  let options = init;
  if (unsafe) {
    const session = await getAuthSession();
    const headers = new Headers(init?.headers);
    headers.set("X-CSRF-Token", session.csrf_token);
    options = { ...init, headers };
  }
  try {
    response = await fetch(`/api/v1${path}`, { ...options, credentials: "same-origin", cache: "no-store" });
  } catch {
    throw networkError();
  }
  let body: unknown;
  try { body = await response.json(); } catch { body = null; }
  if (!response.ok) throw errorFromResponse(response.status, body, context);
  return body;
}
