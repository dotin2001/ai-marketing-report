## Context

See proposal.md for motivation and issue provenance. The working tree was clean at discovery. The status paragraph in project.md still describes a requirements-only repository; actual source contains the backend through version/PDF support and frontend through #24. Source inspection, not that stale status paragraph, grounds this plan.

Observed integration points:

- `frontend/app/reports/[reportId]/analysis/` has status/retry UI and safe polling. `frontend/lib/reports-api.ts` currently discards draft collections; `analysis-api.ts` intentionally discards AI narrative and retains only result identity. `analysis-recovery.ts` already reconciles paginated job history with report/draft/current result references.
- `backend/app/api/report_schemas.py` exposes full `DraftDetail` collections, current result references and revision through report detail and draft PATCH. `ReportServices.update_draft` replaces each supplied collection atomically, retains omitted collections, and increments the revision. An existing item ID is accepted only if its content/fields remain unchanged; edited items must omit the old ID. Claims retain inactive prior rows for AI provenance.
- Draft PATCH currently uses expected-revision compare-and-set, with no idempotency-key replay support. Do not assume adding a header enables replay. Repeat safety comes from the same frozen expected revision and disabled concurrent submissions.
- `dataset_schemas.py` defines exact-string available/unavailable metric variants; `/datasets/{dataset_id}/metrics` returns `{data: MetricDetail[], result_set_id}` rather than a single-resource envelope. Unfiltered reads return stored scopes/groups. The runtime filter accepts `report` and `campaign`, not a `currency` scope query; currency still appears in returned metrics. Use the unfiltered endpoint, not a new filter contract.
- Analysis-job detail exposes validated section arrays plus safe provenance. Result attachment sets current analysis references without automatically populating draft narrative. `backend/app/pdf/view_model.py` already uses table fallbacks for noncomparable chart selections. The frontend will preserve that safety behavior and additionally guard metric definition, period, canonical identity and calculation version before graphical comparison.
- Existing contract and PostgreSQL suites cover draft replacement, item identity rules, protected fields, ownership, competing saves, metric/chart binding and provenance retention. No browser test runner currently exists in frontend/package.json; maintainable browser evidence needs test tooling rather than a one-off screenshot.

Relevant active contracts are #12 dataset/KPI reads, #14–#16 analysis output/current attachment, #17 editable drafts, #18–#19 immutable snapshots/chart declarations, and #21–#24 frontend transport, routes and status recovery. No main specs currently exist under openspec/specs. This proposal adds frontend behavior and does not revise those backend contracts. The baseline API prose in project.md predates some runtime field names; the concrete contract table below resolves those differences for this integration. Any additional mismatch that prevents the specified behavior needs a separate reviewed backend proposal.

## Goals / Non-Goals

**Goals:** Separate persisted baseline, local edits and incoming results; use existing owner-authorized contracts; make data meaning, unsaved state and save outcomes explicit; keep chart declarations reproducible through later version snapshots.

**Non-Goals:** Backend mutation/schema changes, objectives editing, general report builder infrastructure, provider calls in the browser, autosave, browser-storage draft backups, version/PDF UI and a new design system. Chart presentation controls are bounded by the existing declaration schema. No new runtime dependency is needed; an opt-in Playwright development test dependency is permitted for maintained browser coverage.

## Decisions

### 1. Add an editor route and centralized read/write boundaries

Use a Server Component route wrapper at `frontend/app/reports/[reportId]/edit/page.tsx` passing report identity to a keyed Client Component editor. Use existing Tailwind/shadcn conventions and controls; avoid a route-wide redesign. Add “Review and edit report” navigation from analysis, including when metrics or analysis are absent, so draft access does not depend on a successful AI job. Provide guarded links back to analysis, import and reports.

Add editor-specific types/parsers/functions in `frontend/lib/editor-api.ts` using the existing same-origin `request` transport and safe error handling. Keep status-only `AnalysisJob` consumers unchanged; use a separate parsed view for result content. Share existing report parsing only where additive fields are safe; do not force status/import fixtures to invent editable collections. Keep state/serialization and preview helpers local to this editor feature; do not introduce a generic shared form framework.

| Operation | Actual boundary | Required reconciliation |
|---|---|---|
| Read editor draft | `GET /reports/{id}` -> `{data: ReportDetail}` | Report ID, active draft report/ID/revision, collections/current references |
| Read confirmed dataset | `GET /reports/{id}/datasets/{datasetId}` -> `{data: DatasetDetail}` | Report, dataset, period, canonical identity and metric-set binding |
| Read metrics | `GET /reports/{id}/datasets/{datasetId}/metrics` -> `{data: MetricDetail[], result_set_id}` | Expected result set, unique metric IDs, exact-decimal union, dataset identity/period |
| Locate attached analysis | Existing paginated analysis list/detail | Match `result_id` to current attached analysis, report, draft ID and current dataset/metric IDs; successful older draft revision remains valid after narrative-only edits |
| Read attached output | `GET /reports/{id}/analysis-jobs/{jobId}` -> `{data: AnalysisJobDetail}` | Succeeded, result ID equals attachment, five validated sections/public provenance |
| Save | `PATCH /reports/{id}/draft` -> `{data: DraftDetail}` | Frozen `expected_revision`, changed collections only; returned same report/draft and next revision |

