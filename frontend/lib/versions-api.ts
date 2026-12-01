/** Saved public data only. Historical numbers are never recomputed or replaced by live reads. */
import { errorFromResponse, invalidResponse, networkError, record, request, ReportApiError } from "@/lib/api-client";
import { parseDraft, sections, uuid, type Draft, type Label, type Section } from "@/lib/editor-api";

const obj = (v: unknown) => { const r = record(v); if (!r) throw invalidResponse(); return r; };
const text = (v: unknown, max = 100000): string => { if (typeof v !== "string" || !v.length || v.length > max) throw invalidResponse(); return v; };
const integer = (v: unknown, min = 1): number => { if (!Number.isSafeInteger(v) || (v as number) < min) throw invalidResponse(); return v as number; };
const choice = <T extends string>(v: unknown, options: readonly T[]): T => { if (!options.includes(v as T)) throw invalidResponse(); return v as T; };
const nullable = <T>(v: unknown, parse: (v: unknown) => T): T | null => v == null ? null : parse(v);
const list = <T>(v: unknown, parse: (v: unknown) => T, max = 100000): T[] => { if (!Array.isArray(v) || v.length > max) throw invalidResponse(); return v.map(entry => parse(entry)); };
const hash = (v: unknown) => { const s = text(v, 64); if (!/^[a-f0-9]{64}$/.test(s)) throw invalidResponse(); return s; };
const decimal = (v: unknown) => { const s = text(v, 4096); if (!/^-?(0|[1-9]\d*)(\.\d+)?$/.test(s)) throw invalidResponse(); return s; };
const currency = (v: unknown) => { const s = text(v, 3); if (!/^[A-Z]{3}$/.test(s)) throw invalidResponse(); return s; };
const instant = (v: unknown) => { const s = text(v, 64); if (!/^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:\d\d)$/.test(s) || !Number.isFinite(Date.parse(s))) throw invalidResponse(); return s; };
const date = (v: unknown) => { const s = text(v, 10); if (!/^\d{4}-\d\d-\d\d$/.test(s) || !Number.isFinite(Date.parse(s)) || new Date(s).toISOString().slice(0, 10) !== s) throw invalidResponse(); return s; };
function unique<T>(values: T[]): T[] { if (new Set(values).size !== values.length) throw invalidResponse(); return values; }
const chartLabel = (v: unknown): string => { if (typeof v !== "string" || v.length > 80) throw invalidResponse(); return v; };
const labels = ["observation", "hypothesis", "user_claim"] as const;
const states = ["queued", "running", "succeeded", "failed"] as const;
export type ExportState = typeof states[number];
export interface Failure { code: string; retryable: boolean; message: string }
const failureMessages: Record<string, string> = { render_failed: "PDF rendering failed.", renderer_timeout: "PDF rendering timed out.", storage_unavailable: "PDF storage is temporarily unavailable.", invalid_snapshot: "This saved snapshot cannot be rendered.", artifact_validation_failed: "The generated artifact failed validation." };
function failure(v: unknown): Failure { const r = obj(v), code = choice(r.code, Object.keys(failureMessages)); if (typeof r.retryable !== "boolean") throw invalidResponse(); return { code, retryable: r.retryable, message: failureMessages[code] }; }
export interface ExportSummary { id: string; report_id: string; version_id: string; template_version: string; input_identity: string; state: ExportState; attempt_count: number; created_at: string; updated_at: string; failure: Failure | null }
export interface ExportFile { filename: string; content_type: "application/pdf"; byte_size: number; checksum: string; download_available: boolean }
export interface ExportDetail extends ExportSummary { attempts: { ordinal: number; state: ExportState; queued_at: string; started_at: string | null; finished_at: string | null; failure: Failure | null }[]; file: ExportFile | null }
export interface VersionSummary { id: string; report_id: string; version_number: number; source_draft_id: string; source_draft_revision: number; template_version: string; snapshot_schema_version: 1 | 2; snapshot_identity: string; dataset_id: string | null; metric_result_set_id: string | null; analysis_result_id: string | null; latest_pdf_export: ExportSummary | null; created_at: string }
export interface SavedMetric { metric_result_id: string; name: string; scope: string; period_start: string; period_end: string; currency: string | null; represented_currencies: string[]; calculation_version: string; exact_inputs: Record<string, string>; availability: "available" | "unavailable"; value: string | null; unit: string | null; unavailable_reason: string | null }
export interface SavedItem { section: Section; ordinal: number; classification: Label | null; content: string }
export interface SavedChart { chart_type: "bar" | "line" | "table"; title: string; x_label: string | null; y_label: string | null; scope: string; metric_result_ids: string[] }
export interface Snapshot {
  schema_version: 1 | 2; report_id: string; report_name: string; period_start: string; period_end: string; objectives: string[]; template_version: string;
  source: { source_id: string; source_type: "text" | "csv"; checksum_sha256: string; byte_size: number; media_type: string; display_filename: string | null };
  confirmed_import: { confirmation_id: string; configuration_id: string; configuration_revision: number; normalization_policy_version: string; date_format: string | null; mappings: { source_column_ordinal: number; canonical_field: string }[]; validation_id: string; warning_codes: string[]; canonical_data_identity: string; row_count: number; currencies: string[] } | null;
  canonical_data_identity: string | null; dataset_id: string | null; metric_result_set_id: string | null; analysis_result_id: string | null;
  metrics: SavedMetric[]; analysis: { result_id: string; model_identifier: string; prompt_version: string; request_provenance: string; semantic_input_identity: string; numeric_source_identity: string; items: (SavedItem & { metric_result_ids: string[]; claim_ids: string[] })[] } | null;
  narrative: (SavedItem & { item_id: string })[]; limitations: string[]; claims: { claim_id: string; ordinal: number; classification: "user_claim"; content: string; source_id: string | null }[]; charts: SavedChart[];
}
export interface VersionDetail extends VersionSummary { snapshot: Snapshot }
export interface Creation { report_id: string; draft_id: string; draft_revision: number; version_id: string; snapshot_identity: string; outcome: "created" | "reused" }
export interface VersionCreated { data: VersionDetail; creation: Creation }
export interface Page<T> { data: T[]; page: { limit: number; has_more: boolean; next_cursor: string | null } }
export async function verifyExportVersion<T extends ExportSummary>(entry: T, version: VersionSummary): Promise<T> {
  if (entry.report_id !== version.report_id || entry.version_id !== version.id || entry.template_version !== version.template_version) throw invalidResponse();
  const snapshotBytes = Uint8Array.from(hash(version.snapshot_identity).match(/../g)!, h => parseInt(h, 16));
  const template = new TextEncoder().encode(version.template_version), input = new Uint8Array(snapshotBytes.length + template.length);
  input.set(snapshotBytes); input.set(template, snapshotBytes.length);
  const digest = await crypto.subtle.digest("SHA-256", input);
  if (entry.input_identity !== Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("")) throw invalidResponse();
  return entry;
}
export function versionError(cause: unknown): ReportApiError {
  if (cause instanceof ReportApiError) {
    if (["network_error", "invalid_response"].includes(cause.code)) return cause;
    return errorFromResponse(cause.status, { error: { code: cause.code, retryable: cause.retryable, details: cause.details } }, "versions");
  }
  return networkError();
}
export function parseExportSummary(v: unknown, reportId: string, versionId: string): ExportSummary {
  const r = obj(v); if (uuid(r.report_id) !== reportId || uuid(r.version_id) !== versionId) throw invalidResponse();
  const state = choice(r.state, states), f = nullable(r.failure, failure), created = instant(r.created_at), updated = instant(r.updated_at);
  if ((state === "failed") !== !!f || Date.parse(updated) < Date.parse(created)) throw invalidResponse();
  return { id: uuid(r.id), report_id: reportId, version_id: versionId, template_version: text(r.template_version, 64), input_identity: hash(r.input_identity), state, attempt_count: integer(r.attempt_count), created_at: created, updated_at: updated, failure: f };
}
export function parseExport(v: unknown, reportId: string, versionId: string, exportId?: string): ExportDetail {
  const r = obj(v), base = parseExportSummary(v, reportId, versionId);
  if (exportId && base.id !== exportId) throw invalidResponse();
  const attempts = list(r.attempts, v => { const a = obj(v), state = choice(a.state, states), f = nullable(a.failure, failure), queued = instant(a.queued_at), started = nullable(a.started_at, instant), finished = nullable(a.finished_at, instant);
    if ((state === "failed") !== !!f || (state === "queued" && (started || finished)) || (state !== "queued" && !started) || (["failed", "succeeded"].includes(state) !== !!finished) || (started && Date.parse(started) < Date.parse(queued)) || (finished && Date.parse(finished) < Date.parse(started!))) throw invalidResponse();
    return { ordinal: integer(a.ordinal), state, queued_at: queued, started_at: started, finished_at: finished, failure: f };
  });
  if (attempts.length !== base.attempt_count || attempts.some((a, i) => a.ordinal !== i + 1) || attempts.at(-1)?.state !== base.state) throw invalidResponse();
  const file = nullable(r.file, v => { const f = obj(v); if (typeof f.download_available !== "boolean") throw invalidResponse(); return { filename: text(f.filename, 255), content_type: choice(f.content_type, ["application/pdf"] as const), byte_size: integer(f.byte_size), checksum: hash(f.checksum), download_available: f.download_available }; });
  if ((base.state === "succeeded") !== !!file) throw invalidResponse();
  return { ...base, attempts, file };
}
export function parseVersionSummary(v: unknown, reportId: string): VersionSummary {
  const r = obj(v), id = uuid(r.id); if (uuid(r.report_id) !== reportId || ![1, 2].includes(r.snapshot_schema_version as number)) throw invalidResponse();
  const base: VersionSummary = { id, report_id: reportId, version_number: integer(r.version_number), source_draft_id: uuid(r.source_draft_id), source_draft_revision: integer(r.source_draft_revision), template_version: text(r.template_version, 64), snapshot_schema_version: r.snapshot_schema_version as 1 | 2, snapshot_identity: hash(r.snapshot_identity), dataset_id: nullable(r.dataset_id, uuid), metric_result_set_id: nullable(r.metric_result_set_id, uuid), analysis_result_id: nullable(r.analysis_result_id, uuid), latest_pdf_export: nullable(r.latest_pdf_export, v => parseExportSummary(v, reportId, id)), created_at: instant(r.created_at) };
  if (base.snapshot_schema_version === 1 && (base.dataset_id || base.metric_result_set_id || base.analysis_result_id) || base.latest_pdf_export && base.latest_pdf_export.template_version !== base.template_version) throw invalidResponse();
  return base;
}
function savedItem(v: unknown): SavedItem { const r = obj(v); return { section: choice(r.section, sections), ordinal: integer(r.ordinal), classification: nullable(r.classification, v => choice(v, labels)), content: text(r.content) }; }
function ordered<T extends { ordinal: number; section?: string }>(items: T[]): T[] { unique(items.map(i => `${i.section ?? ""}:${i.ordinal}`)); return items; }
export function parseVersion(v: unknown, reportId: string, versionId?: string): VersionDetail {
  const base = parseVersionSummary(v, reportId), r = obj(obj(v).snapshot), source = obj(r.source);
  if (versionId && base.id !== versionId || r.schema_version !== base.snapshot_schema_version || uuid(r.report_id) !== reportId || text(r.template_version) !== base.template_version) throw invalidResponse();
  const period_start = date(r.period_start), period_end = date(r.period_end); if (period_end < period_start) throw invalidResponse();
  const metrics = list(r.metrics, v => { const m = obj(v), availability = choice(m.availability, ["available", "unavailable"] as const), value = nullable(m.value, decimal), unit = nullable(m.unit, v => text(v, 64)), reason = nullable(m.unavailable_reason, v => choice(v, ["missing_input", "zero_denominator", "invalid_input", "incompatible_currency", "incomparable_period"] as const));
    if (availability === "available" ? value === null || unit === null || reason !== null : value !== null || unit !== null || reason === null) throw invalidResponse();
    const start = date(m.period_start), end = date(m.period_end); if (end < start) throw invalidResponse();
    return { metric_result_id: uuid(m.metric_result_id), name: choice(m.name, ["ctr", "cpc", "cpm", "cpl"] as const), availability, value, unit, unavailable_reason: reason, scope: text(m.scope, 64), period_start: start, period_end: end, currency: nullable(m.currency, currency), represented_currencies: unique(list(m.represented_currencies ?? [], currency, 300)), calculation_version: text(m.calculation_version, 64), exact_inputs: Object.fromEntries(Object.entries(obj(m.exact_inputs)).map(([k, v]) => [choice(k, ["clicks", "impressions", "spend", "leads"]), decimal(v)])) };
  }); unique(metrics.map(m => m.metric_result_id));
  const confirmed = nullable(r.confirmed_import, v => { const c = obj(v), mappings = list(c.mappings, v => { const m = obj(v); return { source_column_ordinal: integer(m.source_column_ordinal, 0), canonical_field: choice(m.canonical_field, ["date", "campaign_name", "currency", "clicks", "impressions", "spend", "leads"]) }; });
    unique(mappings.map(m => m.source_column_ordinal)); const fields = unique(mappings.map(m => m.canonical_field)); if (!["date", "campaign_name", "currency"].every(f => fields.some(field => field === f)) || !["clicks", "impressions", "spend", "leads"].some(f => fields.some(field => field === f))) throw invalidResponse();
    const currencies = unique(list(c.currencies, currency, 300)); if (!currencies.length) throw invalidResponse();
    return { confirmation_id: uuid(c.confirmation_id), configuration_id: uuid(c.configuration_id), configuration_revision: integer(c.configuration_revision), normalization_policy_version: text(c.normalization_policy_version, 64), date_format: nullable(c.date_format, v => text(v, 64)), mappings, validation_id: uuid(c.validation_id), warning_codes: list(c.warning_codes ?? [], v => choice(v, ["unmapped_column", "duplicate_row", "mixed_currency"])), canonical_data_identity: hash(c.canonical_data_identity), row_count: integer(c.row_count), currencies };
  });
  const narrative = ordered(list(r.narrative, v => ({ ...savedItem(v), item_id: uuid(obj(v).item_id) }))); unique(narrative.map(n => n.item_id));
  const claims = ordered(list(r.claims, v => { const c = obj(v); return { claim_id: uuid(c.claim_id), ordinal: integer(c.ordinal), content: text(c.content), classification: choice(c.classification ?? "user_claim", ["user_claim"] as const), source_id: nullable(c.source_id, uuid) }; })); unique(claims.map(c => c.claim_id));
  const analysis = nullable(r.analysis, v => { const a = obj(v); return { result_id: uuid(a.result_id), model_identifier: text(a.model_identifier, 255), prompt_version: text(a.prompt_version, 64), request_provenance: text(a.request_provenance, 500), semantic_input_identity: hash(a.semantic_input_identity), numeric_source_identity: hash(a.numeric_source_identity), items: ordered(list(a.items, v => { const i = obj(v), item = savedItem(v); if (!item.classification) throw invalidResponse(); return { ...item, metric_result_ids: list(i.metric_result_ids ?? [], uuid), claim_ids: list(i.claim_ids ?? [], uuid) }; })) }; });
  const charts = base.snapshot_schema_version === 1 ? [] : list(r.charts ?? [], v => { const c = obj(v), ids = unique(list(c.metric_result_ids, uuid, 8)); if (!ids.length) throw invalidResponse(); return { chart_type: choice(c.chart_type, ["bar", "line", "table"] as const), title: text(c.title, 160), scope: text(c.scope, 64), x_label: nullable(c.x_label, chartLabel), y_label: nullable(c.y_label, chartLabel), metric_result_ids: ids }; }, 16);
  const snapshot: Snapshot = { schema_version: base.snapshot_schema_version, report_id: reportId, report_name: text(r.report_name, 255), period_start, period_end, objectives: list(r.objectives, text), template_version: base.template_version, source: { source_id: uuid(source.source_id), source_type: choice(source.source_type, ["text", "csv"] as const), checksum_sha256: hash(source.checksum_sha256), byte_size: integer(source.byte_size, 0), media_type: text(source.media_type, 255), display_filename: nullable(source.display_filename, v => text(v, 255)) }, confirmed_import: confirmed, canonical_data_identity: nullable(r.canonical_data_identity, hash), dataset_id: base.snapshot_schema_version === 2 ? nullable(r.dataset_id, uuid) : null, metric_result_set_id: base.snapshot_schema_version === 2 ? nullable(r.metric_result_set_id, uuid) : null, analysis_result_id: base.snapshot_schema_version === 2 ? nullable(r.analysis_result_id, uuid) : null, metrics, analysis, narrative, limitations: list(r.limitations, text), claims, charts };
  if (!snapshot.objectives.length || (confirmed ? snapshot.canonical_data_identity !== confirmed.canonical_data_identity : snapshot.canonical_data_identity !== null || metrics.length > 0)) throw invalidResponse();
  if (base.snapshot_schema_version === 2) {
    if (snapshot.dataset_id !== base.dataset_id || snapshot.metric_result_set_id !== base.metric_result_set_id || snapshot.analysis_result_id !== base.analysis_result_id || (analysis?.result_id ?? null) !== snapshot.analysis_result_id) throw invalidResponse();
    if (snapshot.source.source_type === "text" ? !!(confirmed || snapshot.dataset_id || snapshot.metric_result_set_id || metrics.length || analysis || charts.length) : !confirmed || !snapshot.dataset_id || (!!metrics.length !== !!snapshot.metric_result_set_id)) throw invalidResponse();
  }
  return { ...base, snapshot };
}
function page<T>(v: unknown, parse: (v: unknown) => T): Page<T> { const r = obj(v), p = obj(r.page), data = list(r.data, parse, 100), limit = integer(p.limit), next = nullable(p.next_cursor, v => text(v, 2048)); if (limit > 100 || data.length > limit || typeof p.has_more !== "boolean" || p.has_more !== (next !== null) || p.has_more && !data.length) throw invalidResponse(); return { data, page: { limit, has_more: p.has_more, next_cursor: next } }; }
const root = (reportId: string) => `/reports/${uuid(reportId)}/versions`;
const target = (reportId: string, versionId: string) => `${root(reportId)}/${uuid(versionId)}`;
const exportsPath = (r: string, v: string) => `${target(r, v)}/pdf-exports`;
const query = (cursor?: string) => `?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
const post = (path: string, payload: object, key: string) => { if (!/^[A-Za-z0-9._:-]{1,128}$/.test(key)) throw invalidResponse(); return request(path, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify(payload) }, "versions"); };
export async function listVersions(r: string, cursor?: string): Promise<Page<VersionSummary>> { const result = page(await request(root(r) + query(cursor), undefined, "versions"), v => parseVersionSummary(v, r)); unique(result.data.map(v => v.id)); if (result.data.some((v, i) => i > 0 && v.version_number >= result.data[i - 1].version_number)) throw invalidResponse(); return result; }
export async function readVersion(r: string, v: string): Promise<VersionDetail> { return parseVersion(obj(await request(target(r, v), undefined, "versions")).data, r, v); }
export async function createVersion(r: string, command: { expected_draft_id: string; expected_draft_revision: number }, key: string): Promise<VersionCreated> {
  const payload = { expected_draft_id: uuid(command.expected_draft_id), expected_draft_revision: integer(command.expected_draft_revision) }, envelope = obj(await post(root(r), payload, key)), data = parseVersion(envelope.data, r), c = obj(envelope.creation);
  const creation: Creation = { report_id: uuid(c.report_id), draft_id: uuid(c.draft_id), draft_revision: integer(c.draft_revision), version_id: uuid(c.version_id), snapshot_identity: hash(c.snapshot_identity), outcome: choice(c.outcome, ["created", "reused"] as const) };
  if (creation.report_id !== r || creation.draft_id !== payload.expected_draft_id || creation.draft_revision !== payload.expected_draft_revision || creation.version_id !== data.id || creation.snapshot_identity !== data.snapshot_identity || creation.outcome === "created" && (data.source_draft_id !== creation.draft_id || data.source_draft_revision !== creation.draft_revision)) throw invalidResponse();
  return { data, creation };
}
export async function restoreVersion(r: string, v: string, command: { expected_draft_id: string; expected_draft_revision: number }, key: string): Promise<Draft> { return parseDraft(obj(await post(`${target(r, v)}/restore`, { expected_draft_id: uuid(command.expected_draft_id), expected_draft_revision: integer(command.expected_draft_revision) }, key)).data, r); }
export async function listExports(r: string, v: string, cursor?: string): Promise<Page<ExportSummary>> { const result = page(await request(exportsPath(r, v) + query(cursor), undefined, "versions"), entry => parseExportSummary(entry, r, v)); unique(result.data.map(e => e.id)); if (result.data.some((e, i) => i > 0 && (Date.parse(e.created_at) > Date.parse(result.data[i - 1].created_at) || Date.parse(e.created_at) === Date.parse(result.data[i - 1].created_at) && e.id >= result.data[i - 1].id))) throw invalidResponse(); return result; }
export async function readExport(r: string, v: string, e: string): Promise<ExportDetail> { return parseExport(obj(await request(`${exportsPath(r, v)}/${uuid(e)}`, undefined, "versions")).data, r, v, e); }
export async function createExport(r: string, v: string, template: string, key: string): Promise<ExportDetail> { if (template !== "report-v1") throw invalidResponse(); const result = parseExport(obj(await post(exportsPath(r, v), { template_version: template }, key)).data, r, v); if (result.template_version !== template) throw invalidResponse(); return result; }
export async function retryExport(r: string, v: string, e: string, command: { input_identity: string; expected_attempt_count: number }, key: string): Promise<ExportDetail> { const payload = { input_identity: hash(command.input_identity), expected_attempt_count: integer(command.expected_attempt_count) }, result = parseExport(obj(await post(`${exportsPath(r, v)}/${uuid(e)}/retry`, payload, key)).data, r, v, e); if (result.input_identity !== payload.input_identity || result.attempt_count <= payload.expected_attempt_count) throw invalidResponse(); return result; }
export function exportAdvances(prior: ExportDetail | null, next: ExportDetail): boolean { return !prior || prior.id !== next.id || (next.input_identity === prior.input_identity && next.template_version === prior.template_version && next.attempt_count >= prior.attempt_count && Date.parse(next.updated_at) >= Date.parse(prior.updated_at) && !(next.attempt_count === prior.attempt_count && ["failed", "succeeded"].includes(prior.state) && !["failed", "succeeded"].includes(next.state)) && !(next.attempt_count === prior.attempt_count && prior.state === "running" && next.state === "queued")); }

export const PDF_MAX_BYTES = 1073741824;
export async function downloadPdf(r: string, v: string, e: string, versionNumber: number, file: ExportFile, signal?: AbortSignal): Promise<void> {
  if (!file.download_available || file.byte_size > PDF_MAX_BYTES) throw invalidResponse();
  let response: Response; try { response = await fetch(`/api/v1${exportsPath(r, v)}/${uuid(e)}/download`, { credentials: "same-origin", cache: "no-store", signal }); } catch { throw networkError(); }
  if (!response.ok) { let body: unknown = null; try { body = await response.json(); } catch {} throw errorFromResponse(response.status, body, "versions"); }
  const length = response.headers.get("Content-Length");
  if (response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/pdf" || length !== null && (!/^\d+$/.test(length) || Number(length) !== file.byte_size) || !response.body) { await response.body?.cancel(); throw invalidResponse(); }
  const reader = response.body.getReader(), chunks: Uint8Array<ArrayBuffer>[] = []; let size = 0;
  try { for (;;) { const { value, done } = await reader.read(); if (done) break; size += value.byteLength; if (signal?.aborted || size > file.byte_size || size > PDF_MAX_BYTES) throw invalidResponse(); chunks.push(new Uint8Array(value)); } const header = new Uint8Array(5); let offset = 0; for (const chunk of chunks) { const part = chunk.slice(0, 5 - offset); header.set(part, offset); offset += part.length; if (offset === 5) break; } if (size !== file.byte_size || size < 5 || new TextDecoder().decode(header) !== "%PDF-") throw invalidResponse(); }
  catch { await reader.cancel().catch(() => {}); throw invalidResponse(); } finally { reader.releaseLock(); }
  if (signal?.aborted) throw invalidResponse();
  const disposition = response.headers.get("Content-Disposition") ?? ""; let name = disposition.match(/filename="([^"\r\n]*)"/i)?.[1] ?? "";
  const encoded = disposition.match(/filename\*=UTF-8''([^;\s]+)/i)?.[1]; if (encoded) { try { name = decodeURIComponent(encoded); } catch { name = ""; } }
  name = name.split(/[\\/]/).at(-1)?.replace(/[\u0000-\u001f\u007f]/g, "").replace(/[^\p{L}\p{N}._ -]/gu, "").trim() ?? "";
  if (!name || !name.toLowerCase().endsWith(".pdf") || name.length > 200 || name.startsWith(".")) name = `report-version-${integer(versionNumber)}.pdf`;
  const url = URL.createObjectURL(new Blob(chunks, { type: "application/pdf" })), anchor = document.createElement("a");
  try { anchor.href = url; anchor.download = name; document.body.append(anchor); anchor.click(); } finally { anchor.remove(); URL.revokeObjectURL(url); }
}
