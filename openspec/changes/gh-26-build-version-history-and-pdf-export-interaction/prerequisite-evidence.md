# GH-26 prerequisite verification and blocking contract gap

## Scope and progress

Selected `gh-26-build-version-history-and-pdf-export-interaction` (the user typed `h-26`; the exact matching change exists with `gh-26`). Schema: spec-driven. Task 1.2 is complete; task 1.1 remains incomplete because the required exact-source-draft acknowledgement/concurrency contract does not match runtime behavior. Overall: **1/28**. No production backend or frontend code was changed. The working tree initially contained only this untracked planning directory.

## Checks

With Node 22.23.2 and existing `APP_ENV=test AI_LOCAL_DISABLE_DOTENV=1`:

```sh
uv --cache-dir backend/.uv-cache --directory backend run pytest tests/contract/api/test_version_routes.py tests/contract/api/test_pdf_export_routes.py tests/test_pdf_download_routes.py
```

**14 passed**. An ignored pytest-postgresql cleanup callback encountered sandbox process-enumeration restrictions after the passing run.

Against a dedicated PostgreSQL 18.6 UTF-8 database `mkt_gh26_test` on temporary local port 55445, upgraded via existing Alembic migrations to `c17d4a0f8b21`, with existing `DATABASE_URL`, `TEST_DATABASE_URL` and `MIGRATION_DATABASE_URL` set safely (values omitted):

```sh
uv --cache-dir backend/.uv-cache --directory backend run pytest -m postgres tests/integration/db/test_saved_version_service.py tests/integration/db/test_version_public_service.py tests/integration/db/test_pdf_export_service.py tests/integration/db/test_version_bindings.py
```

**15 passed**.

```sh
npm run backend:check
```

**318 passed**, 148 PostgreSQL/live-storage cases deselected by the service-free suite; zero skips. Formatting (158 files), Ruff, mypy (151 source files), and application import pass. This run was outside the sandbox to permit the existing Chromium PDF tests and local HTTP listener.

## Runtime contract evidence

- `backend/app/api/version_schemas.py`: create accepts only `expected_draft_revision`; restore accepts both `expected_draft_id` and `expected_draft_revision`. Version summary/detail retain immutable `source_draft_id` and `source_draft_revision`, schema/template/snapshot identity, public bindings and latest PDF summary.
- `backend/app/domain/version_service.py`: create resolves the active draft ID at request execution time; replay recovers the prior version's source ID. Restore delegates captured identity/revision checks and may replay an original restored draft that has subsequently changed.
- `backend/app/db/repositories.py`: restore creates a new active draft at revision 1. `create_report_version` globally reuses an existing same-report snapshot identity, even for a new key and another source draft. Version history is descending by version number and UUID, with opaque cursor boundaries.
- `backend/app/db/snapshots.py`: schema 1 has saved source/confirmation/metric/analysis/narrative/claim/limitation fields; schema 2 adds dataset/result-set/analysis bindings and charts. Exact metrics are strings, unavailable values/unit are null, and v2 chart references must resolve inside the snapshot. No historical live-data substitution is needed.
- `backend/app/domain/pdf_exports.py`: create is version/template/snapshot scoped; equivalent export intents reuse a logical export; retry uses captured input identity and attempt count, with scoped key replay checked before new-attempt state guards. Detail includes attempts and safe succeeded file metadata.
- `backend/app/api/pdf_downloads.py`: download is an authorized integrity-checked stream with application/pdf, length, safe attachment disposition, private no-store caching and explicit 409/503/integrity failures, not a download-URL envelope. Generated PDF settings have an existing maximum of 1 GiB; there is no frontend public runtime PDF-limit variable.

## Reproduction

`reproduce-version-create-cas.py` uses the existing real version/report services and confirmed-text fixture helpers against the validated isolated test target. All fixture operations are inside an outer transaction which is rolled back; no shared data or schema is modified. Run from the backend directory after exporting the isolated settings above:

```sh
PYTHONPATH=. .venv/bin/python ../openspec/changes/gh-26-build-version-history-and-pdf-export-interaction/reproduce-version-create-cas.py
```

The script verifies two separate observations:

1. Save version A; restore A to new active draft B at revision 1; fresh preflight reads B/1; a new create intent with expected revision 1 returns existing version A with source draft A/1. `source_identity_matches_captured` is false, `replayed` is false, and version count remains 1. The approved frontend source-ID acknowledgement rule would reject this otherwise successful runtime response.
2. Save a distinct snapshot with objective `Different saved objective`; restore it into draft B/1; preflight captures B/1. Another restore installs snapshot A in draft C/1 before POST /versions. The original expected revision 1 still succeeds and returns snapshot A with objective `Explain acquisition performance`, not the captured B content. `wrong_snapshot_returned` is true. This models the legal interleaving between separate browser HTTP requests; no simultaneous process scheduling is required to demonstrate the gap.

The initial probe expected a new version for a restored identical snapshot, but its assertion exposed existing content deduplication instead. The retained reproduction explicitly tests that actual deduplication behavior and the separate wrong-snapshot interleaving; it does not claim the first probe proved a new wrong version was committed.

## Why apply paused

Design decision 2/tasks 2.1 and 3.2 require matching the captured source draft ID/revision; the spec requires freezing an acknowledged exact draft, without silently retargeting competing work. A fresh GET before POST and validation after success cannot enforce that identity atomically when the request lacks it. Content deduplication also means returned immutable source provenance can legitimately differ from the requesting draft, which the current plan does not reconcile.

Task 1.1 explicitly says missing required production contracts need a separate reviewed backend change. The apply skill also requires pausing when implementation reveals a design issue. Do not silently drop the exact-identity guarantees or change production backend in this frontend stage. Recommended next step: propose a focused backend prerequisite that atomically checks expected active draft identity/revision and defines how successful content reuse is acknowledged, then align this change's frontend response rules with that reviewed contract. An alternative is an explicit revision of the frontend requirements to the existing weaker semantics, requiring user review of the guarantees being relaxed.

All standard prerequisite checks pass, but they do not cover these two interleavings/acknowledgement cases. No frontend implementation, browser journey, synchronization, Project/issue update, commit, push or archive was performed. The temporary database remains for investigation; its server was stopped after verification.

## Prerequisite resolved

The user subsequently authorized completion and implementation of
`fix-version-create-draft-identity`. Its `verification.md` records passing backend
checks and both reproduced failures as corrected regressions. GH-26 planning now
uses both expected draft fields and the durable created/reused receipt; task 1.1
is complete. The reproduction script above is historical pre-fix evidence and uses
the superseded public service signature. Run the named identity regression tests
in the prerequisite verification record against the corrected implementation.
