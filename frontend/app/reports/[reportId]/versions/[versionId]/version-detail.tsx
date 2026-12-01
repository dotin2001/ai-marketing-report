"use client";

import { SignInLink } from "@/components/sign-in-link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { readEditorReport, type Draft } from "@/lib/editor-api";
import { VersionAction } from "@/lib/version-actions";
import { readVersion, versionError, type VersionDetail } from "@/lib/versions-api";
import { button, Panel } from "../../edit/editor-panels";
import { SnapshotPanels } from "./snapshot-panels";
import { ExportPanel } from "./version-exports";
export function VersionDetailPage(props: { reportId: string; versionId: string }) { return <Detail key={`${props.reportId}:${props.versionId}`} {...props} />; }
function Detail({ reportId, versionId }: { reportId: string; versionId: string }) {
  const [version, setVersion] = useState<VersionDetail | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState(""), [denial, setDenial] = useState(0), [restorePhase, setRestorePhase] = useState("idle"), [confirmation, setConfirmation] = useState<{ id: string; revision: number } | null>(null), [notice, setNotice] = useState("");
  const router = useRouter(), action = useRef(new VersionAction()), mounted = useRef(false), generation = useRef(0), busy = useRef(false), denied = useRef(false), dialog = useRef<HTMLDialogElement>(null), returnFocus = useRef<HTMLElement | null>(null), errorRef = useRef<HTMLDivElement>(null);
  const fail = useCallback((cause: unknown, focus = false) => { const e = versionError(cause); if ([401, 404].includes(e.status)) { denied.current = true; generation.current++; setVersion(null); setConfirmation(null); setDenial(e.status); setNotice(""); } setError(e.message); if (focus) queueMicrotask(() => errorRef.current?.focus()); }, []);
  const load = useCallback(async () => { if (busy.current) return; busy.current = true; setLoading(true); setError(""); denied.current = false; setDenial(0); const token = ++generation.current;
    try { const v = await readVersion(reportId, versionId); if (mounted.current && generation.current === token) setVersion(v); }
    catch (cause) { if (mounted.current && generation.current === token) { setVersion(null); fail(cause); } }
    finally { busy.current = false; if (mounted.current) setLoading(false); }
  }, [reportId, versionId, fail]);
  useEffect(() => { mounted.current = true; void Promise.resolve().then(() => { if (mounted.current) void load(); }); return () => { mounted.current = false; }; }, [load]);
  useEffect(() => { if (confirmation) { dialog.current?.showModal(); dialog.current?.querySelector<HTMLButtonElement>("button")?.focus(); } else { dialog.current?.close(); returnFocus.current?.focus(); } }, [confirmation]);
  async function prepareRestore() {
    if (busy.current || denied.current || action.current.phase === "unresolved" || action.current.phase === "pending") return;
    returnFocus.current = document.activeElement as HTMLElement; busy.current = true; setRestorePhase("reading"); setError(""); setNotice("");
    try { const fresh = await readEditorReport(reportId); if (!mounted.current || denied.current) return; setConfirmation({ id: fresh.active_draft.id, revision: fresh.active_draft.revision }); }
    catch (cause) { if (mounted.current && !denied.current) fail(cause, true); }
    finally { busy.current = false; if (mounted.current && !denied.current) setRestorePhase("idle"); }
  }
  async function restore(replay = false) {
    if (busy.current || denied.current || (!replay && !confirmation)) return;
    busy.current = true; setRestorePhase("pending"); setError("");
    if (!replay) { action.current.capture({ operation: "restore", reportId, versionId, payload: { expected_draft_id: confirmation!.id, expected_draft_revision: confirmation!.revision } }); setConfirmation(null); }
    try { const result = await action.current.send() as Draft | null; if (!mounted.current || denied.current || !result) return;
      const current = await readEditorReport(reportId); if (!mounted.current || denied.current) return;
      if (current.active_draft.id === result.id) router.push(`/reports/${reportId}/edit`);
      else setNotice("The restored draft is no longer active. Review the current editor; this request will not restore it again.");
    } catch (cause) { if (mounted.current && !denied.current) fail(cause, true); }
    finally { busy.current = false; if (mounted.current && !denied.current) setRestorePhase(action.current.phase); }
  }
  return <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8 sm:px-8">
    <h1 className="text-3xl font-semibold">{denial === 401 ? "Authentication required" : denial === 404 ? "Version not found" : version ? `Saved version ${version.version_number}` : "Saved version"}</h1>
    {denial === 401 && <SignInLink returnTo={`/reports/${reportId}/versions/${versionId}`} />}
    <nav className="flex flex-wrap gap-3" aria-label="Saved version navigation"><a className={button} href={`/reports/${reportId}/versions`}>Version history</a><a className={button} href={`/reports/${reportId}/edit`}>Back to editor</a><button className={button} disabled={loading || restorePhase === "pending" || restorePhase === "reading"} onClick={() => void load()}>Refresh saved version</button></nav>
    <p role="status" aria-live="polite">{loading ? "Loading saved version…" : notice}</p>
    {error && <div ref={errorRef} role="alert" tabIndex={-1}><p>{error}</p>{!version && !denial && <p>Saved detail is unavailable or unsupported. No current report data has been substituted.</p>}</div>}
    {version && !denial && <><p>Created {version.created_at} · Original source draft revision {version.source_draft_revision} · Template {version.template_version} · Schema {version.snapshot_schema_version}</p><p className="break-all text-sm">Snapshot identity: {version.snapshot_identity}</p><SnapshotPanels snapshot={version.snapshot} /><ExportPanel key={version.id} version={version} deny={fail} />
      <Panel title="Continue editing from this version"><p>This creates a new active draft with saved editable content and compatible charts. Current sources, computed metrics and historical PDFs are preserved. Charts incompatible with current metrics are omitted. Unsaved work in another tab remains that tab’s responsibility.</p><div className="mt-4 flex flex-wrap gap-3"><button className={button} disabled={restorePhase === "pending" || restorePhase === "reading" || restorePhase === "unresolved"} onClick={() => void prepareRestore()}>Create draft from this version</button>{restorePhase === "unresolved" && <button className={button} onClick={() => void restore(true)}>Resend identical restore request</button>}</div><p role="status" aria-live="polite">{restorePhase === "pending" ? "Creating active draft…" : restorePhase === "reading" ? "Reading the current active draft…" : restorePhase === "unresolved" ? "Restore outcome unresolved. The original command is held only in this tab." : ""}</p></Panel>
    </>}
    <dialog ref={dialog} onKeyDown={e => { if (e.key !== "Tab") return; const buttons = e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not([disabled])"), first = buttons[0], last = buttons[buttons.length - 1]; if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); } }} aria-labelledby="restore-title" aria-describedby="restore-description" onCancel={e => { e.preventDefault(); setConfirmation(null); }} className="m-auto max-w-lg rounded-2xl border border-neutral-300 bg-white p-6 backdrop:bg-black/30"><h2 id="restore-title" className="text-xl font-semibold">Create draft from version {version?.version_number}?</h2><p id="restore-description" className="my-4 break-words">Replace the active editing context captured at draft revision {confirmation?.revision} with a new draft. Saved history and PDFs stay unchanged.</p><div className="flex flex-wrap gap-3"><button autoFocus className={button} onClick={() => setConfirmation(null)}>Cancel</button><button className={button} disabled={restorePhase === "pending"} onClick={() => void restore()}>Confirm create draft</button></div></dialog>
  </div>;
}
