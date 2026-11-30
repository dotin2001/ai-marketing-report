import { invalidResponse, ReportApiError } from "@/lib/api-client";
import { getAnalysisJob, listAnalysisJobs, type AnalysisJob, type CreateAnalysisCommand, type RetryAnalysisCommand } from "@/lib/analysis-api";
import { getReport, type ReportDetail } from "@/lib/reports-api";
export interface AnalysisSnapshot { report: ReportDetail; current: AnalysisJob | null; historical: AnalysisJob | null }
export type AnalysisOperation =
  | { kind: "create"; key: string; command: CreateAnalysisCommand; draftId: string; input: string }
  | { kind: "retry"; key: string; command: RetryAnalysisCommand; jobId: string; input: string };
export function inputIdentity(report: ReportDetail): string { return JSON.stringify([report.id, report.active_draft.id, report.active_draft.revision, report.current_source_id, report.current_dataset_id, report.current_metric_result_set_id, report.period.start_date, report.period.end_date]); }
export function reportIdentity(report: ReportDetail): string { return JSON.stringify([inputIdentity(report), report.current_analysis_result_id, report.stage]); }
export function applicable(job: AnalysisJob, report: ReportDetail): boolean {
  if (job.report_id !== report.id || job.dataset_id !== report.current_dataset_id || job.metric_result_set_id !== report.current_metric_result_set_id || job.draft_id !== report.active_draft.id) return false;
  return job.state === "succeeded" ? job.result_id !== null && job.result_id === report.current_analysis_result_id : job.draft_revision === report.active_draft.revision;
}
export function acknowledges(job: AnalysisJob, pending: AnalysisOperation): boolean { return pending.kind === "retry" ? job.id === pending.jobId && job.attempt_count > pending.command.expected_attempt_count : job.dataset_id === pending.command.dataset_id && job.metric_result_set_id === pending.command.metric_result_set_id && job.draft_id === pending.draftId && job.draft_revision === pending.command.expected_revision; }
export function regresses(incoming: AnalysisJob, known: AnalysisJob): boolean {
  if (incoming.id !== known.id) return false;
  if (incoming.attempt_count !== known.attempt_count) return incoming.attempt_count < known.attempt_count;
  const terminal = known.state === "failed" || known.state === "succeeded";
  return Date.parse(incoming.updated_at) < Date.parse(known.updated_at) || (terminal && incoming.state !== known.state) || (known.state === "running" && incoming.state === "queued");
}
export async function readAnalysisReport(reportId: string): Promise<ReportDetail> { const report = await getReport(reportId); if (report.id !== reportId) throw invalidResponse(); return report; }
export async function recoverAnalysis(reportId: string, live: () => boolean, pending: AnalysisOperation | null): Promise<{ snapshot: AnalysisSnapshot; acknowledged: boolean } | null> {
  for (let restart = 0; restart < 2; restart++) {
    const report = await readAnalysisReport(reportId); if (!live()) return null;
    let current: AnalysisJob | null = null, historical: AnalysisJob | null = null, acknowledged = false;
    let cursor: string | undefined;
    const cursors = new Set<string>(), jobs = new Set<string>();
    let done = false;
    while (!done) {
      const page = await listAnalysisJobs(reportId, cursor); if (!live()) return null;
      for (const item of page.data) {
        if (jobs.has(item.id)) throw invalidResponse(); jobs.add(item.id);
        const detail = await getAnalysisJob(reportId, item.id); if (!live()) return null;
        if (!current && applicable(detail, report)) current = detail;
        else if (!historical) historical = detail;
        if (pending && acknowledges(detail, pending)) acknowledged = true;
        if (current && (!pending || acknowledged)) { done = true; break; }
      }
      if (done || !page.page.has_more) break;
      const next = page.page.next_cursor;
      if (!next || cursors.has(next) || !page.data.length) throw invalidResponse();
      cursors.add(next); cursor = next;
    }
    const checked = await readAnalysisReport(reportId); if (!live()) return null;
    if (reportIdentity(checked) === reportIdentity(report)) return { snapshot: { report: checked, current, historical }, acknowledged };
  }
  throw new ReportApiError(409, "report_changed", "Report changed; refresh status before continuing.", true);
}
