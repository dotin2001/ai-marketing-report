/** Revision-bound import review contracts. Numbers in canonical rows remain strings. */
import { invalidResponse, record, request } from "@/lib/api-client";

export const canonicalFields = ["date", "campaign_name", "currency", "impressions", "clicks", "spend", "leads"] as const;
export type CanonicalField = typeof canonicalFields[number];
export const dateFormats = ["%Y-%m-%d", "%m/%d/%Y", "%d/%m/%Y"] as const;
export type DateFormat = typeof dateFormats[number] | null;
export interface Mapping { source_column_ordinal: number; canonical_field: CanonicalField }
export interface ImportSettings { normalization_policy_version: "normalize-v1"; date_format: DateFormat; mappings: Mapping[] }
export interface ImportConfiguration extends ImportSettings { id: string; report_id: string; source_id: string; revision: number; confirmed: false; confirmed_import: ConfirmedImport | null }
interface Provenance { report_id: string; source_id: string; configuration_id: string; revision: number; source_checksum_sha256: string; normalization_policy_version: string; period_start: string; period_end: string; period_revision: number }
export interface ConfirmedImport extends Provenance { id: string; validation_id: string; confirmed_by: string; dataset_id: string; canonical_data_identity: string; row_count: number; accepted_row_count: number; rejected_row_count: number; row_count_explanation: string; metric_result_set_id: string | null; currencies: string[]; mappings: Mapping[] }
export interface ValidationIssue { id: string; code: string; severity: "error" | "warning"; message: string; canonical_field: CanonicalField | null; source_column_ordinal: number | null; source_record_index: number | null; related_record_index: number | null }
export interface NormalizedPreview { rows: { source_record_index: number; values: Partial<Record<CanonicalField, string>>; truncated_fields: CanonicalField[] }[]; total_records: number; returned_records: number; truncated: boolean }
export interface ImportValidation extends Provenance { id: string; total_records: number; accepted_row_count: number; rejected_row_count: number; row_count_explanation: string; error_count: number; warning_count: number; confirmation_blocked: boolean; confirmed: false; preview_identity: string | null; normalized_preview: NormalizedPreview | null; issues: ValidationIssue[] }
export interface ConfirmCommand { validation_id: string; expected_revision: number; acknowledged_warning_ids: string[] }