All paths are relative to `/api/v1`. Unknown additive response fields are ignored; required fields, UUIDs, positive revisions, enums, array bounds, duplicate IDs, parent relationships and availability variants are validated. An unavailable metric has no numeric value; exact numeric strings are never coerced on ingestion. Error copy is contextual to editing, preserves safe field paths and never echoes raw messages. Keep existing import/analysis error behavior covered.

Capture the report identity/revision/references before dependent reads, then recheck them afterward. Retry a changing snapshot at most once and otherwise show refresh guidance. Independent dataset/metric and attached-result reads can proceed together once report identity is known. Missing dataset references mean an empty panel, not a 404 error. Failures of subordinate metric/AI panels leave the draft usable; a resource 401/404 removes protected visible data. Protect every response with report identity and request generation; unmount/route change invalidates pending reads. Do not select the newest job as a substitute for the attached result. Reuse existing paginated reconciliation where its semantics match; keep narrative parsing separate from status-only parsing.

Alternative: extend the status screen into the whole editor. A dedicated route isolates local-edit lifecycle while reusing API/status behavior and keeps #24 controls stable.

### 2. Separate computed KPIs, chart declarations, AI reference and editable narrative

Present report metadata/objectives read-only, KPI results grouped by scope/group/currency, charts, immutable AI reference sections, then draft narrative/limitations/claims. Plain text areas and explicit add/remove/move controls support ordered content. A per-AI-item “Use in draft” action copies section/content/classification as a new local narrative item; no response causes automatic copying, and repeated explicit copying is visible/editable. AI IDs/ordinals are never reused as draft IDs. Saved narrative has independent origin; do not assert that backend data provides per-item AI lineage when it does not.

Retain narrative classifications including existing null/unclassified values; new narrative requires an explicit observation/hypothesis/user-claim choice. Claims remain `user_claim`. Preserve existing source associations as read-only provenance; a new user claim can be unlinked or explicitly associated only with the current same-report source ID. Do not offer arbitrary source-ID entry. Limitations and data gaps remain visible rather than becoming zero-valued KPIs.

Mirror runtime validation: up to 100 entries each for narrative, limitations and claims; trimmed nonblank content 1–2000 characters; five narrative sections; up to 16 charts; title 1–160, scope 1–64, optional axis labels up to 80, and 1–8 unique metric IDs. Objectives are never included in this route's payload. Order within each section/collection is explicit; ordinals come from the server after saving. Keep stable local keys separate from persisted IDs. Serialize a complete changed collection, preserving unchanged items' IDs but omitting IDs for modified/new items. Empty means explicit clearing, omitted means unchanged; never submit response-only ordinals or references. This follows existing backend identity semantics without changing provenance rules.

Alternative: a rich text editor or automatic AI initialization. Both add sanitization/state complexity or ambiguous unsaved work; explicit plain-text copying and collection editing satisfy the issue with clear provenance.

### 3. Render charts from stored results with safe presentation math only

Chart controls select current metric IDs, matching each declaration's scope, and allow type/title/labels/order changes. Resolve previews through the current result-set map; no raw-row aggregation, KPI division or AI number extraction occurs. Never replace unresolved IDs with similar-looking new metrics. Stale declarations remain visible with unresolved labels; the owner remaps or removes them. Unchanged stale charts can be omitted from a narrative-only save, because omission preserves existing backend data; saving a changed chart collection requires all its references to be current.

A table always shows metric name, group/campaign, period, value/unit/currency or unavailable reason. For bar/line graphics require available nonnegative values with identical metric name, unit, currency, declaration scope, inclusive period, canonical identity and calculation version. Do not compare different periods in this MVP. All-zero or incompatible series use an explained table fallback; an available zero still remains zero in the table. Line positions use declaration order, labeled as categorical order, with no claim of a time axis or inferred trend. One point does not imply change over time.

Use simple CSS bars and static SVG polylines with a table alternative; no animation or chart dependency. Keep exact decimals for labels and details; derive bounded drawing coordinates by decimal-string/BigInt scaling against the series maximum, without converting original decimal strings to floating point or changing stored values. Bound parser/drawing complexity and use the table when a numeric representation cannot be drawn safely. No runtime KPI computations or numeric overrides are introduced. Optional presentation rounding is confined to labels and accompanied by the exact-value detail; using exact labels initially is acceptable.

