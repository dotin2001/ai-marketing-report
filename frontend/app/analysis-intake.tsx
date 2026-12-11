"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { getAuthSession, loginHref } from "@/lib/auth-api";
import { ReportApiError } from "@/lib/api-client";
import { preflightIntake, type IntakeOptions, type IntakePreview } from "@/lib/analysis-intake-api";
import { IntakeSession, type PersistedReview } from "@/lib/analysis-intake-state";
import { getReport } from "@/lib/reports-api";
import { csvSelectionError, sourceLimits } from "@/lib/source-limits";
import { ImportReview } from "./reports/[reportId]/import/import-review";
import { IntakePreviewPanel, intakeControl } from "./intake-preview";

export function AnalysisIntake() {
  const [auth, setAuth] = useState<"checking" | "ready" | "required">("checking");
  const [file, setFile] = useState<File | null>(null), [text, setText] = useState("");
  const [options, setOptions] = useState<IntakeOptions>({});
  const [display, setDisplay] = useState<IntakePreview | null>(null), [evidence, setEvidence] = useState<IntakePreview | null>(null);
  const [persisted, setPersisted] = useState<PersistedReview | null>(null);
  const [busy, setBusy] = useState<string | null>(null), [notice, setNotice] = useState("");
  const [error, setError] = useState<ReportApiError | null>(null);
  const [fields, setFields] = useState<{ file?: string; request?: string }>({});
  const [locked, setLocked] = useState(false), [restart, setRestart] = useState(false);
  const [progress, setProgress] = useState<{ reportId?: string; blocked: boolean }>({ blocked: false });
  const session = useRef<IntakeSession | null>(null), generation = useRef(0), inFlight = useRef(false), mounted = useRef(false);
  const errorRef = useRef<HTMLDivElement>(null), fileInput = useRef<HTMLInputElement>(null);
  const focusReset = useRef(false);
  useEffect(() => { mounted.current = true; getAuthSession().then(() => { if (mounted.current) setAuth("ready"); }).catch(() => { if (mounted.current) setAuth("required"); }); return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (error || Object.keys(fields).length) errorRef.current?.focus(); }, [error, fields]);
  useEffect(() => { if (!locked && focusReset.current) { fileInput.current?.focus(); focusReset.current = false; } }, [locked]);
  function fail(cause: unknown) {
    const issue = cause instanceof ReportApiError ? cause : new ReportApiError(0, "request_failed", "The request could not be completed. Your inputs are retained; retry explicitly.", true);
    setError(issue);
    const invalidFile = issue.details.some(d => d.path[0] === "file"), invalidRequest = issue.details.some(d => d.path[0] === "request");
    if (invalidFile || invalidRequest) setFields({ file: invalidFile ? "Check the CSV file." : undefined, request: invalidRequest ? "Check the analysis request." : undefined });
    if ([401, 403].includes(issue.status)) setAuth("required");
  }
  function edit() { if (session.current) return false; generation.current++; setEvidence(null); setError(null); setFields({}); setNotice(""); return true; }
  async function preview(event: FormEvent) {
    event.preventDefault(); if (inFlight.current || session.current || auth !== "ready") return;
    const problems = { file: csvSelectionError(file, sourceLimits().csv) ?? undefined, request: !text.trim() ? "Enter an analysis request." : [...text].length > 2000 ? "Use at most 2,000 characters." : undefined };
    if (problems.file || problems.request) { setFields(problems); return; }
    inFlight.current = true; setBusy("Previewing the full CSV…"); setError(null); setEvidence(null);
    const token = generation.current;
    try {
      const result = await preflightIntake(file!, text, options);
      if (!mounted.current || token !== generation.current) return;
      setDisplay(result); setEvidence(result);
      setOptions({ ...options, mappings: result.mappings.map(m => ({ ...m })), date_format: result.date_format });
      setNotice(result.status === "ready_for_review" ? "Preview ready. Inspect the data, then continue to persisted review." : "Clarification required. Correct the inputs or settings and preview again.");
    } catch (cause) { if (mounted.current && token === generation.current) fail(cause); }
    finally { inFlight.current = false; if (mounted.current) setBusy(null); }
  }
  async function proceed() {
    if (inFlight.current || auth !== "ready" || persisted) return;
    if (!session.current) { if (!file || !evidence || evidence.status !== "ready_for_review") return; session.current = new IntakeSession(file, evidence); setLocked(true); }
    const intent = session.current, token = generation.current;
    inFlight.current = true; setError(null);
    try {
      const saved = await intent.advance(step => { if (mounted.current && token === generation.current) { setBusy(step); setProgress({ reportId: intent.report?.id, blocked: intent.blocked }); } });
      if (mounted.current && token === generation.current) { setPersisted(saved); setNotice("Saved data is ready for your explicit review and confirmation. No analysis has started."); }
    } catch (cause) { if (mounted.current && token === generation.current) { setProgress({ reportId: intent.report?.id, blocked: intent.blocked }); fail(cause); } }
    finally { inFlight.current = false; if (mounted.current) setBusy(null); }
  }
  async function refreshReport() {
    const intent = session.current;
    if (!intent?.report) throw new ReportApiError(404, "resource_not_found", "Report unavailable.", false);
    const current = await getReport(intent.report.id);
    if (mounted.current && session.current === intent) setPersisted(p => p && { ...p, report: current });
    return current;
  }
  function startAgain() {
    if (inFlight.current) return;
    generation.current++; session.current = null; focusReset.current = true; setProgress({ blocked: false }); setLocked(false); setPersisted(null); setDisplay(null); setEvidence(null); setOptions({}); setFile(null); setText(""); setError(null); setFields({}); setRestart(false); setNotice("New intake. Previous partial reports remain in your reports list."); if (fileInput.current) fileInput.current.value = "";
  }
  async function checkSession() { if (inFlight.current) return; try { await getAuthSession(true); if (mounted.current) { setAuth("ready"); setNotice("Session checked. Resume or retry explicitly when ready."); } } catch (cause) { if (mounted.current) fail(cause); } }
  const ready = evidence?.status === "ready_for_review";
  const partialId = progress.reportId;
  return <section aria-labelledby="intake-heading" className="mx-auto w-full max-w-6xl px-5 pt-8 sm:px-8 sm:pt-12">
    <header className="max-w-3xl"><p className="text-sm font-semibold text-[var(--accent)]">Start an analysis</p><h1 id="intake-heading" className="mt-2 text-3xl font-semibold tracking-tight sm:text-5xl">Your data. Your question.</h1><p className="mt-4 text-neutral-600">Upload a CSV and describe what you want to understand. We’ll preview the data and derive the report details. You confirm the data before metrics or AI analysis.</p></header>
    {auth !== "ready" && <div className="mt-5 rounded-xl border border-neutral-200 bg-white p-5">{auth === "checking" ? <p role="status">Checking session…</p> : <><p>Sign in to start or resume intake. Inputs in this tab are retained.</p><div className="mt-3 flex flex-wrap gap-3"><Link className={intakeControl} href={loginHref("/")} target="_blank" rel="noopener noreferrer">Sign in in another tab</Link><button type="button" className={intakeControl} disabled={!!busy} onClick={() => void checkSession()}>Check session</button></div><p className="mt-2 text-sm">After signing in, check the session here and retry explicitly. Reloading loses the selected file; open an existing partial report from Your reports.</p></>}</div>}
    {(error || fields.file || fields.request) && <div ref={errorRef} role="alert" tabIndex={-1} id="intake-error" className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 outline-none focus-visible:ring-2 focus-visible:ring-red-800"><p>{error?.message ?? "Check the highlighted inputs."}</p>{fields.file && <p id="intake-file-error">{fields.file}</p>}{fields.request && <p id="intake-request-error">{fields.request}</p>}{error?.details.map((d, i) => <p key={i}>{d.path.join(" / ")}: {d.message}</p>)}</div>}
    <form onSubmit={e => void preview(e)} noValidate className="mt-6 space-y-5 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm sm:p-8">
      <div className="flex min-w-0 flex-col gap-2"><label className="font-semibold" htmlFor="intake-file">CSV file</label><input ref={fileInput} id="intake-file" type="file" accept=".csv,text/csv,application/csv" disabled={locked} aria-invalid={!!fields.file} aria-describedby={fields.file ? "intake-file-error" : "intake-file-hint"} className={`${intakeControl} w-full min-w-0 font-normal`} onChange={e => { if (!edit()) return; const files = e.target.files; setFile(files?.length === 1 ? files[0] : null); setDisplay(null); setOptions({}); if (files && files.length > 1) setFields({ file: "Choose exactly one CSV file." }); }} /></div>
      <p id="intake-file-hint" className="text-sm text-neutral-600">One CSV, UTF-8. Original bytes are preserved when you continue. {file && <span className="break-words">Selected: {file.name}</span>}</p>
      <div className="flex flex-col gap-2"><label className="font-semibold" htmlFor="intake-request">Analysis request</label><textarea id="intake-request" rows={3} disabled={locked} aria-invalid={!!fields.request} aria-describedby={fields.request ? "intake-request-error" : "intake-request-hint"} className={`${intakeControl} w-full resize-y font-normal`} placeholder="e.g. Which campaigns drove efficient lead growth?" value={text} onChange={e => { if (edit()) setText(e.target.value); }} /></div>
      <p id="intake-request-hint" className="text-sm text-neutral-600">{[...text].length} / 2,000 characters. Your complete request becomes the report’s initial objective.</p>
      {!locked && <button className={`${intakeControl} bg-[var(--accent)] font-semibold text-white`} type="submit" disabled={!!busy || auth !== "ready"}>{busy ? "Previewing…" : display ? "Preview corrections" : "Analyze"}</button>}
    </form>
    <p role="status" aria-live="polite" className="mt-4 text-sm">{busy ?? notice}</p>
    {display && !persisted && <IntakePreviewPanel preview={display} options={options} locked={locked} current={!!evidence} onChange={next => { if (edit()) setOptions(next); }} />}
    {!persisted && (ready || locked) && <div className="mt-5 flex flex-wrap gap-3"><button type="button" className={`${intakeControl} bg-[var(--accent)] font-semibold text-white`} disabled={!!busy || auth !== "ready" || progress.blocked || !ready && !locked} onClick={() => void proceed()}>{locked ? "Retry prepared intake" : "Continue to data review"}</button><p className="self-center text-sm">{locked ? "Retry preserves completed steps and unchanged request keys." : "Creates a report and saves data for explicit confirmation. No AI job starts."}</p></div>}
    {locked && <aside className="mt-5 space-y-3 text-sm"><p>Inputs are locked to this intake. Reload does not resume writes. A partial report remains accessible if you start again.</p>{partialId && <Link className="inline-flex min-h-11 items-center underline" href={`/reports/${partialId}/import`}>Open the existing report</Link>}<div><button type="button" className={intakeControl} disabled={!!busy} onClick={() => setRestart(true)}>Start a new intake</button></div>{restart && <div className="rounded-xl border border-amber-300 bg-amber-50 p-4" role="group" aria-label="Confirm new intake"><p>Start again with new input? This clears local input and keeps any existing report. It does not delete previous work.</p><div className="mt-3 flex flex-wrap gap-3"><button className={intakeControl} type="button" disabled={!!busy} onClick={startAgain}>Confirm new intake</button><button className={intakeControl} type="button" onClick={() => setRestart(false)}>Keep this intake</button></div></div>}</aside>}
    {persisted && display && <ImportReview key={`${persisted.report.id}/${persisted.source.id}`} report={persisted.report} source={persisted.source} preview={display.raw_preview} refreshReport={refreshReport} initialReview={{ configuration: persisted.configuration, validation: persisted.validation }} analysisLinkLabel="Continue to analysis" />}
    <div className="mt-6 flex flex-wrap gap-5 text-sm"><a href="#existing-reports" className="inline-flex min-h-11 items-center font-semibold underline">Browse existing reports</a><Link href="/reports/new" className="inline-flex min-h-11 items-center font-semibold underline">Create a report manually</Link></div>
  </section>;
}
