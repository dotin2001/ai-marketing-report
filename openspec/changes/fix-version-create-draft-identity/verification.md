# Captured-draft version creation verification

The backend prerequisite is implemented. Version creation requires the captured draft
UUID and revision and returns a durable create-only acknowledgement. Snapshot reuse
keeps historical provenance intact. No migration, dependency or runtime setting was added.

## Evidence

`backend/tests/integration/db/test_version_creation_identity.py` covers:

- `test_captured_draft_rejects_same_revision_replacement_and_acknowledges_reuse`:
  restored B/1 reuses A's snapshot with a B/1 acknowledgement and unchanged A provenance;
  replacing B by C/1 rejects B's new command; exact replay after replacement/edit keeps
  its original receipt. Two distinct snapshots have contiguous version numbers, and
  no PDF export is created.
- `test_restore_between_preflight_and_create_never_saves_replacement_content`:
  the original GH-26 different-objective interleaving now rejects the captured B/1
  after C/1 wins, leaving both saved versions and the winning active draft unchanged.
- `test_legacy_key_collision_and_ownership`: legacy records remain untouched, collision
  fails, foreign/absent reports share not-found behavior, and a fresh explicit intent
  may reuse the historical snapshot.
- `test_invalid_receipt_fails_without_mutation`: 11 corrupt/missing receipt variants
  fail without replacement work, including report/draft/revision/version/snapshot
  mismatches, unknown fields, wrong outcome/schema/status and invalid JSON.
- `test_receipt_failure_rolls_back_version_and_sequence`: injected finalization failure
  rolls back the version and command record; a later explicit call starts at version 1.
- `test_concurrent_commands_reuse_one_snapshot`: independent sessions with duplicate
  and distinct keys produce one version, one intended replay, and created/reused receipts.
- `test_version_holds_report_lock_against_competing_mutations` and
  `test_committed_competitor_rejects_waiting_captured_version`: both save/restore orders
  observe real PostgreSQL lock waits, then preserve the serialized winning outcome.

`tests/contract/api/test_version_routes.py` verifies the required ID/revision,
revision-only/invalid/unknown field rejection, creation envelope, replay header,
safe receipt failure and generated OpenAPI request/response schemas. Existing
history, restore, legacy schema, immutable bindings, worker/PDF and download suites
remain in the verification run.

## Commands and results

All test commands used `APP_ENV=test AI_LOCAL_DISABLE_DOTENV=1`. PostgreSQL runs used
distinct existing `DATABASE_URL` and `TEST_DATABASE_URL` settings and the existing
`MIGRATION_DATABASE_URL` against a new temporary local PostgreSQL cluster and database
ending in `_test`; values are omitted. Existing migrations upgraded to `c17d4a0f8b21`.

1. `openspec validate fix-version-create-draft-identity --strict --json`: zero issues.
2. `uv --cache-dir backend/.uv-cache --directory backend run pytest -q tests/unit/api/test_version_schemas.py tests/contract/api/test_version_routes.py tests/contract/api/test_pdf_export_routes.py tests/test_pdf_download_routes.py tests/integration/db/test_version_creation_identity.py tests/integration/db/test_version_public_service.py tests/integration/db/test_saved_version_service.py tests/integration/db/test_pdf_export_service.py tests/integration/db/test_version_bindings.py tests/integration/db/test_versions_exports_assets.py`: **62 passed** before the final two lock-order cases were added.
3. `uv --cache-dir backend/.uv-cache --directory backend run pytest -q -m postgres tests/integration/db/test_version_creation_identity.py tests/integration/db/test_version_public_service.py tests/integration/db/test_saved_version_service.py tests/integration/db/test_pdf_export_service.py tests/integration/db/test_version_bindings.py tests/integration/db/test_versions_exports_assets.py`: **48 passed**, including final lock-order cases.
4. `npm run backend:check`: formatting, Ruff, mypy, **318 passed / 166 deselected**
   in the service-free suite, and application import passed. No skips. The deselected
   PostgreSQL/live-storage gates are not claimed by that suite; the focused PostgreSQL
   coverage is recorded above. Live providers were not used.
5. After the last test-only additions: Ruff and mypy passed (152 source files).

The initial unisolated settings run failed because local dotenv test/migration names
were rejected by `Settings`; rerunning with the existing dotenv-disable switch fixed
the test setup. Sandbox restrictions required escalation for PostgreSQL shared memory,
local sockets, process cleanup and existing Chromium/local-listener tests.

## GH-26 handoff

Send both expected fields. Validate the frozen command against `creation` and the
returned resource against receipt version/snapshot identity. Display reused-version
outcomes separately from original source provenance. Replays retain the original
receipt; a changed active draft does not retarget them. Update GH-26 planning before
frontend implementation. `project.md` documents the breaking cutover, legacy-key
handling, safe failure and verification setup. Drain old writers before release;
mixed writer deployment is unsupported. No deployment, sync, archive, commit or push
was performed.
