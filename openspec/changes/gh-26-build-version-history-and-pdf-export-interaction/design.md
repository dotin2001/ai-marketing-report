## Context

See proposal.md for motivation, acceptance clauses and provenance. The tree was clean before scaffolding this change. `project.md` still contains a requirements-only status paragraph, but source and active #18–#20/#25 artifacts demonstrate implemented version/PDF backend services and a working frontend editor. This design follows those concrete contracts rather than expanding into another backend stage.

Observed boundaries:

- `frontend/app/reports/[reportId]/edit/report-editor.tsx` owns baseline/working edits, uncertain PATCH recovery, conflict review and guarded navigation. `editor-api.ts`, `editor-state.ts`, `chart-preview.ts` and `editor-panels.tsx` provide feature-specific parsing/rendering. Existing API transport parses JSON only; binary downloads need a separate centralized operation.
- `backend/app/api/versions.py` and `version_schemas.py` expose version create/list/detail and restore; summaries include `latest_pdf_export`, snapshot schema/identity and source draft identity/revision. Lists use descending version numbers and opaque cursor pages, not offset pagination.
- `backend/app/api/pdf_exports.py` exposes version-scoped export create/list/detail/retry. Retry requires `input_identity` and `expected_attempt_count`, not a draft revision. State is persisted, and succeeded detail includes `file.download_available` and safe file metadata.
- `backend/app/api/pdf_downloads.py` returns an authorized PDF stream, not a JSON download URL. Not-ready is `409 export_not_ready`; transient storage is `503 dependency_unavailable`; invalid stored artifact is a safe internal failure.
- `backend/app/db/snapshots.py` defines schema 1/2 immutable snapshots with exact decimal strings. Snapshot metric fields differ from live metric fields (`metric_result_id`, `name`, `exact_inputs`). Schema 1 lacks schema 2 bindings and chart declarations. Historical rendering must not use current dataset or job reads.
- `VersionServices.restore` returns a mutable draft. Idempotent replay can return an earlier restored draft which has since been edited or replaced. Restore copies editable content and compatible charts; it does not restore historical sources or replace immutable computed records.
- Existing `frontend/tests/browser/report-editor.spec.ts`, Playwright config and `backend/tests/browser/editor_server.py` exercise real API/domain paths with isolated PostgreSQL, test-only authentication and fake storage/analysis. The harness wires analysis execution but does not yet wire version/PDF services or PDF worker publication. Its local ports are 3025/8025 and its database-target checks must remain fail closed.

No main specs currently exist under `openspec/specs/`. This change adds one frontend capability while preserving active backend and editor contracts. The separately authorized and verified `fix-version-create-draft-identity` prerequisite now requires captured draft ID/revision and returns a durable create-only receipt. See its verification.md. Further blocking production discrepancies still need separate reviewed backend planning; test harness wiring is in scope.

## Goals / Non-Goals

**Goals:** Keep immutable selection, mutable editor state and export attempts separate; recover command outcomes with existing server idempotency; make saved provenance and actual download readiness visible; maintain the complete journey with reproducible browser evidence.

**Non-Goals:** New state-management framework, generic form/action infrastructure, client PDF rendering, history mutation, backend lifecycle changes, automatic retries that create work, or persistent browser command/draft storage. Read-oriented Server Component wrappers pass identities to keyed client views; authentication stays in the existing same-origin boundary.

## Decisions

### 1. Use explicit routes and a feature API boundary

Add `/reports/[reportId]/versions` for history and `/reports/[reportId]/versions/[versionId]` for saved detail and export/restore actions. Add a guarded history link and Save version controls to the existing editor. Reuse Tailwind/shadcn visual conventions and existing navigation protection. Keep export controls in saved detail, which supplies an unambiguous immutable target; save acknowledgement offers an explicit link instead of navigating away while later edits might exist.

