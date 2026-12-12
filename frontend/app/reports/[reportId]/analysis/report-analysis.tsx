"use client";

import { SignInLink } from "@/components/sign-in-link";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { analysisError, analysisFailureMessage, createAnalysis, getAnalysisJob, retryAnalysis, type AnalysisJob, type AnalysisState } from "@/lib/analysis-api";
import { applicable, inputIdentity, readAnalysisReport, recoverAnalysis, regresses, reportIdentity, type AnalysisOperation, type AnalysisSnapshot } from "@/lib/analysis-recovery";

const button = "inline-flex min-h-11 items-center justify-center rounded-xl border border-neutral-300 px-5 py-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50";
const states: Record<AnalysisState, string> = { queued: "Queued", running: "Running", failed: "Failed", succeeded: "Completed" };
const active = (job: AnalysisJob | null | undefined) => job?.state === "queued" || job?.state === "running";
export function AnalysisPage({ reportId, children }: { reportId: string; children?: ReactNode }) { return <AnalysisController key={reportId} reportId={reportId}>{children}</AnalysisController>; }
function AnalysisController({ reportId, children }: { reportId: string; children?: ReactNode }) {
  const [snapshot, setSnapshot] = useState<AnalysisSnapshot | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "error" | "auth" | "missing">("loading");
  const [recovering, setRecovering] = useState(true);
  const [readWarning, setReadWarning] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, setPending] = useState<AnalysisOperation | null>(null);
  const [sending, setSending] = useState(false);
  const [visible, setVisible] = useState(true);
  const [notice, setNotice] = useState("");
  const mounted = useRef(false), generation = useRef(0), mutation = useRef(false), denied = useRef(false);
  const latest = useRef<AnalysisSnapshot | null>(null), operationRef = useRef<AnalysisOperation | null>(null);
  const readQueue = useRef<Promise<void>>(Promise.resolve());
  const errorRef = useRef<HTMLDivElement>(null);
  const queue = useCallback((task: () => Promise<void>) => {
    const work = readQueue.current.then(task, task); readQueue.current = work.catch(() => {}); return work;
  }, []);
  const operation = useCallback((next: AnalysisOperation | null) => { operationRef.current = next; setPending(next); }, []);
  const accept = useCallback((next: AnalysisSnapshot) => {
    const before = latest.current;
    if (next.current && before?.current && regresses(next.current, before.current) && applicable(before.current, next.report)) next = { ...next, current: before.current };
    latest.current = next; setSnapshot(next); setPhase("ready");
  }, []);
  const readFailure = useCallback((cause: unknown) => {
    const error = analysisError(cause);
    if (error.status === 401 || error.status === 404) {
      denied.current = true; generation.current++; latest.current = null; setSnapshot(null); operation(null); setActionError(null); setReadWarning(null); setPhase(error.status === 401 ? "auth" : "missing");
    } else { setReadWarning(error.message); if (!latest.current) setPhase("error"); }
  }, [operation]);
  const recover = useCallback(() => {
    const token = ++generation.current;
    setRecovering(true); setReadWarning(null);
    return queue(async () => {
      const live = () => mounted.current && generation.current === token;
      if (!live()) return;
      try {
        const result = await recoverAnalysis(reportId, live, operationRef.current);
        if (!result || !live()) return;
        accept(result.snapshot);
        if (operationRef.current && result.acknowledged) { operation(null); setActionError(null); setNotice("Request recovered from persisted analysis status."); }
      } catch (cause) { if (live()) readFailure(cause); }
      finally { if (live()) setRecovering(false); }
    });
  }, [accept, operation, queue, readFailure, reportId]);
  useEffect(() => {
    mounted.current = true;
    void Promise.resolve().then(() => { if (mounted.current) void recover(); });
    return () => { mounted.current = false; };
  }, [recover]);
  useEffect(() => { if (actionError) errorRef.current?.focus(); }, [actionError]);
  useEffect(() => {
    const visibility = () => {
      if (denied.current) return;
      const shown = document.visibilityState !== "hidden"; setVisible(shown);
      if (!shown) generation.current++;
      else if (mounted.current && !mutation.current) void recover();
    };
    const focus = () => { if (!denied.current && document.visibilityState !== "hidden" && !mutation.current) void recover(); };
    document.addEventListener("visibilitychange", visibility); window.addEventListener("focus", focus);
    return () => { document.removeEventListener("visibilitychange", visibility); window.removeEventListener("focus", focus); };
  }, [recover]);
  const job = snapshot?.current;
  useEffect(() => {
    if (!active(job) || phase !== "ready" || recovering || readWarning || pending || !visible) return;
    let retired = false;
    const token = generation.current;
    let timer: ReturnType<typeof setTimeout>;
    const live = () => !retired && mounted.current && generation.current === token && document.visibilityState !== "hidden";
    const cycle = async () => {
      let continuePolling = true;
      await queue(async () => {
        if (!live()) return;
        const known = latest.current; if (!known?.current) return;
        try {
          const detail = await getAnalysisJob(reportId, known.current.id); if (!live()) return;
          const report = await readAnalysisReport(reportId); if (!live()) return;
          if (reportIdentity(report) !== reportIdentity(known.report) || !applicable(detail, report)) { continuePolling = false; void recover(); return; }
          if (regresses(detail, known.current)) return;
          accept({ ...known, report, current: detail });
          if (!active(detail)) { continuePolling = false; void recover(); }
        } catch (cause) { if (live()) { continuePolling = false; readFailure(cause); } }
      });
      if (live() && continuePolling) timer = setTimeout(() => void cycle(), 2000);
    };
    timer = setTimeout(() => void cycle(), 2000);
    return () => { retired = true; clearTimeout(timer); };
  }, [job, phase, recovering, readWarning, pending, visible, accept, queue, readFailure, recover, reportId]);

  async function send(command: AnalysisOperation) {
    if (mutation.current || recovering || phase !== "ready") return;
    mutation.current = true; const token = ++generation.current;
    setSending(true); setActionError(null); setNotice(""); operation(command);
    try {
      const returned = command.kind === "create" ? await createAnalysis(reportId, command.command, command.key) : await retryAnalysis(reportId, command.jobId, command.command, command.key);
      if (!mounted.current || generation.current !== token) return;
      operation(null);
      const known = latest.current;
      if (known) accept({ ...known, current: applicable(returned, known.report) ? returned : null, historical: applicable(returned, known.report) ? known.historical : returned });
      setNotice("Analysis request accepted. Recovering current status.");
      void recover();
    } catch (cause) {
      if (!mounted.current || generation.current !== token) return;
      const error = analysisError(cause);
      if (error.status === 401 || error.status === 404) readFailure(error);
      else {
        setActionError(error.message);
        const uncertain = error.status === 0 || error.status >= 500;
        if (!uncertain) operation(null);
        if (error.code === "idempotency_conflict") { setReadWarning("Request key conflict. Refresh status and review before sending another command."); }
        else void recover();
      }
    } finally { mutation.current = false; if (mounted.current) setSending(false); }
  }
  const knownStage = !!snapshot && ["analysis_ready", "analysis_pending", "reviewing", "versioned"].includes(snapshot.report.stage);
  const ready = knownStage && phase === "ready" && !recovering && !readWarning && !pending && !sending;
  const canAnalyze = ready && snapshot?.report.stage === "analysis_ready" && !!snapshot.report.current_dataset_id && !!snapshot.report.current_metric_result_set_id && !job;
  const canRetry = ready && snapshot?.report.stage !== "analysis_pending" && job?.state === "failed" && job.failure?.retryable === true && job.attempt_count < 3;
  function analyze() {
    const report = latest.current?.report;
    if (!canAnalyze || !report?.current_dataset_id || !report.current_metric_result_set_id) return;
    void send({ kind: "create", key: crypto.randomUUID(), input: inputIdentity(report), draftId: report.active_draft.id, command: { expected_revision: report.active_draft.revision, dataset_id: report.current_dataset_id, metric_result_set_id: report.current_metric_result_set_id } });
  }
  function retry() {
    const known = latest.current;
    if (!canRetry || !known?.current) return;
    void send({ kind: "retry", key: crypto.randomUUID(), input: inputIdentity(known.report), jobId: known.current.id, command: { expected_attempt_count: known.current.attempt_count } });
  }
  const changed = !!pending && !!snapshot && pending.input !== inputIdentity(snapshot.report);
  const explanation = pending ? "A request outcome is unresolved. Refresh status or resend the identical command before starting another operation." : recovering ? "Recovering authoritative status before another action." : readWarning ? "Refresh status before submitting work." : !knownStage ? "Review the source data or refresh inconsistent report references before analysis." : job?.state === "failed" ? job.attempt_count >= 3 ? "The three-attempt budget is exhausted for this input." : !job.failure?.retryable ? "This failure is not eligible for retry. Review the report input." : "Retry analysis starts one next attempt on this same job." : active(job) ? "Analysis is active. No additional submission is needed." : job?.state === "succeeded" ? "The completed result is attached to the current report." : snapshot?.report.stage === "analysis_pending" ? "Reconciling: a current job could not be established. Refresh status." : canAnalyze ? "No current analysis has started. Select Analyze explicitly." : "Confirm current source data and metrics in source review before analysis. If references changed, refresh status.";
  return <div className="mx-auto max-w-5xl px-5 pb-16 pt-8 sm:px-8">
    <nav aria-label="Analysis navigation" className="flex flex-wrap gap-3"><Link href="/" className={button}>Back to reports</Link><Link href={`/reports/${encodeURIComponent(reportId)}/edit`} className={button}>Review and edit report</Link><Link href={`/reports/${encodeURIComponent(reportId)}/import`} className={button}>Review source data</Link></nav>
    <header className="mt-7"><p className="text-xs font-bold uppercase tracking-widest text-emerald-800">Report analysis</p><h1 className="mt-2 break-words text-3xl font-semibold">{snapshot?.report.name ?? "Analysis"}</h1></header>
    {children}
    {phase === "auth" ? <p role="alert" className="mt-7 rounded-xl border border-amber-300 bg-amber-50 p-5">Authentication required to view analysis.<SignInLink returnTo={`/reports/${reportId}/analysis`} /></p> : phase === "missing" ? <p role="alert" className="mt-7 rounded-xl border border-neutral-300 bg-white p-5">The requested report or analysis was not found.</p> : <section className="mt-7 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm sm:p-8" aria-labelledby="analysis-heading">
      <h2 id="analysis-heading" className="text-xl font-semibold">Analysis controls and status</h2>
      <div role="status" aria-live="polite" className="mt-4"><p className="font-semibold">{sending ? "Submitting request; awaiting acknowledgement…" : recovering ? "Recovering persisted analysis status…" : job ? states[job.state] : phase === "error" ? "Status unavailable" : snapshot?.report.stage === "analysis_pending" ? "Reconciling current analysis status" : snapshot?.report.stage === "analysis_ready" ? "No current analysis job" : "Analysis blocked"}</p>{job && <p className="mt-1 text-sm">Attempt {job.attempt_count} of 3 · Job <span className="break-all">{job.id}</span></p>}{notice && <p className="mt-2 text-sm">{notice}</p>}</div>
      {job?.failure && <p className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm">{analysisFailureMessage(job.failure.code)}</p>}
      {snapshot?.report.current_analysis_result_id && <p className="mt-3 text-sm">The report retains its attached analysis result. Status refresh does not replace report content.</p>}
      {snapshot?.historical && <aside className="mt-5 rounded-xl border border-neutral-200 bg-neutral-50 p-4" aria-label="Earlier analysis"><h3 className="font-semibold">Earlier analysis — {states[snapshot.historical.state]}</h3><p className="mt-1 break-all text-sm">Job {snapshot.historical.id} · Attempt {snapshot.historical.attempt_count}. This outcome does not establish completion or retry eligibility for the current input.</p></aside>}
      {readWarning && <div role="status" className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm">{job ? `Last known: ${states[job.state]}. ` : ""}Status could not be refreshed. {readWarning}</div>}
      {actionError && <div ref={errorRef} role="alert" tabIndex={-1} className="mt-4 rounded-lg border border-red-300 bg-red-50 p-4 outline-none focus-visible:ring-2 focus-visible:ring-red-800">{actionError}</div>}
      <p id="analysis-action-guidance" className="mt-5 text-sm text-neutral-700">{explanation}</p>
      <div className="mt-4 flex flex-wrap gap-3"><button type="button" className={`${button} bg-[var(--accent)] text-white hover:bg-emerald-800`} disabled={!canAnalyze} aria-describedby="analysis-action-guidance" onClick={analyze}>Analyze</button><button type="button" className={button} disabled={!canRetry} aria-describedby="analysis-action-guidance" onClick={retry}>Retry analysis</button><button type="button" className={button} disabled={sending || recovering} onClick={() => void recover()}>Refresh status</button>{pending && <button type="button" className={button} disabled={sending || recovering || changed} onClick={() => void send(pending)}>Resend request</button>}</div>
      {changed && <div className="mt-4 text-sm"><p>Report input changed while the previous command was unresolved. It cannot be resent as current input.</p><button type="button" className={`${button} mt-2`} disabled={sending || recovering} onClick={() => { operation(null); setActionError(null); void recover(); }}>Leave unresolved request</button></div>}
    </section>}
  </div>;
}
