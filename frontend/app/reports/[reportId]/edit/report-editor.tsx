"use client";

import { SignInLink } from "@/components/sign-in-link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { editorError, patchDraft, readEditor, readEditorReport, type AIItem, type EditorSnapshot } from "@/lib/editor-api";
import { acknowledge, capture, changed, equal, fields, reconcile, semantic, validate, working, type SaveCommand, type Working, type FieldIssue } from "@/lib/editor-state";
import { VersionAction } from "@/lib/version-actions";
import { versionError, type VersionCreated } from "@/lib/versions-api";
import type { Draft } from "@/lib/editor-api";
import { AIReference, Charts, DraftFields, KPIResults, Panel, button } from "./editor-panels";
interface Form { baseline: Draft; current: Working }
export function EditorPage({ reportId }: { reportId: string }) { return <EditorController key={reportId} reportId={reportId} />; }
function EditorController({ reportId }: { reportId: string }) {
  const router = useRouter();
  const versionAction = useRef(new VersionAction());
  const [versionPhase, setVersionPhase] = useState("idle"), [savedVersion, setSavedVersion] = useState<VersionCreated | null>(null), [versionNotice, setVersionNotice] = useState("");
  const [snapshot, setSnapshot] = useState<EditorSnapshot | null>(null), [form, setForm] = useState<Form | null>(null);
  const [phase, setPhase] = useState("loading"), [reading, setReading] = useState(false), [sending, setSending] = useState(false);
  const [notice, setNotice] = useState(""), [error, setError] = useState<string | null>(null), [readError, setReadError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<EditorSnapshot | null>(null), [uncertain, setUncertain] = useState<SaveCommand | null>(null), [resubmit, setResubmit] = useState(false);
  const [serverIssues, setServerIssues] = useState<FieldIssue[]>([]), [exit, setExit] = useState<string | null>(null);
  const mounted = useRef(false), generation = useRef(0), busy = useRef(false), denied = useRef(false), readingRef = useRef(false);
  const latest = useRef<EditorSnapshot | null>(null), formRef = useRef<Form | null>(null), pending = useRef<SaveCommand | null>(null);
  const errorRef = useRef<HTMLDivElement>(null), dialog = useRef<HTMLDialogElement>(null), returnFocus = useRef<HTMLElement | null>(null);
  const changeForm = useCallback((v: Form | null) => { formRef.current = v; setForm(v); }, []);
  const fail = useCallback((cause: unknown, action = false) => {
    const e = editorError(cause);
    if ([401, 404].includes(e.status)) { denied.current = true; generation.current++; latest.current = null; setSnapshot(null); changeForm(null); pending.current = null; setUncertain(null); setConflict(null); setSavedVersion(null); setVersionNotice(""); setError(null); setReadError(null); setPhase(e.status === 401 ? "auth" : "missing"); }
    else if (action) setError(e.message); else setReadError(e.message);
    return e;
  }, [changeForm]);
  const accept = useCallback((s: EditorSnapshot) => { latest.current = s; setSnapshot(s); setPhase("ready"); }, []);
  const ack = useCallback((command: SaveCommand, draft: Draft) => {
    const f = formRef.current; if (!f) return;
    changeForm(acknowledge(command, draft, f.current));
    const s = latest.current; if (s) accept({ ...s, report: { ...s.report, active_draft: draft } });
    pending.current = null; setUncertain(null); setResubmit(false); setConflict(null); setError(null); setServerIssues([]); setNotice("Saved"); generation.current++;
  }, [accept, changeForm]);
  const refresh = useCallback(async (recovery = false, versionReview = false) => {
    if (denied.current || busy.current || readingRef.current || versionAction.current.phase === "pending" || versionAction.current.phase === "unresolved") return;
    readingRef.current = true; setReading(true); setReadError(null); const token = ++generation.current;
    const live = () => mounted.current && generation.current === token;
    try {
      const s = await readEditor(reportId, live); if (!s || !live()) return;
      const known = latest.current;
      if (known && s.report.active_draft.id === known.report.active_draft.id && s.report.active_draft.revision < known.report.active_draft.revision) return;
      const f = formRef.current, command = pending.current;
      accept(s);
      if (versionReview) { versionAction.current.reset(); setVersionPhase("idle"); }
      if (command && recovery) {
        const result = reconcile(command, s.report);
        if (result === "acknowledged") { ack(command, s.report.active_draft); return; }
        if (result === "resubmit") { setResubmit(true); setNotice("The original save is unresolved. You may explicitly resend the identical command."); }
        else { setConflict(s); pending.current = null; setUncertain(null); setResubmit(false); }
      } else if (!command) {
        if (!f || changed(f.baseline, f.current).length === 0) changeForm({ baseline: s.report.active_draft, current: working(s.report.active_draft) });
        else if (f.baseline.id !== s.report.active_draft.id || f.baseline.revision !== s.report.active_draft.revision || known && semantic(known.report) !== semantic(s.report)) setConflict(s);
      }
    } catch (cause) { if (live()) fail(cause); }
    finally { readingRef.current = false; if (mounted.current) setReading(false); }
  }, [accept, ack, changeForm, fail, reportId]);
  useEffect(() => { mounted.current = true; void Promise.resolve().then(() => { if (mounted.current) void refresh(); }); return () => { mounted.current = false; }; }, [refresh]);
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  useEffect(() => {
    const focus = () => { if (document.visibilityState !== "hidden" && !pending.current) void refresh(); };
    const visibility = () => { if (document.visibilityState === "hidden") generation.current++; else focus(); };
    window.addEventListener("focus", focus); document.addEventListener("visibilitychange", visibility);
    return () => { window.removeEventListener("focus", focus); document.removeEventListener("visibilitychange", visibility); };
  }, [refresh]);
  useEffect(() => {
    if (!snapshot || !["queued", "running"].includes(snapshot.activeJob?.state ?? "") || reading || readError || uncertain || conflict || sending) return;
    const timer = setTimeout(() => { if (document.visibilityState !== "hidden") void refresh(); }, 2000);
    return () => clearTimeout(timer);
  }, [snapshot, reading, readError, uncertain, conflict, sending, refresh]);
  const dirty = !!form && changed(form.baseline, form.current).length > 0;
  const guarded = dirty || !!uncertain || sending || versionPhase === "pending" || versionPhase === "unresolved";
  useEffect(() => { if (!guarded) return; const unload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; }; window.addEventListener("beforeunload", unload); return () => window.removeEventListener("beforeunload", unload); }, [guarded]);
  useEffect(() => { if (exit) { returnFocus.current = document.activeElement as HTMLElement; dialog.current?.showModal(); } else { dialog.current?.close(); returnFocus.current?.focus(); } }, [exit]);
  const issues = form ? [...validate(form.baseline, form.current, snapshot?.metrics ?? []), ...serverIssues] : [];
  function update(current: Working) { const f = formRef.current; if (!f) return; changeForm({ ...f, current }); setNotice(""); setServerIssues([]); }
  function copy(item: AIItem) { const f = formRef.current; if (!f || f.current.narrative.length >= 100) return; update({ ...f.current, narrative: [...f.current.narrative, { key: crypto.randomUUID(), ...item }] }); }
  async function send(existing?: SaveCommand) {
    const f = formRef.current, s = latest.current;
    if (!f || !s || busy.current || denied.current || conflict || readingRef.current || versionAction.current.phase === "pending" || versionAction.current.phase === "unresolved" || (!existing && (pending.current || validate(f.baseline, f.current, s.metrics).length || !changed(f.baseline, f.current).length))) return;
    const command = existing ?? capture(f.baseline, f.current, s.report);
    busy.current = true; setSending(true); setError(null); setServerIssues([]); setNotice(""); pending.current = command; generation.current++;
    try {
      const returned = await patchDraft(reportId, command.baseline.id, command.payload); if (!mounted.current || denied.current) return;
      if (!fields.every(field => command.payload[field] === undefined || equal(field, returned[field], command.payload[field]!))) throw new Error("Invalid save acknowledgement");
      ack(command, returned);
    } catch (cause) {
      if (!mounted.current) return;
      const e = fail(cause, true); if (denied.current) return;
      if (e.status === 422) {
        pending.current = null; setUncertain(null);
        const errors = e.details.flatMap(d => { const [field, index, property] = d.path; if (!fields.includes(field as typeof fields[number]) || typeof index !== "number") return []; const item = command.captured[field as typeof fields[number]][index]; return item ? [{ field: field as typeof fields[number], key: item.key, property: typeof property === "string" ? property : "content", message: "This field was rejected. Review it before saving." }] : []; }); setServerIssues(errors);
      } else if (e.status === 409) { pending.current = null; setUncertain(null); setConflict(latest.current); }
      else { setUncertain(command); setResubmit(false); }
    } finally { busy.current = false; if (mounted.current) setSending(false); }
    if (!denied.current && mounted.current && !pending.current) await refresh();
  }
  async function saveVersion(replay = false) {
    const f = formRef.current, current = latest.current, action = versionAction.current;
    if (!f || !current || denied.current || busy.current || readingRef.current || action.phase === "pending") return;
    if (!replay && (pending.current || conflict || changed(f.baseline, f.current).length || action.phase === "unresolved" || versionPhase === "conflict")) return;
    if (!replay && savedVersion?.creation.draft_id === f.baseline.id && savedVersion.creation.draft_revision === f.baseline.revision) return;
    busy.current = true; generation.current++; setVersionPhase("pending"); setVersionNotice(""); setError(null);
    try {
      if (!replay) {
        const fresh = await readEditorReport(reportId);
        if (!mounted.current || denied.current) return;
        if (semantic(fresh) !== semantic(current.report) || fresh.active_draft.id !== f.baseline.id || fresh.active_draft.revision !== f.baseline.revision || fresh.active_draft.current_metric_result_set_id !== f.baseline.current_metric_result_set_id || fresh.active_draft.current_analysis_result_id !== f.baseline.current_analysis_result_id) {
          setVersionNotice("The active draft or inputs changed. Refresh saved draft and review before saving a version."); action.phase = "conflict"; return;
        }
        action.capture({ operation: "version", reportId, payload: { expected_draft_id: f.baseline.id, expected_draft_revision: f.baseline.revision } });
      }
      const result = await action.send() as VersionCreated | null;
      if (!mounted.current || denied.current || !result) return;
      setSavedVersion(result); setVersionNotice(`${result.creation.outcome === "reused" ? "Reused" : "Saved"} version ${result.data.version_number} from accepted draft revision ${result.creation.draft_revision}. Original source revision ${result.data.source_draft_revision}.`);
      generation.current++;
    } catch (cause) {
      if (!mounted.current || denied.current) return;
      const e = versionError(cause);
      if ([401, 404].includes(e.status)) fail(e, true); else setError(e.message);
    } finally { busy.current = false; if (mounted.current && !denied.current) setVersionPhase(action.phase); }
  }
  function navigate(href: string) { if (guarded) setExit(href); else router.push(href); }
  if (phase === "auth" || phase === "missing") return <div className="mx-auto max-w-5xl p-6"><h1 className="text-2xl font-semibold">{phase === "auth" ? "Authentication required" : "Report not found"}</h1><p>{phase === "auth" ? "Sign in to view and edit this report." : "The requested report was not found."}</p>{phase === "auth" && <SignInLink returnTo={`/reports/${reportId}/edit`} navigate={navigate} />}</div>;
  return <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8 sm:px-8">
    <header><p className="text-sm text-[var(--muted)]">Report editor</p><h1 className="break-words text-3xl font-semibold">{snapshot?.report.name ?? "Review and edit report"}</h1>{snapshot && <><p className="mt-2">{snapshot.report.period.start_date} – {snapshot.report.period.end_date}</p><p className="mt-2">Objectives: {snapshot.report.objectives.join(" · ")}</p></>}</header>
    <nav aria-label="Editor navigation" className="flex flex-wrap gap-3">{[["/", "Reports"], [`/reports/${reportId}/analysis`, "Analysis"], [`/reports/${reportId}/import`, "Review source data"], [`/reports/${reportId}/versions`, "Version history"]].map(([href, title]) => <a key={href} href={href} className={button} onClick={e => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) { e.preventDefault(); navigate(href); } }}>{title}</a>)}</nav>
    <div className="flex flex-wrap items-center gap-3"><button type="button" className={button} disabled={reading || sending} onClick={() => void refresh(!!pending.current, true)}>Refresh saved draft</button><button type="button" className={button} disabled={!dirty || issues.length > 0 || sending || reading || !!uncertain || !!conflict || versionPhase === "pending" || versionPhase === "unresolved"} onClick={() => void send()}>Save draft</button><p role="status" aria-live="polite">{sending ? "Saving…" : reading ? "Refreshing saved draft…" : uncertain ? "Save outcome unresolved" : dirty ? "Unsaved changes" : notice || (form ? "Saved" : "Loading editor…")}</p></div>
    <div className="flex flex-wrap items-center gap-3"><button type="button" className={button} disabled={!form || dirty || sending || reading || !!uncertain || !!conflict || versionPhase === "pending" || versionPhase === "unresolved" || versionPhase === "conflict" || savedVersion?.creation.draft_id === form?.baseline.id && savedVersion?.creation.draft_revision === form?.baseline.revision} onClick={() => void saveVersion()}>Save version</button>{(versionPhase === "pending" || versionNotice) && <p role="status" aria-live="polite">{versionPhase === "pending" ? "Saving immutable version…" : versionNotice}</p>}{savedVersion && <a className={button} href={`/reports/${reportId}/versions/${savedVersion.data.id}`} onClick={e => { e.preventDefault(); navigate(e.currentTarget.href.replace(location.origin, "")); }}>View saved version {savedVersion.data.version_number}</a>}{versionPhase === "unresolved" && <button className={button} onClick={() => void saveVersion(true)}>Resend identical version request</button>}</div>
    <p className="text-sm text-[var(--muted)]">Save version requires a clean saved draft. Generate PDF is a separate action in saved version detail. Unresolved commands are held only in this tab; after reload, inspect history before choosing a new intent.</p>
    <p className="text-sm text-[var(--muted)]">Save draft updates the mutable draft. Save before leaving. Browser-controlled back, close and forced reload may discard unsaved work; recovery is not guaranteed.</p>
    {readError && <p role="alert">{readError} Your local edits are preserved. Use Refresh saved draft to try again.</p>}
    {error && <div ref={errorRef} tabIndex={-1} role="alert" className="rounded-xl border p-4"><p>{error}</p>{serverIssues.map((e, i) => <p key={i}>{e.field}: {e.message}</p>)}</div>}
    {uncertain && <Panel title="Resolve save outcome"><p>Your captured save remains frozen at revision {uncertain.baseline.revision}. Local edits made afterward are retained.</p><button type="button" className={button} disabled={reading || sending} onClick={() => void refresh(true)}>Check save outcome</button>{resubmit && <button type="button" className={button} disabled={sending || reading} onClick={() => void send(uncertain)}>Resend identical save</button>}</Panel>}
    {conflict && form && <Panel title="Review draft conflict"><p>The saved draft changed. Review the complete collections below before choosing how to continue. Reapplying replaces these collections: {changed(conflict.report.active_draft, form.current).join(", ") || "none"}.</p><div className="grid min-w-0 gap-4 md:grid-cols-2"><div><h3>Saved revision {conflict.report.active_draft.revision}</h3>{fields.map(field => <div key={field}><h4>{field}</h4><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all text-sm">{JSON.stringify(conflict.report.active_draft[field], null, 2)}</pre></div>)}</div><div><h3>Local content</h3>{fields.map(field => <div key={field}><h4>{field}</h4><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all text-sm">{JSON.stringify(form.current[field], null, 2)}</pre></div>)}</div></div><div className="mt-4 flex flex-wrap gap-3"><button className={button} disabled={reading} onClick={() => { changeForm({ baseline: conflict.report.active_draft, current: working(conflict.report.active_draft) }); setConflict(null); setError(null); setNotice("Loaded saved draft"); }}>Discard local changes and load saved draft</button><button className={button} disabled={reading || !!conflict.metricError} onClick={() => { changeForm({ baseline: conflict.report.active_draft, current: form.current }); setConflict(null); setError(null); setServerIssues([]); setNotice("Reviewed changes reapplied. Review validation and explicitly Save draft."); }}>Review and reapply changes</button></div></Panel>}
    {snapshot && form && <><Panel title="Computed KPIs">{snapshot.metricError ? <p role="alert">{snapshot.metricError}</p> : snapshot.metrics.length ? <KPIResults metrics={snapshot.metrics} /> : <p>No current computed metrics. Review and confirm structured source data to calculate KPIs.</p>}</Panel>{snapshot.activeJob && <p role="status">Analysis: {snapshot.activeJob.state}</p>}{snapshot.analysisError && <p role="alert">{snapshot.analysisError}</p>}{(error?.includes("session") || readError?.includes("session")) && <SignInLink returnTo={`/reports/${reportId}/edit`} navigate={navigate} />}<AIReference analysis={snapshot.analysis} copy={copy} /><DraftFields current={form.current} update={update} sourceId={snapshot.report.current_source_id} issues={issues} /><Charts current={form.current} baseline={form.baseline} update={update} metrics={snapshot.metrics} issues={issues} /></>}
    <dialog ref={dialog} aria-labelledby="discard-title" onCancel={e => { e.preventDefault(); setExit(null); }} className="m-auto max-w-lg rounded-2xl border border-neutral-300 bg-white p-6 backdrop:bg-black/30"><h2 id="discard-title" className="text-xl font-semibold">Leave with unsaved changes?</h2><p className="my-4">Unsaved edits will be discarded. An in-flight save may still complete on the server.</p><div className="flex flex-wrap gap-3"><button autoFocus className={button} onClick={() => setExit(null)}>Stay and keep editing</button><button className={button} onClick={() => { if (exit) { const href = exit; setExit(null); router.push(href); } }}>Discard and leave</button></div></dialog>
  </div>;
}
