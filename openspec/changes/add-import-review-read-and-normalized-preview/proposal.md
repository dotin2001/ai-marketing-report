## Why

Frontend change `gh-23-build-data-preview-column-mapping-and-confirmati` cannot safely recover saved mappings or show normalized data before confirmation with the current backend. This separate backend prerequisite supplies exactly the contracts in that change's design decision 1, preserving the backend-before-frontend delivery gate.

## What Changes

- Add authorized, current-CSV-only GET saved configuration, including an explicit null no-configuration state.
- Add nullable, freshness-checked `confirmed_import` metadata to configuration representations while preserving legacy `confirmed: false`.
- Add bounded, exact-string normalized samples and full-input canonical preview identity to error-free validation responses; blocked responses expose neither.
- Verify read/validation side-effect boundaries, freshness, ownership, bounds, digest equality and confirmation replay with generated OpenAPI, contract fixtures and isolated PostgreSQL tests.

## Capabilities

### New Capabilities

- `import-review-read-and-normalized-preview`: Recover persisted review state and inspect backend-normalized, revision-bound samples before confirmation.

### Modified Capabilities

None. Main `openspec/specs/` has no existing capability to amend; this extends active #10/#11/#12 contracts additively.

## Impact

Backend only: `app/api/source_schemas.py`, `app/api/sources.py`, `app/domain/import_review.py`, relevant confirmation/dataset read helpers, processing serialization, and their contract/integration tests. Reuse existing processing and canonical identity; no browser arithmetic, new dependency, environment variable, schema migration, authentication provider or frontend work is expected. Any discovered schema requirement must receive an explicit migration and artifact review before implementation.

Preserve the canonical PUT/validate/confirm request bodies, warning UUIDs, idempotency rules and private-storage boundary. This prerequisite has no separate GitHub issue identity and must not copy #23's trace marker or synchronize its Project item.