Add `frontend/lib/versions-api.ts` for version/export operations and public snapshot views, plus `version-actions.ts` for frozen action state and recovery. Reuse same-origin JSON transport and existing UUID/error helpers where compatible. Binary download is a feature operation using the same credential/cache/error policy. Add contextual safe error copy without changing import/analysis/editor semantics. Do not spread raw backend failure text into the page.

All paths below are relative to `/api/v1/reports/{reportId}`:

| Operation | Runtime request | Success and reconciliation |
|---|---|---|
| Save version | `POST /versions`, `{expected_draft_id, expected_draft_revision}` + `Idempotency-Key` | `201 {data: VersionDetail, creation}`; receipt matches captured report/draft tuple; resource matches receipt version/snapshot identity and retains original source provenance |
| History | `GET /versions?limit=25&cursor=...` | `{data: VersionSummary[], page}`; descending unique numbers/IDs, opaque cursor |
| Saved detail | `GET /versions/{versionId}` | `{data: VersionDetail}`; report/version and schema/snapshot coherence |
| Create draft | `POST /versions/{versionId}/restore`, `{expected_draft_id, expected_draft_revision}` + key | `200 {data: DraftDetail}`; returned draft belongs to report; re-read active draft before editor navigation |
| Generate PDF | `POST /versions/{versionId}/pdf-exports`, `{template_version: "report-v1"}` + key | `202 {data: PdfExportDetail}`; matching version/template/input |
| Export history/status | `GET /versions/{versionId}/pdf-exports` with cursor / `GET .../{exportId}` | Collection page / `{data: PdfExportDetail}`; report/version/export checks |
| Retry PDF | `POST /versions/{versionId}/pdf-exports/{exportId}/retry`, `{input_identity, expected_attempt_count}` + key | `202 {data: PdfExportDetail}`; same logical export/input/template; intended attempt may already have progressed |
| Download | `GET /versions/{versionId}/pdf-exports/{exportId}/download` | `200 application/pdf` bytes, safe Content-Disposition; no URL JSON |

Validate required fields, positive safe integers, UUIDs, timestamps, snapshot versions, hashes, state/file/failure shapes and parent relationships at the API boundary; ignore unrelated additive response fields while projecting only allowed public fields. Preserve exact metric strings and the available/unavailable distinction. Verify summary/detail report, schema, template and optional bindings agree with snapshot. A malformed or unsupported snapshot blocks its content/actions with safe unavailable guidance, never a live-data fallback. No hard-coded model, credential or provider call enters the frontend.

Alternative: one large editor with live and historical modes. Dedicated routes reduce accidental mutation of historical content and keep the current editor lifecycle intact.

### 2. Freeze each command and separate command replay from new intent

Maintain an in-memory record per pending action: operation, report/version/export identities, captured payload, generated idempotency key and pending/unresolved/acknowledged/conflict outcome. Disable repeat submission synchronously while pending, not only after a React state update. No mutation on mount, list refresh, focus or polling.

Save version requires a clean editor baseline, no draft/action conflict or unresolved save, and a fresh active-draft read matching the displayed baseline ID/revision and relevant input references. If changed, use existing draft conflict/reload guidance. Freeze `{expected_draft_id, expected_draft_revision}` and the baseline identity. Validate `creation.report_id`, `draft_id` and `draft_revision` against that command, and receipt version/snapshot identity against `data`. Show `created` versus `reused` honestly: a reused version retains its original immutable source draft tuple, which may differ from the requesting draft. Keep any edits typed during the request dirty; version acknowledgement does not acknowledge a draft PATCH or reset the editor. Repeated new saves of an unchanged acknowledged revision are suppressed in this mounted flow by linking to its known saved version; no assumption of backend uniqueness per draft revision is introduced.

On a network/ambiguous 5xx/malformed success, retain the original record and show explicit Resend identical request. Replay the exact original key, payload and target; do not update the expected revision/attempt from a refresh. A lost response must not lead to a new key just because a list contains similar content. Definitive 409 errors end that intent and require state review before a new action. Reads can reconcile status for a known export ID, but must not guess an unknown version/export solely by newest entry. Do not promise cross-reload command recovery: records are memory-only, and reopening reads persisted history before any explicit new action.

