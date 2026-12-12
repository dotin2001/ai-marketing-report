"use client";

import { SignInLink } from "@/components/sign-in-link";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ReportApiError } from "@/lib/api-client";
import { canonicalFields, confirmImport, dateFormats, getImportConfiguration, saveImportConfiguration, validateImport, type ConfirmCommand, type ConfirmedImport, type DateFormat, type ImportConfiguration, type ImportSettings, type ImportValidation } from "@/lib/imports-api";
import type { ReportDetail } from "@/lib/reports-api";
import type { SourceDetail, SourcePreview } from "@/lib/sources-api";

const control = "min-h-11 rounded-lg border border-neutral-300 px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50";
const action = `${control} bg-white font-semibold`;
const empty: ImportSettings = { normalization_policy_version: "normalize-v1", date_format: null, mappings: [] };
function fingerprint(settings: ImportSettings): string { return JSON.stringify({ normalization_policy_version: settings.normalization_policy_version, date_format: settings.date_format, mappings: [...settings.mappings].sort((a, b) => a.source_column_ordinal - b.source_column_ordinal) }); }
function suggestions(preview: SourcePreview): ImportSettings {
  const columns = preview.columns ?? [];
  return { ...empty, mappings: columns.flatMap((column) => {
    const field = canonicalFields.find((field) => field === column.original_header);
    return field && columns.filter((c) => c.original_header === field).length === 1 ? [{ source_column_ordinal: column.ordinal, canonical_field: field }] : [];
  }) };
}
function matches(validation: ImportValidation, saved: ImportConfiguration | null, source: SourceDetail, report: ReportDetail): boolean {
  return source.report_id === report.id && report.current_source_id === source.id && !!saved && saved.report_id === report.id && saved.source_id === source.id && validation.report_id === report.id && validation.configuration_id === saved.id && validation.revision === saved.revision && validation.source_id === source.id && validation.source_checksum_sha256 === source.checksum_sha256 && validation.normalization_policy_version === saved.normalization_policy_version && validation.period_start === report.period.start_date && validation.period_end === report.period.end_date;
}
function Summary({ confirmed, analysisLinkLabel, continuationTurnId }: { confirmed: ConfirmedImport; analysisLinkLabel: string; continuationTurnId?: string }) {
  return <div className="mt-5 rounded-xl border border-emerald-300 bg-emerald-50 p-4" role="status"><h3 className="font-semibold">Reviewed data confirmed</h3><dl className="mt-2 space-y-1 break-all text-sm"><div><dt className="inline font-semibold">Dataset: </dt><dd className="inline">{confirmed.dataset_id}</dd></div><div><dt className="inline font-semibold">Metric set: </dt><dd className="inline">{confirmed.metric_result_set_id ?? "Unavailable"}</dd></div><div><dt className="inline font-semibold">Canonical identity: </dt><dd className="inline">{confirmed.canonical_data_identity}</dd></div></dl><p className="mt-2 text-sm">Revision {confirmed.revision} · {confirmed.accepted_row_count} accepted · {confirmed.rejected_row_count} rejected. {confirmed.row_count_explanation}</p><p className="mt-1 text-sm">Period {confirmed.period_start} to {confirmed.period_end} · {confirmed.normalization_policy_version}. Analysis is requested separately.</p><Link href={`/reports/${encodeURIComponent(confirmed.report_id)}/analysis${continuationTurnId ? `?continueTurn=${encodeURIComponent(continuationTurnId)}` : ""}`} className={`${action} mt-3 inline-flex items-center`}>{analysisLinkLabel}</Link></div>;
}

