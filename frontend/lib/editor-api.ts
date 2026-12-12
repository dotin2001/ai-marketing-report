/** Public editor views. Exact decimals stay strings; response-only fields never enter PATCH. */
import { invalidResponse, record, request, ReportApiError } from "@/lib/api-client";
import { parseAnalysisJob, listAnalysisJobs, type AnalysisJob } from "@/lib/analysis-api";
import { applicable, reportIdentity } from "@/lib/analysis-recovery";
import type { ReportDetail } from "@/lib/reports-api";

export const sections = ["summary", "findings", "anomalies", "recommendations", "data_gaps"] as const;
export type Section = typeof sections[number];
export type Label = "observation" | "hypothesis" | "user_claim";
export interface Narrative { id: string; section: Section; content: string; classification: Label | null }
export interface Limitation { id: string; content: string }
export interface Claim extends Limitation { classification: "user_claim"; source_id: string | null }
export interface Chart { id: string; chart_type: "bar" | "line" | "table"; title: string; scope: string; x_label: string | null; y_label: string | null; metric_result_ids: string[] }
export interface Collections { narrative: Narrative[]; limitations: Limitation[]; claims: Claim[]; charts: Chart[] }
export interface Draft extends Collections { id: string; report_id: string; revision: number; current_metric_result_set_id: string | null; current_analysis_result_id: string | null }
export interface EditorReport extends ReportDetail { active_draft: Draft }
export interface Dataset { id: string; report_id: string; source_id: string; canonical_data_identity: string; period_start: string; period_end: string; metric_result_set_id: string | null }
export interface MetricBase { id: string; metric_name: "ctr" | "cpc" | "cpm" | "cpl"; scope: "report" | "campaign" | "currency"; group_identity: string; campaign_name: string | null; currency: string | null; represented_currencies: string[]; period_start: string; period_end: string; canonical_data_identity: string; calculation_version: string; calculated_at: string; inputs: Record<string, string> }
export type Metric = MetricBase & ({ availability: "available"; value: string; unit: string } | { availability: "unavailable"; unavailable_reason: "missing_input" | "zero_denominator" | "invalid_input" | "incompatible_currency" | "incomparable_period"; supporting_field: string | null });
export interface AIItem { section: Section; classification: Label; content: string }
export interface AIResult { id: string; model_identifier: string; prompt_version: string; request_provenance: string; created_at: string; sections: Record<Section, AIItem[]> }
export type Edits = { [K in keyof Collections]?: (Omit<Collections[K][number], "id"> & { id?: string })[] };
export type DraftPatch = { expected_revision: number } & Edits;
export interface EditorSnapshot { report: EditorReport; dataset: Dataset | null; metrics: Metric[]; analysis: AIResult | null; activeJob: AnalysisJob | null; metricError: string | null; analysisError: string | null }
const obj = (v: unknown) => { const r = record(v); if (!r) throw invalidResponse(); return r; };
const str = (v: unknown): string => { if (typeof v !== "string") throw invalidResponse(); return v; };
const positive = (v: unknown): number => { if (!Number.isSafeInteger(v) || (v as number) < 1) throw invalidResponse(); return v as number; };
export const uuid = (v: unknown): string => { const s = str(v); if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(s)) throw invalidResponse(); return s; };
const nullable = <T,>(v: unknown, parse: (v: unknown) => T): T | null => v === null ? null : parse(v);
const choice = <T extends string,>(v: unknown, values: readonly T[]): T => { if (!values.includes(v as T)) throw invalidResponse(); return v as T; };
const text = (v: unknown, max = 2000, min = 1): string => { const s = str(v); if ([...s].length < min || [...s].length > max) throw invalidResponse(); return s; };
const date = (v: unknown): string => { const s = str(v); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !Number.isFinite(Date.parse(s)) || new Date(s).toISOString().slice(0, 10) !== s) throw invalidResponse(); return s; };
const instant = (v: unknown): string => { const s = str(v); if (!/^\d{4}-\d{2}-\d{2}T/.test(s) || !Number.isFinite(Date.parse(s))) throw invalidResponse(); return s; };
function array<T>(v: unknown, parse: (v: unknown) => T, max = 100): T[] { if (!Array.isArray(v) || v.length > max) throw invalidResponse(); return v.map(parse); }
function unique<T extends { id: string }>(items: T[]): T[] { if (new Set(items.map(i => i.id)).size !== items.length) throw invalidResponse(); return items; }
const label = (v: unknown) => choice(v, ["observation", "hypothesis", "user_claim"] as const);
const decimal = (v: unknown): string => { const s = str(v); if (s.length > 4096 || !/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(s)) throw invalidResponse(); return s; };
function ordered<T>(v: unknown, parse: (r: Record<string, unknown>) => T, max = 100): T[] {
  const ordinals = new Set<string>();
  return array(v, entry => { const r = obj(entry), ordinal = positive(r.ordinal), key = `${r.section ?? ""}:${ordinal}`; if (ordinals.has(key)) throw invalidResponse(); ordinals.add(key); return parse(r); }, max);
}
export function parseDraft(v: unknown, reportId: string): Draft {
  const r = obj(v); if (uuid(r.report_id) !== reportId) throw invalidResponse();
  return { id: uuid(r.id), report_id: reportId, revision: positive(r.revision), current_metric_result_set_id: nullable(r.current_metric_result_set_id, uuid), current_analysis_result_id: nullable(r.current_analysis_result_id, uuid),
    narrative: unique(ordered(r.narrative, n => ({ id: uuid(n.id), section: choice(n.section, sections), content: text(n.content), classification: nullable(n.classification, label) }))),
    limitations: unique(ordered(r.limitations, n => ({ id: uuid(n.id), content: text(n.content) }))),
    claims: unique(ordered(r.claims, n => ({ id: uuid(n.id), content: text(n.content), classification: choice(n.classification, ["user_claim"] as const), source_id: nullable(n.source_id, uuid) }))),
    charts: unique(ordered(r.charts, n => { const ids = array(n.metric_result_ids, uuid, 8); if (!ids.length || new Set(ids).size !== ids.length) throw invalidResponse(); return { id: uuid(n.id), chart_type: choice(n.chart_type, ["bar", "line", "table"] as const), title: text(n.title, 160), scope: text(n.scope, 64), x_label: nullable(n.x_label, v => text(v, 80, 0)), y_label: nullable(n.y_label, v => text(v, 80, 0)), metric_result_ids: ids }; }, 16)) };
}
export function parseEditorReport(v: unknown, reportId: string): EditorReport {
  const r = obj(v), p = obj(r.period), draft = parseDraft(r.active_draft, reportId);
  if (uuid(r.id) !== reportId) throw invalidResponse();
  const start = date(p.start_date), end = date(p.end_date); if (end < start) throw invalidResponse();
  const metric = nullable(r.current_metric_result_set_id, uuid), analysis = nullable(r.current_analysis_result_id, uuid);
  return { id: reportId, name: text(r.name, 200), stage: str(r.stage), period: { start_date: start, end_date: end }, created_at: instant(r.created_at), updated_at: instant(r.updated_at), objectives: array(r.objectives, v => text(v), 20), active_draft: draft, current_source_id: nullable(r.current_source_id, uuid), current_dataset_id: nullable(r.current_dataset_id, uuid), current_metric_result_set_id: metric, current_analysis_result_id: analysis };
}
export function parseDataset(v: unknown, report: Pick<ReportDetail, "id" | "current_dataset_id" | "current_source_id" | "period" | "current_metric_result_set_id">): Dataset {
  const r = obj(v); if (uuid(r.id) !== report.current_dataset_id || uuid(r.report_id) !== report.id || uuid(r.source_id) !== report.current_source_id || date(r.period_start) !== report.period.start_date || date(r.period_end) !== report.period.end_date || nullable(r.metric_result_set_id, uuid) !== report.current_metric_result_set_id) throw invalidResponse();
  return { id: uuid(r.id), report_id: report.id, source_id: uuid(r.source_id), canonical_data_identity: text(r.canonical_data_identity), period_start: date(r.period_start), period_end: date(r.period_end), metric_result_set_id: nullable(r.metric_result_set_id, uuid) };
}
export function parseMetrics(v: unknown, dataset: Dataset): Metric[] {
  const body = obj(v); if (uuid(body.result_set_id) !== dataset.metric_result_set_id) throw invalidResponse();
  return unique(array(body.data, v => { const r = obj(v), inputs = obj(r.inputs);
    if (date(r.period_start) !== dataset.period_start || date(r.period_end) !== dataset.period_end || str(r.canonical_data_identity) !== dataset.canonical_data_identity) throw invalidResponse();
    const base: MetricBase = { id: uuid(r.id), metric_name: choice(r.metric_name, ["ctr", "cpc", "cpm", "cpl"] as const), scope: choice(r.scope, ["report", "campaign", "currency"] as const), group_identity: text(r.group_identity), campaign_name: nullable(r.campaign_name, str), currency: nullable(r.currency, str), represented_currencies: array(r.represented_currencies, str, 300), period_start: date(r.period_start), period_end: date(r.period_end), canonical_data_identity: str(r.canonical_data_identity), calculation_version: text(r.calculation_version), calculated_at: instant(r.calculated_at), inputs: Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, decimal(v)])) };
    if (r.availability === "available") { if (r.unavailable_reason !== undefined || r.supporting_field !== undefined) throw invalidResponse(); return { ...base, availability: "available" as const, value: decimal(r.value), unit: text(r.unit) }; }
    if (r.availability !== "unavailable" || r.value !== undefined || r.unit !== undefined) throw invalidResponse();
    return { ...base, availability: "unavailable" as const, unavailable_reason: choice(r.unavailable_reason, ["missing_input", "zero_denominator", "invalid_input", "incompatible_currency", "incomparable_period"] as const), supporting_field: nullable(r.supporting_field, str) };
  }, 100000));
}
export function parseAI(v: unknown, report: EditorReport, jobId: string): { job: AnalysisJob; result: AIResult | null } {
  const job = parseAnalysisJob(v, report.id, jobId), r = obj(v);
  if (!applicable(job, report) || job.state === "succeeded" && report.active_draft.current_analysis_result_id !== report.current_analysis_result_id) throw invalidResponse();
  if (job.state !== "succeeded") return { job, result: null };
  const a = obj(r.result); if (uuid(a.id) !== report.current_analysis_result_id) throw invalidResponse();
  return { job, result: { id: uuid(a.id), model_identifier: text(a.model_identifier), prompt_version: text(a.prompt_version), request_provenance: text(a.request_provenance, 500), created_at: instant(a.created_at), sections: Object.fromEntries(sections.map(section => [section, ordered(a[section], item => { if (item.section !== section) throw invalidResponse(); return { section, classification: label(item.classification), content: text(item.content) }; })])) as Record<Section, AIItem[]> } };
}
const path = (reportId: string) => `/reports/${encodeURIComponent(reportId)}`;
export function editorError(cause: unknown): ReportApiError {
  const e = cause instanceof ReportApiError ? cause : new ReportApiError(0, "network_error", "", true);
  const message = e.status === 401 ? "Authentication is required to edit reports." : e.status === 403 ? "Your session needs review. Sign in again before retrying this action." : e.status === 404 ? "The requested report was not found." : e.status === 409 ? "The saved draft changed. Review saved and local content before saving again." : e.status === 422 ? "The draft is invalid. Review the highlighted fields." : "Could not complete the editor request. Refresh to reconcile the saved draft.";
  const allowed = new Set(["narrative", "limitations", "claims", "charts", "content", "classification", "section", "source_id", "id", "title", "scope", "x_label", "y_label", "metric_result_ids"]);
  const details = e.details.filter(d => d.path.every(p => typeof p === "number" ? p >= 0 && p < 100 : allowed.has(p)));
  return new ReportApiError(e.status, e.code, message, e.retryable, details);
}
export async function readEditorReport(reportId: string): Promise<EditorReport> { return parseEditorReport(obj(await request(path(reportId))).data, reportId); }
export async function patchDraft(reportId: string, draftId: string, command: DraftPatch): Promise<Draft> {
  // Whitelist top-level collections even if a caller has extra properties at runtime.
  const body: DraftPatch = { expected_revision: command.expected_revision };
  for (const field of ["narrative", "limitations", "claims", "charts"] as const) if (command[field] !== undefined) {
    const keys = { narrative: ["id", "section", "content", "classification"], limitations: ["id", "content"], claims: ["id", "content", "classification", "source_id"], charts: ["id", "chart_type", "title", "scope", "x_label", "y_label", "metric_result_ids"] }[field];
    Object.assign(body, { [field]: command[field]?.map(item => Object.fromEntries(Object.entries(item).filter(([key]) => keys.includes(key)))) });
  }
  const draft = parseDraft(obj(await request(`${path(reportId)}/draft`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).data, reportId);
  if (draft.id !== draftId || draft.revision !== command.expected_revision + 1) throw invalidResponse(); return draft;
}
export async function readEditor(reportId: string, live: () => boolean): Promise<EditorSnapshot | null> {
  for (let restart = 0; restart < 2; restart++) {
    const report = await readEditorReport(reportId); if (!live()) return null;
    const metricRead = async () => {
      if (!report.current_dataset_id) return { dataset: null, metrics: [] };
      const dataset = parseDataset(obj(await request(`${path(reportId)}/datasets/${report.current_dataset_id}`)).data, report);
      if (!live()) return { dataset: null, metrics: [] };
      const metrics = dataset.metric_result_set_id ? parseMetrics(await request(`${path(reportId)}/datasets/${dataset.id}/metrics`), dataset) : [];
      return { dataset, metrics };
    };
    const aiRead = async () => {
      if (!report.current_analysis_result_id && (!report.current_dataset_id || !report.current_metric_result_set_id)) return { job: null, result: null };
      let statusJob: AnalysisJob | null = null;
      let cursor: string | undefined; const seen = new Set<string>(), ids = new Set<string>();
      while (live()) {
        const page = await listAnalysisJobs(reportId, cursor); if (!live()) break;
        for (const item of page.data) {
          if (ids.has(item.id)) throw invalidResponse(); ids.add(item.id);
          const raw = obj(await request(`${path(reportId)}/analysis-jobs/${item.id}`)).data;
          const job = parseAnalysisJob(raw, reportId, item.id); if (!live()) break;
          if (applicable(job, report)) {
            if (job.state === "succeeded") {
              const attached = parseAI(raw, report, item.id);
              return { ...attached, job: statusJob ?? attached.job };
            }
            statusJob ??= job;
            if (!report.current_analysis_result_id) return parseAI(raw, report, item.id);
          }
        }
        if (!page.page.has_more) break;
        const next = page.page.next_cursor; if (!next || seen.has(next) || !page.data.length) throw invalidResponse(); seen.add(next); cursor = next;
      }
      if (report.current_analysis_result_id) throw invalidResponse(); return { job: null, result: null };
    };
    const [metrics, ai] = await Promise.allSettled([metricRead(), aiRead()]); if (!live()) return null;
    for (const result of [metrics, ai]) if (result.status === "rejected" && result.reason instanceof ReportApiError && [401, 404].includes(result.reason.status)) throw result.reason;
    const checked = await readEditorReport(reportId); if (!live()) return null;
    if (reportIdentity(checked) !== reportIdentity(report) || checked.active_draft.current_metric_result_set_id !== report.active_draft.current_metric_result_set_id || checked.active_draft.current_analysis_result_id !== report.active_draft.current_analysis_result_id) continue;
    return { report: checked, dataset: metrics.status === "fulfilled" ? metrics.value.dataset : null, metrics: metrics.status === "fulfilled" ? metrics.value.metrics : [], analysis: ai.status === "fulfilled" ? ai.value.result : null, activeJob: ai.status === "fulfilled" ? ai.value.job : null, metricError: metrics.status === "rejected" ? "Computed metrics could not be refreshed." : null, analysisError: ai.status === "rejected" ? "Attached analysis could not be refreshed." : null };
  }
  throw new ReportApiError(409, "report_changed", "Report changed; refresh before continuing.", true);
}