For export creation, read version-scoped history first and expose existing active/succeeded/failed exports. Use Retry for an existing retryable failure; Generate PDF handles absence with the snapshot template, refusing unsupported templates safely. Equivalent server requests can resolve to one logical export regardless of keys; accept a valid acknowledgement already running/completed. Retry captures current detail `input_identity` and `attempt_count` after verifying failed/retryable. Replays can observe a terminal retry outcome or a further advanced attempt: never demand queued-only success or decrement displayed progress. Acknowledge the operation, then re-read authoritative detail.

Alternative: retry every error with a newly generated key or automatically rebase revisions. That can duplicate immutable versions or target a different retry attempt, so explicit same-command replay uses existing transactional idempotency.

### 3. Render saved snapshots without live substitutions

History fetches one page at a time; deduplicate identities, detect repeated cursors and invalid order, retain loaded rows on load-more failure and offer restart for expired/invalid cursors. Newer saves can offer Refresh history from the first page; do not splice mismatched pagination generations. Use `latest_pdf_export` as a row summary, then fetch version-scoped export detail/history for attempts and file readiness. Completed older exports remain selectable with Load more export history; latest does not imply sole downloadable export.

Saved detail uses its snapshot's report name/period/objectives, metrics, analysis and editable content. Present exact values/inputs, currency/scopes, unavailable reasons, source checksum/configuration and public model/prompt/request provenance in readable labeled sections. Separate immutable AI from edited narrative and user claims. Render all text inertly. Include schema/template/version number and source revision. No original-source download, HTML injection or live KPI calculation is added.

Prefer reuse of read-only KPI/table/chart presentation only when adapting saved values can retain their exact meaning; extract a small presentation component only where the editor and saved detail are both real consumers. Snapshot chart compatibility is checked against included snapshot metric IDs, never current metrics. Because snapshot metrics omit some live group/canonical fields used by `chart-preview.ts`, show saved declarations with an explained exact-value table fallback whenever graphical compatibility cannot be established from saved fields. Do not invent fields to satisfy the live preview helper. Legacy schema 1 clearly lacks bindings/charts, and text-only/absent-AI panels state the absence.

Alternative: load editor panels against the current dataset for historical views. This would make history drift with later edits; independent saved projections preserve reproducibility.

### 4. Bound status reads and race handling

Use a single in-flight read per selected export, a two-second visible-page polling interval for queued/running only, cleanup on unmount/selection change, and request-generation guards for report/version/export identity. Pause hidden-page work; refresh on visible focus. On read failure, keep last known status labeled stale, stop automatic polling and expose explicit Refresh; terminal states stop the timer. After a successful action invalidate older reads before authoritative refresh. Compare attempt counts and update timestamps so delayed same-export responses cannot regress progress; within one attempt reject terminal-to-pending regressions.

Version selection, export selection and editor working content have independent state. No status update installs an active draft. A 401/404 clears protected visible data and cancels work; a safe not-found display never discloses ownership. Status updates use polite live announcements without moving focus; action errors focus a summary. This extends the established editor pattern without a global polling manager.

Alternative: continuously poll every history row. On-demand selected-export detail and row summaries bound network traffic and simplify cancellation.

### 5. Download through a centralized binary operation

On explicit Download, fetch the same-origin authorized download route with same-origin credentials and no-store. Validate success media type `application/pdf`, nonempty bounded bytes under the existing generated-PDF size contract, and expected safe file metadata before creating a temporary Blob/object URL. Reconcile received length with file metadata where available; leave integrity verification to the backend. Use a safely parsed attachment name with an application-generated version filename fallback; strip path/control characters rather than trusting arbitrary header text. Trigger the browser download and revoke the URL after dispatch/cleanup, including unmount/error cases.