export function ImportReview({ report, source, preview, refreshReport, initialReview, analysisLinkLabel = "Analysis", continuationTurnId }: { report: ReportDetail; source: SourceDetail; preview: SourcePreview; refreshReport: () => Promise<ReportDetail>; initialReview?: { configuration: ImportConfiguration; validation: ImportValidation }; analysisLinkLabel?: string; continuationTurnId?: string }) {
  const initial = useRef(initialReview);
  const [saved, setSaved] = useState<ImportConfiguration | null>(null);
  const [form, setForm] = useState<ImportSettings>(() => suggestions(preview));
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [validation, setValidation] = useState<ImportValidation | null>(null);
  const [acknowledged, setAcknowledged] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState<ConfirmedImport | null>(null);
  const [error, setError] = useState<ReportApiError | null>(null);
  const [status, setStatus] = useState("");
  const [inaccessible, setInaccessible] = useState(false);
  const [recovery, setRecovery] = useState<{ current: ImportConfiguration | null } | null>(null);
  const [needsRead, setNeedsRead] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [retryConfirmation, setRetryConfirmation] = useState(false);
  const pendingConfirmation = useRef<{ command: ConfirmCommand; key: string; previewIdentity: string; configurationId: string; periodRevision: number; policy: string } | null>(null);
  const pendingSave = useRef<{ settings: ImportSettings; revision: number; generation: number } | null>(null);
  const mounted = useRef(false), inFlight = useRef(false), sequence = useRef(0), generation = useRef(0);
  const errorRef = useRef<HTMLDivElement>(null);
  const identity = `${report.id}/${source.id}/${source.checksum_sha256}/${report.period.start_date}/${report.period.end_date}`;
  const activeIdentity = useRef(identity);
  // Effect cleanup and the render-time identity check both retire late operations.
  useLayoutEffect(() => { activeIdentity.current = identity; }, [identity]);
  const dirty = !saved || fingerprint(form) !== fingerprint(saved);
  const warnings = validation?.issues.filter((i) => i.severity === "warning") ?? [];
  const cleanReview = !!validation && !dirty && matches(validation, saved, source, report);
  const eligible = cleanReview && validation.error_count === 0 && !validation.confirmation_blocked && !!validation.normalized_preview && !!validation.preview_identity && warnings.length === acknowledged.length && warnings.every((w) => acknowledged.includes(w.id)) && !busy && !needsRead && !recovery && !inaccessible && !retryConfirmation;

  function invalidate() { sequence.current++; setValidation(null); setAcknowledged([]); pendingConfirmation.current = null; setRetryConfirmation(false); }
  function failure(cause: unknown) {
    const issue = cause instanceof ReportApiError ? cause : new ReportApiError(0, "request_failed", "The request could not be completed. Try again.", true);
    setError(issue);
    if (issue.status === 401 || issue.status === 404) { setInaccessible(true); setSaved(null); setConfirmed(null); invalidate(); }
    if (["stale_input", "revision_conflict", "warning_acknowledgement_required", "validation_failed", "validation_response_too_large"].includes(issue.code)) invalidate();
  }
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  useEffect(() => {
    mounted.current = true;
    const token = ++sequence.current, capturedGeneration = generation.current;
    Promise.resolve().then(() => {
      if (!mounted.current || token !== sequence.current) return null;
      setLoading(true); setValidation(null); setAcknowledged([]); setConfirmed(null); setError(null);
      pendingConfirmation.current = null; setRetryConfirmation(false); setRefreshFailed(false);
      return getImportConfiguration(report.id, source.id);
    }).then((current) => {
      if (!mounted.current || token !== sequence.current) return;
      setSaved(current); setConfirmed(current?.confirmed_import ?? null);
      if (generation.current === capturedGeneration && capturedGeneration === 0) { const next = current ?? suggestions(preview); setForm(next); }
      const seed = initial.current;
      if (seed && generation.current === capturedGeneration && capturedGeneration === 0 && current && !current.confirmed_import && current.id === seed.configuration.id && fingerprint(current) === fingerprint(seed.configuration) && matches(seed.validation, current, source, report)) setValidation(seed.validation);
      initial.current = undefined;
      setLoading(false);
    }).catch((cause) => { if (mounted.current && token === sequence.current) { failure(cause); setLoading(false); setNeedsRead(true); } });
    return () => { mounted.current = false; };
    // Only authoritative input identity restarts the read; unrelated refreshes preserve edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity]);

  function edit(next: ImportSettings) { generation.current++; setForm(next); invalidate(); setError(null); setStatus(""); }
  function begin(label: string) {
    if (inFlight.current || inaccessible) return null;
    inFlight.current = true; setBusy(label); setError(null); setStatus("");
    const token = ++sequence.current, input = identity, editGeneration = generation.current;
    return { token, editGeneration, valid: () => mounted.current && activeIdentity.current === input && sequence.current === token && generation.current === editGeneration, sameInput: () => mounted.current && activeIdentity.current === input };
  }
  function finish() { inFlight.current = false; if (mounted.current) setBusy(null); }

  async function reconcile() {
    const operation = begin("Reading saved mapping…"); if (!operation) return;
    try {
      const current = await getImportConfiguration(report.id, source.id);
      if (!operation.valid()) return;
      const attempted = pendingSave.current;
      setSaved(current); setNeedsRead(false); setConfirmed(current?.confirmed_import ?? null);
      if (attempted && current?.revision === attempted.revision + 1 && fingerprint(current) === fingerprint(attempted.settings)) {
        setRecovery(null); pendingSave.current = null; setStatus("Mapping save recovered. Validate the saved revision before confirmation.");
      } else { setRecovery({ current }); setStatus("Saved state read. Choose which mapping to keep before another save."); }
      invalidate();
    } catch (cause) { if (operation.valid()) { failure(cause); setNeedsRead(true); } }
    finally { finish(); }
  }
  async function save() {
    if (!dirty || loading || needsRead || recovery || pendingConfirmation.current) return;
    const operation = begin("Saving mapping…"); if (!operation) return;
    const command = { normalization_policy_version: form.normalization_policy_version, date_format: form.date_format, mappings: [...form.mappings], expected_revision: saved?.revision ?? 0 };
    pendingSave.current = { settings: command, revision: command.expected_revision, generation: operation.editGeneration };
    try {
      const current = await saveImportConfiguration(report.id, source.id, command);
      if (!operation.valid()) { if (operation.sameInput()) setNeedsRead(true); return; }
      setSaved(current); setConfirmed(current.confirmed_import); pendingSave.current = null; invalidate(); setStatus(`Mapping saved at revision ${current.revision}. Validate data next.`);
    } catch (cause) {
      if (!operation.sameInput()) return;
      const uncertain = !(cause instanceof ReportApiError) || [0, 409, 502].includes(cause.status) || cause.status >= 500;
      if (operation.valid()) { failure(cause); if (uncertain) setNeedsRead(true); }
      else if (uncertain) setNeedsRead(true);
    } finally { finish(); }
    // Reconcile an uncertain PUT through an explicit read; never issue another blind write.
  }
  async function validate() {
    if (dirty || !saved || needsRead || recovery || pendingConfirmation.current) return;
    const operation = begin("Validating the full dataset…"); if (!operation) return;
    setValidation(null); setAcknowledged([]); pendingConfirmation.current = null;
    try {
      const result = await validateImport(report.id, source.id, saved.revision);
      if (!operation.valid()) return;
      if (!matches(result, saved, source, report)) throw new ReportApiError(409, "stale_input", "The reviewed input changed. Reload saved mappings.", false);
      setValidation(result); setStatus(result.confirmation_blocked ? "Validation found blocking errors. Correct the mapping or replace the source." : "Validation complete. Review normalized data and acknowledge every warning.");
    } catch (cause) { if (operation.valid()) failure(cause); }
    finally { finish(); }
  }
  async function refresh() {
    const operation = begin("Refreshing confirmation…"); if (!operation) return;
    try {
      const [currentReport, current] = await Promise.all([refreshReport(), getImportConfiguration(report.id, source.id)]);
      if (!operation.valid()) return;
      if (currentReport.current_source_id !== source.id) { invalidate(); setConfirmed(null); return; }
      setSaved(current); setConfirmed(current?.confirmed_import ?? null); setRefreshFailed(false); setNeedsRead(false);
    } catch (cause) { if (operation.valid()) { failure(cause); setRefreshFailed(true); } }
    finally { finish(); }
  }
  async function confirm() {
    if (!eligible && !retryConfirmation) return;
    const operation = begin("Confirming reviewed data…"); if (!operation) return;
    if (!pendingConfirmation.current && validation) pendingConfirmation.current = { command: { validation_id: validation.id, expected_revision: validation.revision, acknowledged_warning_ids: [...acknowledged].sort() }, key: crypto.randomUUID(), previewIdentity: validation.preview_identity!, configurationId: validation.configuration_id, periodRevision: validation.period_revision, policy: validation.normalization_policy_version };
    const pending = pendingConfirmation.current;
    if (!pending) { finish(); return; }
    let success = false;
    try {
      const result = await confirmImport(report.id, source.id, pending.command, pending.key);
      if (!operation.valid()) return;
      if (result.configuration_id !== pending.configurationId || result.period_revision !== pending.periodRevision || result.normalization_policy_version !== pending.policy || result.canonical_data_identity !== pending.previewIdentity || result.source_checksum_sha256 !== source.checksum_sha256 || result.period_start !== report.period.start_date || result.period_end !== report.period.end_date) throw new ReportApiError(502, "invalid_response", "The confirmation response was invalid. Retry the same command.", true);
      pendingConfirmation.current = null; setRetryConfirmation(false); setConfirmed(result); setValidation(null); setAcknowledged([]); success = true;
    } catch (cause) {
      if (!operation.valid()) return;
      if (cause instanceof ReportApiError && cause.code === "idempotency_conflict") { pendingConfirmation.current = null; setNeedsRead(true); setRetryConfirmation(false); invalidate(); }
      else if (!(cause instanceof ReportApiError) || cause.status === 0 || cause.status >= 500) setRetryConfirmation(true);
      else { pendingConfirmation.current = null; setRetryConfirmation(false); }
      failure(cause);
    } finally { finish(); }
    if (success) await refresh();
  }

  if (inaccessible) return <section className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-5" role="alert">{error?.status === 401 ? "Authentication required to review data." : "The requested source was not found."}{error?.status === 401 && <SignInLink returnTo={`/reports/${report.id}/import`} />}</section>;
  const explanation = dirty ? "Save your mapping before validation and confirmation." : !validation ? "Validate the saved revision to review normalized data." : validation.confirmation_blocked ? "Blocking errors must be resolved before confirmation." : warnings.length !== acknowledged.length ? "Acknowledge every current warning before confirmation." : needsRead || recovery ? "Recover saved mapping state before continuing." : retryConfirmation ? "Retry the unchanged confirmation command to recover its outcome." : "Review the normalized sample, then explicitly confirm this revision.";
  const mappingError = error?.details.some((d) => d.path.includes("mappings"));
  return <section className="mt-8 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm sm:p-8" aria-labelledby="review-heading">
    <h2 id="review-heading" className="text-xl font-semibold">Review CSV mapping and normalized data</h2>
    <p className="mt-2 text-sm text-neutral-600">Map date, campaign_name and currency, plus at least one measure. Suggestions are not saved automatically. Column ordinals start at zero; record indexes start at one.</p>
    {loading ? <p role="status" className="mt-4">Loading saved mapping…</p> : <p className="mt-4 text-sm">{saved ? `Saved revision ${saved.revision} · ${saved.normalization_policy_version}` : "No saved configuration. Review the suggested mapping."}{dirty ? " · Unsaved mapping" : " · Mapping unchanged"}</p>}
    {error && <div ref={errorRef} tabIndex={-1} role="alert" id="review-errors" className="mt-4 rounded-lg border border-red-300 bg-red-50 p-4 outline-none focus-visible:ring-2 focus-visible:ring-red-800"><p>{error.message}</p>{error.details.map((d, i) => <p key={i}>Field {d.path.join(" / ")}: {d.message}</p>)}</div>}
    <div className="mt-5 grid gap-4 sm:grid-cols-2">
      {preview.columns?.map((column) => <div key={column.ordinal}><label htmlFor={`mapping-${source.id}-${column.ordinal}`} className="block break-words text-sm font-semibold">Column {column.ordinal}: {column.original_header || "(blank header)"}</label><select id={`mapping-${source.id}-${column.ordinal}`} disabled={loading || retryConfirmation} aria-invalid={mappingError || undefined} aria-describedby={mappingError ? "review-errors" : undefined} className={`${control} mt-1 w-full`} value={form.mappings.find((m) => m.source_column_ordinal === column.ordinal)?.canonical_field ?? ""} onChange={(event) => { const name = canonicalFields.find((f) => f === event.target.value); edit({ ...form, mappings: [...form.mappings.filter((m) => m.source_column_ordinal !== column.ordinal), ...(name ? [{ source_column_ordinal: column.ordinal, canonical_field: name }] : [])] }); }}><option value="">Not mapped</option>{canonicalFields.map((f) => <option key={f} value={f} disabled={form.mappings.some((m) => m.canonical_field === f && m.source_column_ordinal !== column.ordinal)}>{f}</option>)}</select></div>)}
    </div>
    <label htmlFor={`date-format-${source.id}`} className="mt-5 block text-sm font-semibold">Date format</label><select id={`date-format-${source.id}`} aria-invalid={error?.details.some((d) => d.path.includes("date_format")) || undefined} aria-describedby={error?.details.some((d) => d.path.includes("date_format")) ? "review-errors" : undefined} className={`${control} mt-1 w-full sm:w-auto`} value={form.date_format ?? ""} disabled={loading || retryConfirmation} onChange={(e) => edit({ ...form, date_format: (dateFormats.find((f) => f === e.target.value) ?? null) as DateFormat })}><option value="">ISO only/default</option><option value="%Y-%m-%d">ISO (YYYY-MM-DD)</option><option value="%m/%d/%Y">Month/day/year (MM/DD/YYYY)</option><option value="%d/%m/%Y">Day/month/year (DD/MM/YYYY)</option></select>
    <div className="mt-5 flex flex-wrap gap-3"><button className={action} disabled={!!busy || loading || !dirty || needsRead || !!recovery || retryConfirmation} onClick={() => void save()}>Save mapping</button><button className={action} disabled={!!busy || loading || dirty || needsRead || !!recovery || retryConfirmation || error?.code === "validation_response_too_large"} onClick={() => void validate()}>Validate data</button>{needsRead && <button className={action} disabled={!!busy} onClick={() => void reconcile()}>Read saved mapping</button>}</div>
    {recovery && <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4"><p>Your edits are preserved. Choose how to recover the saved mapping.</p><div className="mt-3 flex flex-wrap gap-3"><button className={action} onClick={() => { const next = recovery.current ?? suggestions(preview); generation.current++; setForm(next); setSaved(recovery.current); setRecovery(null); pendingSave.current = null; invalidate(); }}>Reload saved mapping</button><button className={action} onClick={() => { setSaved(recovery.current); setRecovery(null); pendingSave.current = null; invalidate(); setStatus("Local mapping retained against the current revision. Save explicitly to apply it."); }}>Apply my mapping to current revision</button></div></div>}
    <p role="status" aria-live="polite" className="mt-4 text-sm">{busy ?? status}</p>
    {validation && <div className="mt-6 border-t border-neutral-200 pt-5"><h3 className="text-lg font-semibold">Full dataset validation</h3><p className="mt-2 text-sm">Revision {validation.revision} · {validation.total_records} total · {validation.accepted_row_count} accepted · {validation.rejected_row_count} rejected · {validation.error_count} errors · {validation.warning_count} warnings</p><p className="mt-1 text-sm">{validation.row_count_explanation} Validation covers every source record, including records outside the sample.</p>
      <ul className="mt-4 space-y-3">{validation.issues.map((issue) => <li key={issue.id} className="rounded-lg border border-neutral-200 p-3 text-sm"><p className="font-semibold">{issue.severity}: {issue.code}</p><p>{issue.message}</p><p>{issue.canonical_field !== null && `Field ${issue.canonical_field} · `}{issue.source_column_ordinal !== null && `Column ${issue.source_column_ordinal} · `}{issue.source_record_index !== null && `Record ${issue.source_record_index} · `}{issue.related_record_index !== null && `Related record ${issue.related_record_index}`}</p>{issue.code === "unmapped_column" && <p>Unmapped columns are excluded from canonical calculations.</p>}{issue.code === "duplicate_row" && <p>Both duplicate records remain included.</p>}{issue.code === "mixed_currency" && <p>Monetary results stay in separate currency partitions. No currency conversion occurs.</p>}{issue.severity === "warning" && <label className="mt-2 flex items-start gap-2"><input type="checkbox" className="mt-1 size-5 accent-emerald-800" disabled={!!busy || retryConfirmation} checked={acknowledged.includes(issue.id)} onChange={(e) => { pendingConfirmation.current = null; setAcknowledged(e.target.checked ? [...acknowledged, issue.id] : acknowledged.filter((id) => id !== issue.id)); }} />Acknowledge {issue.code} ({issue.id})</label>}</li>)}</ul>
      {validation.normalized_preview && <div className="mt-6"><h3 className="text-lg font-semibold">Normalized review sample — not confirmed</h3><p className="mt-2 break-all text-sm">{validation.normalization_policy_version} · Revision {validation.revision} · Period {validation.period_start} to {validation.period_end} (revision {validation.period_revision}) · Preview identity {validation.preview_identity}</p><p className="mt-2 text-sm">{validation.normalized_preview.returned_records} of {validation.normalized_preview.total_records} normalized records. {validation.normalized_preview.truncated ? "Sample truncated; omitted records or shortened fields are labeled." : "Sample is not truncated."}</p><div className="mt-3 max-w-full overflow-x-auto rounded-lg border border-neutral-200" tabIndex={0} role="region" aria-label="Normalized sample table"><table className="min-w-full text-left text-sm"><caption className="sr-only">Backend-normalized sample for saved revision {validation.revision}</caption><thead className="bg-neutral-50"><tr><th scope="col" className="p-3">Record</th>{canonicalFields.map((f) => <th scope="col" key={f} className="p-3">{f}</th>)}</tr></thead><tbody>{validation.normalized_preview.rows.map((row) => <tr key={row.source_record_index}><th scope="row" className="p-3">{row.source_record_index}</th>{canonicalFields.map((f) => <td key={f} className="max-w-64 break-words p-3">{row.values[f] ?? "Not mapped"}{row.truncated_fields.includes(f) && <span className="block font-semibold">Shortened display</span>}</td>)}</tr>)}</tbody></table></div></div>}
    </div>}
    <p id="confirm-explanation" className="mt-5 text-sm text-neutral-700">{explanation}</p><button className={`${control} mt-3 bg-[var(--accent)] font-semibold text-white hover:bg-emerald-800`} aria-describedby="confirm-explanation" disabled={!eligible} onClick={() => void confirm()}>Confirm reviewed data</button>
    {retryConfirmation && <button className={`${action} ml-3 mt-3`} disabled={!!busy} onClick={() => void confirm()}>Retry unchanged confirmation</button>}
    {confirmed && <><Summary confirmed={confirmed} analysisLinkLabel={analysisLinkLabel} continuationTurnId={continuationTurnId} />{dirty && <p className="mt-2 text-sm">This persisted confirmation describes the saved mapping; your proposed edits are unsaved.</p>}</>}
    {refreshFailed && <div role="alert" className="mt-3"><p>Confirmation was accepted, but persisted state could not be refreshed.</p><button className={`${action} mt-2`} disabled={!!busy} onClick={() => void refresh()}>Retry state refresh</button></div>}
  </section>;
}
