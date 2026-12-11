## Context

See proposal.md for motivation. `Report` in `backend/app/db/models.py` has no removal field. `backend/app/db/repositories.py:get_report` currently filters owner and ID only; other domain paths also select Report or child resources directly. `backend/app/api/reports.py` exposes create/list/detail/patch/draft patch, with no DELETE operation. `frontend/app/report-listing.tsx` renders cards, paginated results and a separately fetched created-report highlight. The shared API transport supplies in-memory CSRF protection.

Immutable version/dataset triggers and RESTRICT foreign keys intentionally reject physical deletion. Existing services already use report row locks in several mutation paths, but the use is not universal. Both analysis and PDF jobs persist queued/running/terminal states in PostgreSQL. Main specs have not been populated; the proposal explicitly extends active report-management/listing contracts without weakening preservation invariants.

## Goals / Non-Goals

**Goals:** One report-level availability boundary, race-safe removal and explicit UI intent, preserving existing ownership/idempotency contracts.

**Non-Goals:** Cascading deletion, cancelling running work, a new workflow-stage enum, trash/restoration or client-side authorization decisions.

## Decisions

### Persist removal on the report

Add nullable timezone-aware `removed_at` to reports through Alembic. Existing rows remain active. Removal sets it once using UTC and preserves every child/object. Add a partial active-list index if the query plan warrants it. Do not weaken immutable triggers or introduce cascades. Physical deletion conflicts with existing preservation rules; a frontend-only filter leaves direct resource access exposed.

### Owner-safe idempotent DELETE

Add a Pydantic removal acknowledgement and thin DELETE route using existing auth, CSRF, errors and idempotency primitives. No request body or draft revision is required: the explicit intent targets the whole report, regardless of narrative edits. Use an owner/report removal idempotency scope and canonical fingerprint. Under a transaction, acquire the report lock including removed rows only for this operation, verify ownership, resolve receipt/replay, check active work, and set removed_at and the receipt atomically. Existing removed owner rows return the same acknowledgement for either the same or a fresh valid key. Authorization precedes metadata-bearing conflict handling. The timestamp remains server-only. Register 200/401/403/404/409/422 and replay headers in OpenAPI using existing models.

409 uses existing `invalid_state`, non-retryable automatically, with safe `reason=report_has_active_jobs` context; update its context allowlist narrowly if needed. A failed/conflicting attempt does not reserve a successful receipt, so an explicit retry after work completes can succeed. Not-found is never treated as an acknowledgement.

### Apply availability to every boundary

Extend existing report lookup/list predicates and child authorization joins to require removed_at IS NULL. Audit direct selections and idempotency early-return paths in reports, sources, import review/normalization/confirmation, datasets/metrics, analysis, draft editing, version creation/history/restore and PDF export/download. Do not assume the shared getter covers direct queries. Report creation replays check result availability before returning an old receipt. New and old pagination cursors continue filtering unavailable reports; ordering/cursor signing contracts stay unchanged.

### Serialize availability with mutations and background work

Use the report row lock as the common boundary for removal and report mutations/job admission. Recheck active status under the lock even when preliminary authorization succeeded. Lock ordering is report before jobs/attempts/drafts; adjust inconsistent paths and test deadlock-sensitive races. Removal checks every queued/running analysis/PDF job for the report, including historical-version exports. Work that commits first prevents removal. Removal that commits first prevents work. Stale running jobs remain blockers until existing recovery makes them terminal; this feature adds no cancellation or stale-job bypass.

Worker claim/finalization/redelivery and retry paths must recheck report availability and never call external adapters for an already removed report. Since normal removal is blocked by active jobs, ordinary jobs retain their existing lifecycle and no new job state is needed. For in-flight source/download reads, recheck availability after external object verification and before response authorization; bytes already sent are outside revocation guarantees.

### Keep removal in the listing

Add a small confirmation component following current UI conventions and existing dialog dependencies if available; avoid a new package unless necessary. Trap focus, label the report safely, focus Cancel and restore focus appropriately. The listing owns per-report removal state, the created-report highlight, and a mounted-lifetime set of acknowledged removed IDs so stale reads cannot reinsert cards. Keep at most one active confirmation; pending/unresolved intents retain their key in memory. Explicit retry is allowed; no request is replayed on login, refresh, mount or polling. Refresh resolves server state, while a normal detail 404 does not prove removal. Listing-only placement avoids introducing an unguarded dirty-editor exit.

## Risks / Trade-offs

- A missed direct child query leaks retained content → resource-family authorization matrix and direct-link/download integration tests.
- Inconsistent locks admit jobs after removal or deadlock → common ordering, transactional rechecks and real PostgreSQL concurrency tests.
- Stored data remains and no restore UI is provided → precise confirmation/documentation; do not claim permanent deletion or recovery availability.
- A late list response revives the card visually → acknowledged-ID filtering and out-of-order response tests.
- A stuck job blocks removal → explain existing job recovery and explicit retry; do not silently abandon work.

## Migration Plan

Apply the additive migration, verify old reports remain active, then roll out all backend availability gates before enabling the frontend control. No new configuration or external cleanup is needed. Safe downgrade is permitted only if no report is removed; otherwise abort rather than silently re-expose removed reports. Rolling application code back to a version unaware of removal also re-exposes retained data, so block rollback once removal is used unless availability enforcement is retained. Use a forward fix instead. Verify and document this guard in migration tests.
