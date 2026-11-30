/** Only status/provenance crosses this boundary; narrative/provider text is discarded. */
import { invalidResponse, record, request, ReportApiError } from "@/lib/api-client";
import type { PageInfo } from "@/lib/reports-api";
export type AnalysisState = "queued" | "running" | "failed" | "succeeded";
export interface AnalysisFailure { code: string; message: string; retryable: boolean }
export interface AnalysisSummary { id: string; report_id: string; state: AnalysisState; attempt_count: number; created_at: string; updated_at: string; failure: AnalysisFailure | null }
export interface AnalysisAttempt { ordinal: number; state: AnalysisState; queued_at: string; started_at: string | null; finished_at: string | null; failure: AnalysisFailure | null }
export interface AnalysisJob extends AnalysisSummary { dataset_id: string; metric_result_set_id: string; draft_id: string; draft_revision: number; attempts: AnalysisAttempt[]; result_id: string | null }
export interface CreateAnalysisCommand { expected_revision: number; dataset_id: string; metric_result_set_id: string }
export interface RetryAnalysisCommand { expected_attempt_count: number }
export interface AnalysisPage { data: AnalysisSummary[]; page: PageInfo }
const failures: Record<string, string> = {
  provider_timeout: "The analysis service timed out.", provider_unavailable: "The analysis service was unavailable.",
  provider_refusal: "The analysis service declined this request.", incomplete_response: "The analysis service returned an incomplete response.",
  invalid_structured_output: "The analysis response did not pass validation.", stale_result: "The report input changed before analysis could be attached.",
};
export function analysisFailureMessage(code: string): string { return Object.hasOwn(failures, code) ? failures[code] : "Analysis failed. Review the current report and available recovery actions."; }
function object(v: unknown): Record<string, unknown> { const item = record(v); if (!item) throw invalidResponse(); return item; }
function string(v: unknown): string { if (typeof v !== "string") throw invalidResponse(); return v; }
function uuid(v: unknown): string { const s = string(v); if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) throw invalidResponse(); return s; }
function count(v: unknown): number { if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 1) throw invalidResponse(); return v; }
function instant(v: unknown): string { const s = string(v); if (!/^\d{4}-\d{2}-\d{2}T/.test(s) || !Number.isFinite(Date.parse(s))) throw invalidResponse(); return s; }
function nullable<T>(v: unknown, parse: (v: unknown) => T): T | null { return v === null ? null : parse(v); }
function state(v: unknown): AnalysisState { if (v !== "queued" && v !== "running" && v !== "failed" && v !== "succeeded") throw invalidResponse(); return v; }
function failure(v: unknown): AnalysisFailure | null {
  if (v === null) return null;
  const f = object(v); if (typeof f.retryable !== "boolean" || typeof f.code !== "string" || typeof f.message !== "string") throw invalidResponse();
  const known = Object.hasOwn(failures, f.code);
  return { code: known ? f.code : "unknown_failure", message: analysisFailureMessage(f.code), retryable: f.retryable };
}
function summary(v: unknown, reportId: string): AnalysisSummary {
  const r = object(v), parent = uuid(r.report_id);
  if (parent !== reportId) throw invalidResponse();
  return { id: uuid(r.id), report_id: parent, state: state(r.state), attempt_count: count(r.attempt_count), created_at: instant(r.created_at), updated_at: instant(r.updated_at), failure: failure(r.failure) };
}
export function parseAnalysisJob(v: unknown, reportId: string, jobId?: string): AnalysisJob {
  const r = object(v), s = summary(r, reportId);
  if ((jobId && s.id !== jobId) || !Array.isArray(r.attempts) || !r.attempts.length) throw invalidResponse();
  const attempts = r.attempts.map((v): AnalysisAttempt => { const a = object(v); return { ordinal: count(a.ordinal), state: state(a.state), queued_at: instant(a.queued_at), started_at: nullable(a.started_at, instant), finished_at: nullable(a.finished_at, instant), failure: failure(a.failure) }; });
  if (attempts.some((a, i) => a.ordinal > s.attempt_count || (i > 0 && a.ordinal <= attempts[i - 1].ordinal)) || attempts.at(-1)?.ordinal !== s.attempt_count || attempts.at(-1)?.state !== s.state) throw invalidResponse();
  const resultId = nullable(r.result_id, uuid);
  if (r.result !== undefined && r.result !== null && uuid(object(r.result).id) !== resultId) throw invalidResponse();
  if (s.state !== "succeeded" && resultId !== null) throw invalidResponse();
  return { ...s, dataset_id: uuid(r.dataset_id), metric_result_set_id: uuid(r.metric_result_set_id), draft_id: uuid(r.draft_id), draft_revision: count(r.draft_revision), attempts, result_id: resultId };
}
const path = (reportId: string) => `/reports/${encodeURIComponent(reportId)}/analysis-jobs`;
const data = (v: unknown) => object(v).data;
export function analysisError(cause: unknown): ReportApiError {
  if (!(cause instanceof ReportApiError)) return new ReportApiError(0, "network_error", "Could not refresh analysis status. Check the connection and refresh.", true);
  const messages: Record<string, string> = { network_error: "Could not connect to the analysis service. The request outcome may be uncertain.", invalid_response: "The analysis response was invalid. Refresh status to reconcile the outcome." };
  return new ReportApiError(cause.status, cause.code, messages[cause.code] ?? ({ unauthenticated: "Authentication is required to view analysis.", resource_not_found: "The requested report or analysis was not found.", revision_conflict: "The analysis input or attempt changed. Refresh status before acting again.", idempotency_conflict: "The request key conflicts with another command. Refresh and review before continuing.", job_not_retryable: "This job cannot be retried. Refresh its current status.", invalid_cursor: "Analysis history could not be recovered. Refresh status.", validation_failed: "The analysis request was invalid. Refresh current report references.", report_changed: "Report changed; refresh status before continuing." }[cause.code] ?? "The analysis request could not be completed. Refresh status."), cause.retryable);
}
export async function listAnalysisJobs(reportId: string, cursor?: string): Promise<AnalysisPage> {
  const query = new URLSearchParams({ limit: "25" }); if (cursor !== undefined) query.set("cursor", cursor);
  const body = object(await request(`${path(reportId)}?${query}`, undefined, "analysis")), page = object(body.page);
  if (!Array.isArray(body.data) || typeof page.has_more !== "boolean" || !(page.next_cursor === null || typeof page.next_cursor === "string" && page.next_cursor.length > 0) || page.has_more !== (page.next_cursor !== null)) throw invalidResponse();
  const items = body.data.map((v) => summary(v, reportId));
  if (new Set(items.map((j) => j.id)).size !== items.length) throw invalidResponse();
  return { data: items, page: { limit: count(page.limit), has_more: page.has_more, next_cursor: page.next_cursor } };
}
export async function getAnalysisJob(reportId: string, jobId: string): Promise<AnalysisJob> { return parseAnalysisJob(data(await request(`${path(reportId)}/${encodeURIComponent(jobId)}`, undefined, "analysis")), reportId, jobId); }
export async function createAnalysis(reportId: string, command: CreateAnalysisCommand, key: string): Promise<AnalysisJob> {
  const job = parseAnalysisJob(data(await request(path(reportId), { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify(command) }, "analysis")), reportId);
  if (job.dataset_id !== command.dataset_id || job.metric_result_set_id !== command.metric_result_set_id || job.draft_revision !== command.expected_revision) throw invalidResponse(); return job;
}
export async function retryAnalysis(reportId: string, jobId: string, command: RetryAnalysisCommand, key: string): Promise<AnalysisJob> {
  const job = parseAnalysisJob(data(await request(`${path(reportId)}/${encodeURIComponent(jobId)}/retry`, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify(command) }, "analysis")), reportId, jobId);
  if (job.attempt_count <= command.expected_attempt_count) throw invalidResponse(); return job;
}
