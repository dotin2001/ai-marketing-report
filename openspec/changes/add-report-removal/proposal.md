## Why

The reports page has no way to remove unwanted reports. Owners need an explicit removal action that clears their workspace while preserving original sources and immutable report history.

## What Changes

- Add **Remove report** to each report card, with a named confirmation dialog and explicit Cancel/Remove actions.
- Soft-remove an owner-authorized report using an authenticated, CSRF-protected, idempotent DELETE command. Hide it from listing and deny subsequent report and child-resource access.
- Preserve sources, drafts, datasets, metrics, analysis, versions, PDFs and private objects unchanged. Removal is separate from the derived workflow stage.
- Reject removal while an analysis or PDF job is queued or running; explain that the owner must wait for completion or failure before retrying.
- Handle pending, failed, uncertain and successful removal without automatic mutation replay or clearing unrelated reports.

## Capabilities

### New Capabilities

- `report-removal`: Owner-scoped soft removal, retained immutable history, retry safety, job/concurrency gates and accessible report-list interaction.

### Modified Capabilities

None. Main `openspec/specs/` contains no archived capabilities. This delta extends the active report-management and listing contracts: their reads and all nested resource access are limited to reports that have not been removed. History preservation continues to apply to retained data; removed reports are intentionally unavailable through application APIs.

## Impact

- Alembic migration and `backend/app/db/models.py`: nullable UTC removal timestamp and suitable active-report lookup/list filtering.
- Backend repositories, domain services, API schemas/routes, authorization boundaries and job admission/finalization checks.
- `frontend/app/report-listing.tsx`, centralized reports transport, component/API/browser tests and local-development documentation.
- No new service, dependency, environment variable or storage deletion operation.

## Non-goals

Permanent erasure, storage cleanup, bulk removal, trash listing and user-facing restoration are excluded. Retained data must never be described as permanently deleted.

## Acceptance and verification

Owner confirms removal; the card disappears only after acknowledged success, and list/detail/child/download APIs deny subsequent access. Missing and foreign IDs remain indistinguishable. Retrying the same removal cannot duplicate effects. Active work or a losing concurrent command cannot bypass the removal gate. PostgreSQL tests verify retained snapshots/objects and transaction races; component and browser tests verify confirmation, keyboard focus, errors, retries and reload behavior. Verify database/backend stages before frontend implementation.
