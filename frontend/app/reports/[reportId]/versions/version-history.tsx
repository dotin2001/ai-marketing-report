"use client";

import { SignInLink } from "@/components/sign-in-link";
import { useCallback, useEffect, useRef, useState } from "react";
import { listVersions, versionError, type Page, type VersionSummary } from "@/lib/versions-api";
import { button, Panel } from "../edit/editor-panels";
export function VersionHistory({ reportId }: { reportId: string }) { return <History key={reportId} reportId={reportId} />; }
function History({ reportId }: { reportId: string }) {
  const [rows, setRows] = useState<VersionSummary[]>([]), [paging, setPaging] = useState<Page<VersionSummary>["page"] | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState(""), [denial, setDenial] = useState(0);
  const mounted = useRef(false), busy = useRef(false), generation = useRef(0), loaded = useRef<VersionSummary[]>([]), cursors = useRef(new Set<string>());
  const load = useCallback(async (cursor?: string) => {
    if (busy.current) return;
    busy.current = true; setLoading(true); setError(""); setDenial(0); const token = ++generation.current;
    try {
      const page = await listVersions(reportId, cursor); if (!mounted.current || token !== generation.current) return;
      const existing = cursor ? loaded.current : [], ids = new Set(existing.map(r => r.id));
      if (page.data.some((r, i) => ids.has(r.id) || i === 0 && existing.length > 0 && r.version_number >= existing.at(-1)!.version_number) || page.page.next_cursor && (page.page.next_cursor === cursor || cursors.current.has(page.page.next_cursor) && !!cursor)) throw new Error("Invalid history page");
      if (!cursor) cursors.current.clear(); if (page.page.next_cursor) cursors.current.add(page.page.next_cursor);
      loaded.current = [...existing, ...page.data]; setRows(loaded.current); setPaging(page.page);
    } catch (cause) {
      if (!mounted.current || token !== generation.current) return;
      const e = versionError(cause); setError(e.message);
      if ([401, 404].includes(e.status)) { generation.current++; loaded.current = []; setRows([]); setPaging(null); setDenial(e.status); }
    } finally { busy.current = false; if (mounted.current) setLoading(false); }
  }, [reportId]);
  useEffect(() => { mounted.current = true; void Promise.resolve().then(() => { if (mounted.current) void load(); }); return () => { mounted.current = false; }; }, [load]);
  return <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-8 sm:px-8">
    <h1 className="text-3xl font-semibold">{denial === 401 ? "Authentication required" : denial === 404 ? "Report not found" : "Version history"}</h1>
    {denial === 401 && <SignInLink returnTo={`/reports/${reportId}/versions`} />}
    <nav aria-label="History navigation" className="flex flex-wrap gap-3"><a className={button} href={`/reports/${reportId}/edit`}>Back to editor</a><button className={button} disabled={loading} onClick={() => void load()}>Refresh history</button></nav>
    <p role="status" aria-live="polite">{loading ? "Loading version history…" : !denial && !error && !rows.length ? "No saved versions. Save a clean draft as a version in the editor." : `${rows.length} saved versions shown.`}</p>
    {error && <p role="alert">{error} {rows.length > 0 ? "Loaded entries are retained. Retry Load more or Refresh history from the first page." : "Use Refresh history after access or the service is restored."}</p>}
    {!denial && rows.map(v => <Panel key={v.id} title={`Version ${v.version_number}`}><dl className="flex flex-col gap-1 break-words"><dt>Created</dt><dd>{v.created_at}</dd><dt>Source draft revision</dt><dd>{v.source_draft_revision}</dd><dt>Template / schema</dt><dd>{v.template_version} / {v.snapshot_schema_version}</dd><dt>Latest PDF summary</dt><dd>{v.latest_pdf_export ? `${v.latest_pdf_export.state} · ${v.latest_pdf_export.attempt_count} attempts` : "No PDF export"}</dd></dl><a className={`${button} mt-4`} href={`/reports/${reportId}/versions/${v.id}`}>Open version {v.version_number}</a></Panel>)}
    {!denial && paging?.has_more && <button className={button} disabled={loading} onClick={() => void load(paging.next_cursor!)}>Load more versions</button>}
  </div>;
}