Parse failed download responses through the safe JSON error boundary and contextual messages: not ready refreshes status; transient storage allows another explicit download; authorization clears content; invalid bytes/media type never become a downloaded error page. Do not redirect the UI to object storage, persist PDF bytes or signed URLs, or log file content. A future alternate private delivery contract needs separate review; current streaming behavior is sufficient.

Alternative: direct anchor navigation to the stream uses less memory but cannot provide the required safe in-page error feedback. The backend already imposes a bounded generated-PDF size, making a checked Blob download acceptable for MVP.

### 6. Restore only after fresh context and explicit confirmation

From selected saved detail, read the current report/active draft and show a keyboard-accessible confirmation naming selected version and current draft revision. Explain that a new active draft copies saved editable content, only compatible charts are retained, current source/computed context is not rolled back, and history/PDFs are preserved. Freeze that identity/revision on confirmation. Cancel changes nothing. If refresh or another tab changes the draft, server CAS rejects the frozen command; reread and require fresh confirmation rather than rewriting its expected revision.

History navigation from the editor uses its existing stay/discard guard; do not navigate programmatically around it. Local edits in other tabs cannot be recovered by this page; existing focus refresh and stale-draft conflict handling protect their later saves. After restore/replay, re-read the active report. Navigate to the keyed editor only if the returned draft is still active; if changed, show explicit current-context review instead of installing the returned historical draft. Do not assume restored revision is exactly one or equals the previous draft revision plus one. Subsequent edits use the normal draft-save path.

Alternative: treat restoration as a historical rollback of report sources and metrics. The existing operation copies editable fields with compatibility checks; the UI describes that actual behavior.

### 7. Extend maintained verification rather than simulate the whole backend

Add API/state/component fixtures for snapshot schemas, paginated histories and every command/error/race. Extend the existing test-only browser harness to wire actual VersionServices/PdfExportServices, persisted export worker execution, private fake storage and deterministic render/upload failure controls. Keep production dependencies/authentication unchanged. Use the existing real Playwright renderer and `report-v1` template for at least one successful fixed-snapshot PDF; deterministic adapters can force one retryable first attempt. Download and extract PDF text to prove saved markers/metrics survive later draft edits. Count versions, drafts, logical exports and attempts around real repeated/lost-response commands. Seed legacy snapshots only through existing safe fixture/repository paths.

Existing PostgreSQL target validation, migrations and two isolated owner sessions remain prerequisites. No live OpenAI or external storage is required. Full Redis/Celery deployment delivery remains the integrated verification stage; this focused browser harness calls the real worker/domain entry point with deterministic publication, complementing existing worker contract tests.

## Risks / Trade-offs

- [Lost browser memory after reload] → Read persisted histories; never promise recovery of an in-flight key after reload or automatically repeat a mutation.
- [Captured draft races and same-content reuse] → Use the verified identity-aware backend prerequisite and durable creation receipt. Never replace the frozen tuple or require reused immutable source provenance to match it. Legacy-key conflicts require explicit history review; corrupt receipts remain unresolved safe failures.
- [Partial historical chart metadata] → Snapshot-only exact table fallback with explanation; no guessed live bindings or unsupported comparisons.
- [Blob download memory] → Enforce existing PDF bounds before materializing the download and release temporary resources; avoid persistent caching.
- [Stale replay return or concurrent tabs] → Re-read active draft/export after acknowledgement and require explicit conflict/context review.
- [Browser suite requires local PostgreSQL and Chromium] → Document exact setup, fail closed on unsafe targets and report unavailable gates rather than claiming success.

## Migration Plan

No schema or production API migration is needed. Implement after prerequisite backend/editor verification, run focused tests before the frontend stage suite, then the extended browser journey. Document added test commands using existing environment names. A later release can remove frontend routes/actions without changing stored versions or exports; deployment is outside this planning workflow.
