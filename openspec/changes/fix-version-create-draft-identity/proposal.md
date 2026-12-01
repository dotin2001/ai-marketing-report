## Why

GH-26 prerequisite verification reproduced two gaps: a competing restore can replace the captured draft with another draft at the same revision before Save version executes, and snapshot deduplication can return immutable source provenance that differs from the requesting draft. The frontend cannot guarantee exact-draft saving through a preflight read and response checks alone; a reviewed backend prerequisite must close the race and explicitly acknowledge legitimate snapshot reuse.

## What Changes

- **BREAKING**: require `expected_draft_id` alongside `expected_draft_revision` on `POST /api/v1/reports/{report_id}/versions`; reject revision-only requests instead of resolving the active draft on their behalf.
- Compare the owner/report-scoped active draft ID and revision under the version transaction's report lock before snapshot construction or deduplication. A stale identity/revision returns `409 revision_conflict` without version, sequence, draft, export or successful-receipt side effects.
- Preserve same-report snapshot deduplication, immutable version source provenance and all existing historical/PDF identities.
- Add a create-only acknowledgement beside `data`: captured report/draft ID/revision, returned version/snapshot identity, and `created` versus `reused` outcome. Historical `data.source_draft_id` remains the original source, including when it differs from the accepted requesting draft.
- Bind idempotency to the explicit draft identity/revision and persist the acknowledgement atomically using the existing idempotency result snapshot. Exact replay returns that receipt even after the active draft changes; changed commands conflict.
- Fail closed on reuse of pre-upgrade version-create keys whose records lack the new receipt. Preserve old records and versions; never fabricate a historical acknowledgement or interpret an old key as a fresh intent.
- Add deterministic PostgreSQL/API regressions for both reproduced gaps, replay, ownership, concurrent saves/restores and unchanged history/PDFs. Document the request/response cutover and GH-26 integration rules.

## Capabilities

### New Capabilities

- `version-creation-command-identity`: Atomic captured-draft version commands and durable acknowledgements that distinguish command identity from deduplicated immutable provenance. This refines the active `report-version-creation-and-history` contract; no main capability specs exist under `openspec/specs/` to modify.

### Modified Capabilities

None in main specs. The active #18 revision-only public request is explicitly superseded for version creation; its content deduplication, history, restore and ownership behavior remains authoritative. GH-26 frontend artifacts must adopt the reviewed create contract before that frontend apply resumes.

## Impact

Backend `api/version_schemas.py`, `api/versions.py`, `domain/version_service.py`, `domain/versions.py`, and the version-create/idempotency paths in `db/repositories.py`; focused schema/API/PostgreSQL tests, `project.md` contract documentation and the GH-26 prerequisite handoff. Reuse the existing `IdempotencyRecord.result_snapshot` column; no schema migration, new runtime configuration, dependency, authentication change, snapshot schema change, frontend implementation or PDF worker/template change is planned.

This is an unlinked prerequisite proposal requested during GH-26 apply, not a new GitHub issue or a copy of GH-26's traceability identity. Planning adds only this change directory. The current proposal authorizes no implementation, Project synchronization, branch operation, commit, push or deployment.
