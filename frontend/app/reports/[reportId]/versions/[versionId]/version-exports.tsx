"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { VersionAction } from "@/lib/version-actions";
import { downloadPdf, exportAdvances, verifyExportVersion, listExports, readExport, versionError, type ExportDetail, type ExportSummary, type VersionDetail } from "@/lib/versions-api";
import { button, Panel } from "../../edit/editor-panels";
export function ExportPanel({ version, deny }: { version: VersionDetail; deny: (cause: unknown) => void }) {
  const { report_id: reportId, id: versionId } = version;
  const [rows, setRows] = useState<ExportSummary[]>([]), [cursor, setCursor] = useState<string | null>(null), [selected, setSelected] = useState<string | null>(null), [detail, setDetail] = useState<ExportDetail | null>(null);
  const [ready, setReady] = useState(false), [selectionRead, setSelectionRead] = useState(0);
  const [listing, setListing] = useState(true), [reading, setReading] = useState(false), [listError, setListError] = useState(""), [statusError, setStatusError] = useState(""), [actionError, setActionError] = useState(""), [phase, setPhase] = useState("idle"), [downloading, setDownloading] = useState(false), [downloadNotice, setDownloadNotice] = useState(""), [visible, setVisible] = useState(true);
  const mounted = useRef(false), blocked = useRef(false), generation = useRef(0), inRead = useRef(false), inList = useRef(false), actionBusy = useRef(false), listReady = useRef(false), downloadBusy = useRef(false), current = useRef<ExportDetail | null>(null), selection = useRef<string | null>(null), loaded = useRef<ExportSummary[]>([]), seen = useRef(new Set<string>()), action = useRef(new VersionAction()), abort = useRef<AbortController | null>(null), errorRef = useRef<HTMLDivElement>(null);
  const fail = useCallback((cause: unknown) => { const e = versionError(cause); if ([401, 404].includes(e.status)) { blocked.current = true; generation.current++; current.current = null; loaded.current = []; setRows([]); setDetail(null); abort.current?.abort(); deny(e); } return e; }, [deny]);
  const accept = useCallback((next: ExportDetail) => { if (!exportAdvances(current.current, next)) return; current.current = next; setDetail(next); }, []);
  const read = useCallback(async (review = false): Promise<void> => {
    const id = selection.current; if (!id || inRead.current || blocked.current || actionBusy.current) return;
    inRead.current = true; setReading(true); const token = ++generation.current;
    try { const next = await verifyExportVersion(await readExport(reportId, versionId, id), version); if (!mounted.current || blocked.current || generation.current !== token || selection.current !== id) return; accept(next); setStatusError(""); if (review && action.current.phase === "conflict") { action.current.reset(); setPhase("idle"); } }
    catch (cause) { if (mounted.current && !blocked.current && token === generation.current) setStatusError(fail(cause).message); }
    finally { inRead.current = false; if (mounted.current) { setReading(false); if (selection.current !== id && !blocked.current) setSelectionRead(v => v + 1); } }
  }, [reportId, versionId, accept, fail, version]);
  const load = useCallback(async (next?: string, review = false) => {
    if (inList.current || blocked.current) return; inList.current = true; setListing(true); setListError("");
    try { const p = await listExports(reportId, versionId, next); await Promise.all(p.data.map(entry => verifyExportVersion(entry, version))); if (!mounted.current || blocked.current) return; const existing = next ? loaded.current : [], ids = new Set(existing.map(e => e.id)), last = existing.at(-1);
      if (p.data.some((e, i) => ids.has(e.id) || i === 0 && last && (Date.parse(e.created_at) > Date.parse(last.created_at) || Date.parse(e.created_at) === Date.parse(last.created_at) && e.id >= last.id)) || p.page.next_cursor && (p.page.next_cursor === next || !!next && seen.current.has(p.page.next_cursor))) throw new Error("Invalid export history");
      if (!next) seen.current.clear(); if (p.page.next_cursor) seen.current.add(p.page.next_cursor);
      loaded.current = [...existing, ...p.data]; setRows(loaded.current); setCursor(p.page.next_cursor); listReady.current = true; setReady(true); if (review && action.current.phase === "conflict") { action.current.reset(); setPhase("idle"); }
      if (!selection.current && p.data.length) { selection.current = p.data[0].id; setSelected(p.data[0].id); }
    } catch (cause) { if (mounted.current && !blocked.current) setListError(fail(cause).message); }
    finally { inList.current = false; if (mounted.current) setListing(false); }
  }, [reportId, versionId, fail, version]);
  useEffect(() => { mounted.current = true; void Promise.resolve().then(() => { if (mounted.current) void load(); }); return () => { mounted.current = false; abort.current?.abort(); }; }, [load]);
  useEffect(() => { if (selected) void Promise.resolve().then(() => { if (mounted.current && selection.current === selected) void read(); }); }, [selected, read, selectionRead]);
  useEffect(() => {
    const focus = () => { if (document.visibilityState !== "hidden" && !statusError) void read(); };
    const visibility = () => { const showing = document.visibilityState !== "hidden"; setVisible(showing); if (!showing) generation.current++; else focus(); };
    window.addEventListener("focus", focus); document.addEventListener("visibilitychange", visibility);
    return () => { window.removeEventListener("focus", focus); document.removeEventListener("visibilitychange", visibility); };
  }, [read, statusError]);
  useEffect(() => { if (!detail || !["queued", "running"].includes(detail.state) || reading || statusError || !visible || phase === "pending" || phase === "unresolved") return; const timer = setTimeout(() => { if (document.visibilityState !== "hidden") void read(); }, 2000); return () => clearTimeout(timer); }, [detail, reading, statusError, visible, phase, read]);
  useEffect(() => { if (actionError) errorRef.current?.focus(); }, [actionError]);
  async function mutate(operation: "export" | "retry", replay = false) {
    if (actionBusy.current || blocked.current || inRead.current || inList.current || !listReady.current || action.current.phase === "pending" || !replay && ["unresolved", "conflict"].includes(action.current.phase)) return;
    actionBusy.current = true; generation.current++; setPhase("pending"); setActionError("");
    try {
      if (!replay) {
        if (operation === "retry") {
          const captured = current.current; if (!captured || captured.state !== "failed" || !captured.failure?.retryable) return;
          const fresh = await verifyExportVersion(await readExport(reportId, versionId, captured.id), version); if (!mounted.current || blocked.current) return;
          if (fresh.attempt_count !== captured.attempt_count || fresh.input_identity !== captured.input_identity || fresh.template_version !== captured.template_version || fresh.state !== "failed" || !fresh.failure?.retryable) { accept(fresh); setActionError("The export changed. Review current status before retrying."); return; }
          action.current.capture({ operation: "retry", reportId, versionId, exportId: captured.id, template: captured.template_version, payload: { input_identity: captured.input_identity, expected_attempt_count: captured.attempt_count } });
        } else { if (loaded.current.length || version.template_version !== "report-v1") return; action.current.capture({ operation: "export", reportId, versionId, payload: { template_version: version.template_version } }); }
      }
      const returned = await action.current.send() as ExportDetail | null; if (!mounted.current || blocked.current || !returned) return;
      await verifyExportVersion(returned, version);
      selection.current = returned.id; setSelected(returned.id); accept(returned); setStatusError(""); generation.current++;
      // Re-read known identity; never infer an unknown command result from the newest row.
      const fresh = await verifyExportVersion(await readExport(reportId, versionId, returned.id), version); if (mounted.current && !blocked.current && selection.current === returned.id) accept(fresh);
      if (mounted.current && !blocked.current) await load();
    } catch (cause) { if (mounted.current && !blocked.current) setActionError(fail(cause).message); }
    finally { actionBusy.current = false; if (mounted.current && !blocked.current) setPhase(action.current.phase); }
  }
  async function download() {
    const d = current.current; if (downloadBusy.current || blocked.current || !d || d.state !== "succeeded" || !d.file?.download_available) return;
    downloadBusy.current = true; setDownloading(true); setDownloadNotice(""); setActionError(""); abort.current = new AbortController();
    try { await downloadPdf(reportId, versionId, d.id, version.version_number, d.file, abort.current.signal); if (mounted.current && !blocked.current) setDownloadNotice("PDF download started."); }
    catch (cause) { if (mounted.current && !blocked.current) { const e = fail(cause); setActionError(e.message); if (e.code === "export_not_ready") await read(); } }
    finally { downloadBusy.current = false; if (mounted.current) setDownloading(false); }
  }
  const pending = phase === "pending" || phase === "unresolved";
  return <Panel title="Version PDF exports">
    <p>PDFs use this immutable version. Changes to the current draft do not change these exports.</p>
    <div className="my-4 flex flex-wrap gap-3"><button className={button} disabled={listing || reading || pending || phase === "conflict" || !!listError || !ready || rows.length > 0 || version.template_version !== "report-v1"} onClick={() => void mutate("export")}>Generate PDF</button><button className={button} disabled={listing || pending} onClick={() => void load(undefined, true)}>Refresh export history</button>{cursor && <button className={button} disabled={listing || pending} onClick={() => void load(cursor)}>Load more exports</button>}</div>
    {version.template_version !== "report-v1" && <p>This template is unsupported for PDF generation.</p>}
    <p role="status" aria-live="polite">{listing ? "Loading export history…" : !rows.length && !listError ? "No PDF export for this version." : ""}</p>{listError && <p role="alert">{listError} Loaded export entries are retained.</p>}
    {!!rows.length && <><label htmlFor="saved-export">Selected PDF export</label><select id="saved-export" className="my-2 min-h-11 w-full rounded-xl border p-3" value={selected ?? ""} disabled={pending || downloading} onChange={e => { generation.current++; selection.current = e.target.value; current.current = null; setDetail(null); setStatusError(""); setSelected(e.target.value); }}>{rows.map(e => <option key={e.id} value={e.id}>{e.created_at} · {e.state} · {e.id}</option>)}</select></>}
    {selected && <button className={button} disabled={pending} aria-disabled={reading || pending} aria-busy={reading} onClick={() => void read(true)}>Refresh export status</button>}
    <p role="status" aria-live="polite">{reading ? "Reading persisted export status…" : detail ? `PDF ${detail.state} · ${detail.attempt_count} attempts${statusError ? " · Last known status is stale" : ""}` : selected ? "Export status unavailable." : ""}</p>
    {statusError && <p role="alert">{statusError} Automatic polling stopped. Use Refresh export status.</p>}
    {detail && <><ol className="my-4 flex flex-col gap-2">{detail.attempts.map(a => <li key={a.ordinal}>Attempt {a.ordinal}: {a.state} · Queued {a.queued_at} · Started {a.started_at ?? "Not started"} · Finished {a.finished_at ?? "Not finished"}{a.failure && <p>{a.failure.message} {a.failure.retryable ? "Retry is available." : "This failure cannot be retried."}</p>}</li>)}</ol><div className="flex flex-wrap gap-3"><button className={button} disabled={pending || phase === "conflict" || reading || !!statusError || detail.state !== "failed" || !detail.failure?.retryable} onClick={() => void mutate("retry")}>Retry PDF</button><button className={button} disabled={downloading || pending || reading || !!statusError || detail.state !== "succeeded" || !detail.file?.download_available} onClick={() => void download()}>Download PDF</button></div>{detail.file && <p className="my-3 break-words">PDF · {detail.file.byte_size} bytes · {detail.file.filename}</p>}</>}
    {phase === "unresolved" && <button className={`${button} mt-3`} onClick={() => void mutate(action.current.command?.operation === "retry" ? "retry" : "export", true)}>Resend identical PDF request</button>}
    <p role="status" aria-live="polite">{phase === "pending" ? "Submitting PDF command…" : phase === "unresolved" ? "PDF command outcome unresolved. Replay retains the original key and inputs; reload loses this in-memory command." : downloading ? "Downloading PDF…" : downloadNotice}</p>
    {actionError && <div tabIndex={-1} ref={errorRef} role="alert">{actionError}</div>}
  </Panel>;
}
