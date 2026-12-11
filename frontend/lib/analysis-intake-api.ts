/** Stateless preflight evidence is never a persisted validation or authorization token. */
import { invalidResponse, record, request } from "./api-client";
import { canonicalFields, dateFormats, parseNormalizedPreview, type CanonicalField, type DateFormat, type Mapping, type NormalizedPreview } from "./imports-api";
import { parseSourcePreview, type SourcePreview } from "./sources-api";

export interface IntakeOptions { mappings?: Mapping[]; date_format?: DateFormat; period?: { start_date: string; end_date: string } }
export interface IntakeIssue { code: string; severity: "error" | "warning"; message: string; canonical_field: CanonicalField | null; source_column_ordinal: number | null; source_record_index: number | null; related_record_index: number | null }
export interface IntakeQuestion extends IntakeIssue { action: "choose_mapping" | "choose_date_format" | "enter_period" | "replace_csv"; candidate_ordinals: number[]; supported_date_formats: Exclude<DateFormat, null>[] }
export interface IntakeValidation { total_records: number; accepted_row_count: 0; rejected_row_count: number; row_count_explanation: string; error_count: number; warning_count: number; confirmation_blocked: boolean; confirmed: false; issues: IntakeIssue[]; normalized_preview: NormalizedPreview | null }
export interface IntakePreview {
  status: "needs_clarification" | "ready_for_review"; confirmed: false; request: string;
  file_checksum_sha256: string; display_filename: string; total_records: number;
  raw_preview: SourcePreview; mappings: Mapping[]; date_format: DateFormat; normalization_policy_version: "normalize-v1";
  metadata: { name: string; period: { start_date: string; end_date: string } | null; name_provenance: "request_prefix"; period_provenance: "csv_date_extent" | "owner_period" | null };
  questions: IntakeQuestion[]; validation: IntakeValidation | null;
}
function object(v: unknown) { const r = record(v); if (!r) throw invalidResponse(); return r; }
function text(v: unknown) { if (typeof v !== "string") throw invalidResponse(); return v; }
function integer(v: unknown, min = 0) { if (typeof v !== "number" || !Number.isSafeInteger(v) || v < min) throw invalidResponse(); return v; }
function array<T>(v: unknown, parse: (x: unknown) => T) { if (!Array.isArray(v)) throw invalidResponse(); return v.map(x => parse(x)); }
function nullable<T>(v: unknown, parse: (x: unknown) => T): T | null { return v === null ? null : parse(v); }
function field(v: unknown): CanonicalField { const f = canonicalFields.find(x => x === v); if (!f) throw invalidResponse(); return f; }
function format(v: unknown): Exclude<DateFormat, null> { const f = dateFormats.find(x => x === v); if (!f) throw invalidResponse(); return f; }
function isoDate(v: unknown) { const s = text(v); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !Number.isFinite(Date.parse(s)) || new Date(s).toISOString().slice(0, 10) !== s) throw invalidResponse(); return s; }
function issue(v: unknown): IntakeIssue {
  const i = object(v), code = text(i.code);
  if (!/^[a-z][a-z0-9_]*$/.test(code) || !["error", "warning"].includes(text(i.severity))) throw invalidResponse();
  return { code, severity: i.severity as IntakeIssue["severity"], message: text(i.message), canonical_field: nullable(i.canonical_field, field), source_column_ordinal: nullable(i.source_column_ordinal, integer), source_record_index: nullable(i.source_record_index, v => integer(v, 1)), related_record_index: nullable(i.related_record_index, v => integer(v, 1)) };
}
export function parseIntakePreview(body: unknown): IntakePreview {
  const d = object(object(body).data), m = object(d.metadata);
  if (d.confirmed !== false || d.normalization_policy_version !== "normalize-v1" || !["needs_clarification", "ready_for_review"].includes(text(d.status)) || m.name_provenance !== "request_prefix") throw invalidResponse();
  const accepted = text(d.request), name = text(m.name), checksum = text(d.file_checksum_sha256);
  if (!accepted.trim() || accepted !== accepted.trim() || [...accepted].length > 2000 || !name.trim() || [...name].length > 200 || !/^[0-9a-f]{64}$/.test(checksum)) throw invalidResponse();
  const period = nullable(m.period, v => { const p = object(v), start = isoDate(p.start_date), end = isoDate(p.end_date); if (start > end) throw invalidResponse(); return { start_date: start, end_date: end }; });
  if (period ? !["csv_date_extent", "owner_period"].includes(text(m.period_provenance)) : m.period_provenance !== null) throw invalidResponse();
  const total = integer(d.total_records), raw = parseSourcePreview(d.raw_preview);
  if (raw.source_type !== "csv" || raw.total_records !== total || !raw.columns || !raw.rows || raw.columns.some((c, index) => c.ordinal !== index) || raw.rows.some((r, index) => r.record_index !== index + 1 || r.record_index > total) || !raw.truncated && raw.rows.length !== total) throw invalidResponse();
  const mappings = array(d.mappings, v => { const r = object(v); return { source_column_ordinal: integer(r.source_column_ordinal), canonical_field: field(r.canonical_field) }; });
  if (new Set(mappings.map(x => x.canonical_field)).size !== mappings.length || new Set(mappings.map(x => x.source_column_ordinal)).size !== mappings.length || mappings.some(x => x.source_column_ordinal >= raw.columns!.length)) throw invalidResponse();
  const questions = array(d.questions, v => {
    const q = object(v), i = issue(v), action = text(q.action);
    if (!["choose_mapping", "choose_date_format", "enter_period", "replace_csv"].includes(action)) throw invalidResponse();
    const candidate_ordinals = array(q.candidate_ordinals, integer), supported_date_formats = array(q.supported_date_formats, format);
    if (candidate_ordinals.some(x => x >= raw.columns!.length) || i.source_record_index !== null && i.source_record_index > total) throw invalidResponse();
    return { ...i, action: action as IntakeQuestion["action"], candidate_ordinals, supported_date_formats };
  });
  const validation = nullable(d.validation, v => {
    const r = object(v), issues = array(r.issues, issue), error_count = integer(r.error_count), warning_count = integer(r.warning_count);
    const normalized_preview = nullable(r.normalized_preview, parseNormalizedPreview);
    if (r.confirmed !== false || r.accepted_row_count !== 0 || integer(r.total_records) !== total || integer(r.rejected_row_count) !== (error_count ? total : 0) || r.confirmation_blocked !== (error_count > 0) || issues.filter(x => x.severity === "error").length !== error_count || issues.filter(x => x.severity === "warning").length !== warning_count || normalized_preview && normalized_preview.total_records !== total || !error_count && !normalized_preview) throw invalidResponse();
    return { total_records: total, accepted_row_count: 0 as const, rejected_row_count: r.rejected_row_count as number, row_count_explanation: text(r.row_count_explanation), error_count, warning_count, confirmation_blocked: error_count > 0, confirmed: false as const, issues, normalized_preview };
  });
  const ready = !!period && total > 0 && !!validation && validation.error_count === 0 && !questions.some(q => q.severity === "error");
  if ((d.status === "ready_for_review") !== ready) throw invalidResponse();
  return { status: d.status as IntakePreview["status"], confirmed: false, request: accepted, file_checksum_sha256: checksum, display_filename: text(d.display_filename), total_records: total, raw_preview: raw, mappings, date_format: nullable(d.date_format, format), normalization_policy_version: "normalize-v1", metadata: { name, period, name_provenance: "request_prefix", period_provenance: m.period_provenance as IntakePreview["metadata"]["period_provenance"] }, questions, validation };
}
export async function preflightIntake(file: File, analysisRequest: string, options: IntakeOptions): Promise<IntakePreview> {
  // Native FormData rewrites text-field line endings to CRLF. Encode the multipart
  // body as a Blob so the complete objective and original File bytes stay exact.
  // Fetch supplies Content-Type from Blob.type, including this random boundary.
  const boundary = `mra-intake-${crypto.randomUUID()}`;
  const filename = file.name.replaceAll("\r", "%0D").replaceAll("\n", "%0A").replaceAll('"', "%22");
  const media = ["text/csv", "application/csv"].includes(file.type) ? file.type : "application/octet-stream";
  const data = new Blob([
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${media}\r\n\r\n`, file,
    `\r\n--${boundary}\r\nContent-Disposition: form-data; name="request"\r\n\r\n`, analysisRequest,
    `\r\n--${boundary}\r\nContent-Disposition: form-data; name="options"\r\n\r\n`, JSON.stringify(options),
    `\r\n--${boundary}--\r\n`,
  ], { type: `multipart/form-data; boundary=${boundary}` });
  const preview = parseIntakePreview(await request("/analysis-intake/preview", { method: "POST", body: data }));
  if (preview.request !== analysisRequest.trim()) throw invalidResponse();
  return preview;
}