function object(value: unknown): Record<string, unknown> { const item = record(value); if (!item) throw invalidResponse(); return item; }
function text(value: unknown): string { if (typeof value !== "string") throw invalidResponse(); return value; }
function integer(value: unknown, min = 0): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min) throw invalidResponse(); return value; }
function bool(value: unknown): boolean { if (typeof value !== "boolean") throw invalidResponse(); return value; }
function uuid(value: unknown): string { const s = text(value); if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) throw invalidResponse(); return s; }
function digest(value: unknown): string { const s = text(value); if (!/^[0-9a-f]{64}$/.test(s)) throw invalidResponse(); return s; }
function date(value: unknown): string { const s = text(value); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s)) || new Date(s).toISOString().slice(0, 10) !== s) throw invalidResponse(); return s; }
function array<T>(value: unknown, parse: (v: unknown) => T): T[] { if (!Array.isArray(value)) throw invalidResponse(); return value.map(parse); }
function unique<T>(items: T[]): T[] { if (new Set(items).size !== items.length) throw invalidResponse(); return items; }
function field(value: unknown): CanonicalField { for (const name of canonicalFields) if (name === value) return name; throw invalidResponse(); }
function nullable<T>(value: unknown, parse: (v: unknown) => T): T | null { return value === null ? null : parse(value); }
function mappings(value: unknown): Mapping[] {
  const items = array(value, (v) => { const r = object(v); return { source_column_ordinal: integer(r.source_column_ordinal), canonical_field: field(r.canonical_field) }; });
  unique(items.map((m) => m.canonical_field)); unique(items.map((m) => m.source_column_ordinal)); return items;
}
function provenance(r: Record<string, unknown>): Provenance {
  const start = date(r.period_start), end = date(r.period_end);
  if (start > end) throw invalidResponse();
  return { report_id: uuid(r.report_id), source_id: uuid(r.source_id), configuration_id: uuid(r.configuration_id), revision: integer(r.revision, 1), source_checksum_sha256: digest(r.source_checksum_sha256), normalization_policy_version: text(r.normalization_policy_version), period_start: start, period_end: end, period_revision: integer(r.period_revision, 1) };
}
export function parseConfirmedImport(value: unknown): ConfirmedImport {
  const r = object(value);
  const result = { ...provenance(r), id: uuid(r.id), validation_id: uuid(r.validation_id), confirmed_by: uuid(r.confirmed_by), dataset_id: uuid(r.dataset_id), canonical_data_identity: digest(r.canonical_data_identity), row_count: integer(r.row_count, 1), accepted_row_count: integer(r.accepted_row_count), rejected_row_count: integer(r.rejected_row_count), row_count_explanation: text(r.row_count_explanation), metric_result_set_id: nullable(r.metric_result_set_id, uuid), currencies: unique(array(r.currencies, (v) => { const code = text(v); if (!/^[A-Z]{3}$/.test(code)) throw invalidResponse(); return code; })), mappings: mappings(r.mappings) };
  if (result.accepted_row_count !== result.row_count || result.rejected_row_count !== 0) throw invalidResponse();
  return result;
}
export function parseConfiguration(value: unknown): ImportConfiguration | null {
  if (value === null) return null;
  const r = object(value);
  let format: DateFormat = null;
  if (r.date_format !== null) { const found = dateFormats.find((f) => f === r.date_format); if (!found) throw invalidResponse(); format = found; }
  if (r.normalization_policy_version !== "normalize-v1" || r.confirmed !== false) throw invalidResponse();
  const result: ImportConfiguration = { id: uuid(r.id), report_id: uuid(r.report_id), source_id: uuid(r.source_id), revision: integer(r.revision, 1), normalization_policy_version: "normalize-v1", date_format: format, mappings: mappings(r.mappings), confirmed: false, confirmed_import: nullable(r.confirmed_import, parseConfirmedImport) };
  const c = result.confirmed_import;
  if (c && (c.configuration_id !== result.id || c.revision !== result.revision || c.report_id !== result.report_id || c.source_id !== result.source_id || c.normalization_policy_version !== result.normalization_policy_version)) throw invalidResponse();
  return result;
}
export function parseNormalizedPreview(value: unknown): NormalizedPreview {
  const r = object(value);
  const rows = array(r.rows, (v) => {
    const row = object(v), rawValues = object(row.values);
    const values: Partial<Record<CanonicalField, string>> = {};
    for (const [key, val] of Object.entries(rawValues)) values[field(key)] = text(val);
    const shortened = unique(array(row.truncated_fields, field));
    if (shortened.some((f) => values[f] === undefined)) throw invalidResponse();
    return { source_record_index: integer(row.source_record_index, 1), values, truncated_fields: shortened };
  });
  const result = { rows, total_records: integer(r.total_records), returned_records: integer(r.returned_records), truncated: bool(r.truncated) };
  if (result.returned_records !== rows.length || rows.length > result.total_records || rows.some((row, i) => row.source_record_index > result.total_records || (i > 0 && row.source_record_index <= rows[i - 1].source_record_index)) || (!result.truncated && (rows.length !== result.total_records || rows.some((row) => row.truncated_fields.length > 0)))) throw invalidResponse();
  return result;
}
export function parseValidation(value: unknown): ImportValidation {
  const r = object(value);
  if (r.confirmed !== false) throw invalidResponse();
  const issues = array(r.issues, (v): ValidationIssue => {
    const i = object(v); if (i.severity !== "error" && i.severity !== "warning") throw invalidResponse();
    const code = text(i.code); if (!/^[a-z][a-z0-9_]*$/.test(code)) throw invalidResponse();
    return { id: uuid(i.id), code, severity: i.severity, message: text(i.message), canonical_field: nullable(i.canonical_field, field), source_column_ordinal: nullable(i.source_column_ordinal, integer), source_record_index: nullable(i.source_record_index, (v) => integer(v, 1)), related_record_index: nullable(i.related_record_index, (v) => integer(v, 1)) };
  });
  unique(issues.map((i) => i.id));
  const result: ImportValidation = { ...provenance(r), id: uuid(r.id), total_records: integer(r.total_records), accepted_row_count: integer(r.accepted_row_count), rejected_row_count: integer(r.rejected_row_count), row_count_explanation: text(r.row_count_explanation), error_count: integer(r.error_count), warning_count: integer(r.warning_count), confirmation_blocked: bool(r.confirmation_blocked), confirmed: false, preview_identity: nullable(r.preview_identity, digest), normalized_preview: nullable(r.normalized_preview, parseNormalizedPreview), issues };
  if (result.error_count !== issues.filter((i) => i.severity === "error").length || result.warning_count !== issues.filter((i) => i.severity === "warning").length || result.accepted_row_count !== 0 || result.rejected_row_count !== (result.error_count ? result.total_records : 0) || result.confirmation_blocked !== (result.error_count > 0) || (result.confirmation_blocked ? result.preview_identity !== null || result.normalized_preview !== null : !result.preview_identity || !result.normalized_preview) || (result.normalized_preview && result.normalized_preview.total_records !== result.total_records)) throw invalidResponse();
  return result;
}
const path = (report: string, source: string) => `/reports/${encodeURIComponent(report)}/sources/${encodeURIComponent(source)}/import-configuration`;
const data = (body: unknown) => object(body).data;
function identity<T extends { report_id: string; source_id: string }>(value: T, report: string, source: string): T { if (value.report_id !== report || value.source_id !== source) throw invalidResponse(); return value; }
export async function getImportConfiguration(report: string, source: string): Promise<ImportConfiguration | null> { const result = parseConfiguration(data(await request(path(report, source)))); return result && identity(result, report, source); }
export async function saveImportConfiguration(report: string, source: string, command: ImportSettings & { expected_revision: number }): Promise<ImportConfiguration> {
  const result = parseConfiguration(data(await request(path(report, source), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command) })));
  if (!result || result.revision !== command.expected_revision + 1) throw invalidResponse(); return identity(result, report, source);
}
export async function validateImport(report: string, source: string, revision: number): Promise<ImportValidation> { const result = parseValidation(data(await request(`${path(report, source)}/validate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expected_revision: revision }) }))); if (result.revision !== revision) throw invalidResponse(); return identity(result, report, source); }
export async function confirmImport(report: string, source: string, command: ConfirmCommand, key: string): Promise<ConfirmedImport> { const result = parseConfirmedImport(data(await request(`${path(report, source)}/confirm`, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify(command) }))); if (result.validation_id !== command.validation_id || result.revision !== command.expected_revision) throw invalidResponse(); return identity(result, report, source); }
