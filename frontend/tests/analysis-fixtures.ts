import type { AnalysisJob, AnalysisState, AnalysisPage } from "@/lib/analysis-api";
import type { ReportDetail } from "@/lib/reports-api";
import { report, configId, datasetId } from "./import-fixtures";
export const jobId = "99999999-9999-4999-8999-999999999999";
export const resultId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const readyReport: ReportDetail = { ...report, stage: "analysis_ready", current_dataset_id: datasetId, current_metric_result_set_id: configId };
export function job(state: AnalysisState = "queued", count = 1): AnalysisJob {
  const failure = { code: "provider_timeout", message: "The analysis service timed out.", retryable: true };
  const time = "2026-01-01T00:00:00Z";
  return { id: jobId, report_id: report.id, state, attempt_count: count, created_at: time, updated_at: time, failure: state === "failed" ? failure : null, dataset_id: datasetId, metric_result_set_id: configId, draft_id: report.active_draft.id, draft_revision: 1, result_id: state === "succeeded" ? resultId : null, attempts: Array.from({ length: count }, (_, i) => ({ ordinal: i + 1, state: i + 1 === count ? state : "failed", queued_at: time, started_at: i + 1 === count && state === "queued" ? null : time, finished_at: i + 1 === count && (state === "queued" || state === "running") ? null : time, failure: i + 1 < count || state === "failed" ? failure : null })) };
}
export function history(...items: AnalysisJob[]): AnalysisPage { return { data: items, page: { limit: 25, has_more: false, next_cursor: null } }; }
export function reportFor(item: AnalysisJob): ReportDetail { return { ...readyReport, stage: item.state === "succeeded" ? "reviewing" : item.state === "failed" ? "analysis_ready" : "analysis_pending", current_analysis_result_id: item.result_id }; }