Alternative: plot all results on one axis. That would compare different units/currencies and misrepresent unavailable data. A chart library would not solve the semantic compatibility checks and is unnecessary for this bounded preview.

### 4. Model save, dirty state and uncertainty independently

Maintain baseline (last acknowledged server collections/revision), working copy (local keys/edits), incoming server snapshot and an optional frozen save command (draft ID, expected revision, canonical submitted collections and working generation). Compute dirty state on normalized editable values/order, excluding local keys and response metadata. Reverting everything clears it. Disable Save when clean, invalid, conflicted, reconciling, unauthorized or a save is in flight. Do not mark a draft saved on request dispatch.

Allow typing during save. On valid acknowledgement, replace baseline and server IDs with the returned DraftDetail; merge back only local edits made after capture using stable local keys, so newer text remains dirty. If a collection changed after capture, retain that working collection and compare it against the new baseline; its old IDs must be dropped for changed/replaced entries on the next serialization. No response may erase later work. Validate next revision before accepting acknowledgement and invalidate older read generations.

A 422 keeps content and maps safe paths to controls; a definite 409 keeps content and enters conflict recovery. A network/5xx/malformed-success outcome freezes the command and blocks new commands while an explicit recovery read resolves it. Normalize comparison exactly as backend trimming/ordering/classification rules do, ignoring generated item IDs/timestamps:

- Same draft at expected revision + 1 and submitted collections match: acknowledge the command using reread data; later edits remain dirty.
- Same draft at original revision with unchanged baseline: show original command unresolved and allow explicit identical resubmission with the original revision. No automatic retry.
- Any newer nonmatching revision, changed draft identity or semantic input: enter conflict recovery. Never guess successful authorship from matching text at an arbitrary revision.

The existing server does not replay PATCH by key; a committed identical resubmission can only conflict on the old revision, preventing duplicate application. Review conflicting server and local collections side by side. “Discard local changes and load saved draft” explicitly resets them. “Review and reapply changes” establishes the latest baseline only after the owner reviews which complete collections will be replaced; it produces a dirty working copy requiring a fresh explicit Save with the latest revision. Never silently rebase or force overwrite. Source/metrics/analysis are refreshed and chart references revalidated before another save.

Alternative: automatically update expected_revision and retry. That can silently erase another editor's collection and conflicts with optimistic concurrency requirements.

### 5. Refresh, navigation and access safety

Focus/manual refreshes and optional existing job-status polling update reference/status panels separately. A clean form can accept a newer reconciled snapshot; a dirty form retains its baseline/local fields and receives changed-server guidance. Polling does not take focus or reset selection. Active-job polling uses the existing two-second nonoverlapping, visible-tab-only behavior and stops on terminal state/read failure/unmount. Editor reload never submits work or promises automatic recovery of unsaved work.

Guard editor-owned links through a labeled accessible discard/stay dialog when dirty or unresolved, attach browser beforeunload protection only in those states, and document browser-controlled back/close/forced reload limitations. No local/session storage stores customer draft or AI text. Authorization loss clears visible protected content and cancels further actions rather than leaving a foreign report displayed; this deliberately ends normal recoverable-error preservation.

Use inert React text nodes, labeled controls and table equivalents, safe status messages and error-summary focus only after failed user actions. No raw HTML, text-bearing logs, provider/secret fields or production authentication bypass.

## Risks / Trade-offs

- [Collection replacement can overwrite another editor's work] → Expected revisions, explicit conflict review and no automatic merge/rebase.
- [AI output is separate from draft narrative] → Show both clearly and use an explicit item-copy action; empty draft never masquerades as saved AI text.
- [Lost PATCH response has no server replay token] → Freeze revision/payload, reconcile exact next revision and collections, otherwise require explicit recovery.
- [Historical chart bindings remain in the mutable draft after input changes] → Resolve only against current metrics; flag stale declarations and require explicit repair for chart saves.
- [Long exact decimals or metric collections affect layout] → Group results, wrap exact text, use scoped overflow for tables, and bound chart series to eight references; avoid rendering raw datasets.
- [Browser unload warnings cannot guarantee recovery] → Test controlled exits, explain limitations and keep persistent storage out of the editor.
- [Browser tests need authentication and deterministic jobs] → Add test-only fixture services with the existing principal dependency override and deterministic adapters against isolated PostgreSQL; no application bypass or live provider calls.

## Migration Plan

No database migration or public API change. After separate apply authorization, verify backend prerequisites, add clients/state/rendering, then add editor navigation and tests in dependency order. Introduce an opt-in Playwright dev test runner/script and document exact commands plus existing required environment-variable names without values. New browser harness services remain test-only. Gate delivery on focused tests, frontend stage checks and deterministic authenticated browser evidence. Rollback removes editor navigation/route; existing saved draft content remains readable through the unchanged backend and does not affect prior immutable versions/PDFs.
