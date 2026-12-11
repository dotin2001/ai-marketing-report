## Context

See proposal.md and the parent contract `../gh-30-simplify-analysis-entry-upload-csv-and-enter-a-r-90ddbc42/`, especially design Decisions 1–2 and tasks 2.1–2.8. This is their focused backend delivery, not an alternative issue contract.

Inspected code: `processing/source_envelope.py` already parses strict CSV/UTF-8/BOM under byte/record bounds and emits ordinal-based bounded raw previews. `csv_import.py` validates full records with located safe issues and canonical row candidates; `normalization.py` provides the versioned date/numeric/currency policies. `normalized_preview.py` formats candidate rows without float conversion. `api/source_schemas.py` supplies reusable mapping/date/preview types, but persisted validation models include UUID/revision identities that stateless preflight must not fabricate. `api/sources.py` demonstrates authenticated bounded multipart intake and safe errors. `api/dependencies.py` authenticates unsafe requests through session Origin/CSRF checks. `main.py` registers routers and services. Existing import review/confirmation services own persisted validation, exact warning acknowledgement and metric commitment.

## Goals / Non-Goals

**Goals:** Expose a deterministic unconfirmed preflight compatible with the parent's frontend handoff; prove it has no persistence effects; verify existing continuation against PostgreSQL before frontend planning/delivery.

**Non-Goals:** Frontend changes, migrations, durable intake sessions, new secrets/configuration, background work, provider requests, KPI calculation during preflight, new arithmetic/conversion policies, browser recovery or conversational analysis. Do not modify parent acceptance criteria or mark them satisfied from planning.

## Decisions

### 1. Strict API envelope and a small stateless service

Add `api/analysis_intake_schemas.py` and `api/analysis_intake.py`, with a small `domain/analysis_intake.py` orchestration service and `processing/analysis_intake.py` helpers. Keep routes responsible for authentication, multipart/options validation, bounded reads, cleanup and serialization. Keep deterministic data interpretation in processing. Register the additive router/service in `main.py`; the service needs existing Settings, not database/storage/broker clients.

Multipart is exactly `file`, `request`, optional `options`. Validate the raw request's Unicode-character bound and nonblank status; trim only its outer whitespace on acceptance. Options are strict and reject duplicate/unknown fields and noninteger/duplicate/invalid mappings. Reuse `ColumnMapping`, supported date format literals and report period rules. Distinguish missing mappings from `[]`. Bound the complete multipart stream with allowance for the bounded request/options and transport metadata; separately enforce exact file bounds. Close all parsed uploads in a finalization path, including invalid envelope and downstream failures; use parser cleanup on parse failure. Do not duplicate the existing upload route's early-close-only pattern without testing all failure paths.

Alternative: reuse the persisted source endpoint as preflight. Rejected: it requires a report with valid dates and persists input, defeating the approved stateless boundary.

### 2. Canonical headers and full-record date discovery

Use only trim/casefold matching against existing `FIELDS`; propose mappings only when a canonical field has one candidate ordinal. Retain ambiguous candidate ordinals in questions. Supplied mappings replace suggestions, including explicit empty lists. Required dimensions and at least one measure come from existing processing constants.

Derive the name from the first 200 characters of accepted request, trimming the display name only; preserve full accepted text as the future objective. Discover date extent by invoking existing date normalization over every mapped date using representable calendar bounds. Any missing/invalid/ambiguous date prevents automatic extent. With an owner period, use its dates and `owner_period` provenance, but still validate every row. Once mapping/period prerequisites are resolved invoke `process_csv` with the final period. No guessed dates, aliases, locale parsing or silently selected duplicate heading.

Alternative: use preview dates or derive metadata in the browser. Rejected: preview may omit invalid/extreme dates and the processing boundary belongs in Python.

### 3. Explicit preflight models and one final response budget

`IntakePreview` contains `status`, `file_checksum_sha256`, `display_filename`, `total_records`, `raw_preview`, `mappings`, `date_format`, `normalization_policy_version`, `metadata`, `questions`, and nullable `validation`. Metadata contains `name`, nullable `period` and derivation provenance for request prefix and CSV extent/owner period. Expose the complete accepted request so the subsequent client can preserve the objective exactly. Reuse existing safe filename normalization and checksum of original bytes.

Preflight question models contain stable code/message, nullable canonical field/source ordinal/source record, correction action, candidate ordinals and supported formats as appropriate. Use safe existing issue messages and preserve severity/location/related-record provenance. Invalid spend/count units lead to replacement CSV or correct mapping, not conversion.

Preflight validation is its own strict model, with total/accepted/rejected counts, explanatory row-count semantics, error/warning counts, blocking state, safe issues and nullable normalized sample. It has no persisted UUIDs, confirmation capability or canonical identity. Align accepted/rejected semantics with persisted review; do not present valid sample rows as accepted committed data. Missing prerequisites yield `validation: null` with questions. Header-only CSV always supplies `empty_dataset`. Review-ready requires full validation with zero errors; warnings remain unacknowledged for later persisted review.

Use existing raw/normalized preview helpers with row/cell limits, preserving exact numeric text, absent fields and truncation. Finally measure the entire serialized response envelope against `source_preview_max_response_bytes`. Oversized evidence fails with existing `validation_response_too_large`; never drop issues to fit. Subpreview failures must map to this safe representation failure where applicable, not imply clean validation. No changes to persisted preview behavior are required.

Alternative: serialize existing `ImportValidationDetail`. Rejected: it would invent report/configuration/validation identities and could be confused with confirmation evidence.

### 4. Security and compatibility evidence

Use existing APIError handling and authentication dependency. Document actual runtime OpenAPI multipart fields, JSON options and successful/error envelopes. Contract tests exercise real routing with deterministic clients, spies forbidding persistence/storage/job calls, authentication/CSRF failures, stream limits, parser cleanup and full-response overflow. Return 503 only for applicable recoverable dependency failure; unexpected failures remain sanitized 500. No source data in errors/logs.

Add PostgreSQL integration that preflights, calls existing report/source/configuration/validation/confirmation services using deterministic fake storage, and proves unchanged checksum/full objective, one report/session, no metrics before explicit confirmation, exact revisions/all warning UUIDs and returned dataset/metric identities. Include owner/foreign/removed access and stale confirmation. Verify request preservation and missing-value KPI behavior after confirmation without calculating KPIs during preflight. Existing idempotency checks remain applicable to later mutations; the new endpoint itself needs no key.

Alternative: verify only a mocked client flow. Rejected: it cannot prove PostgreSQL ownership, revision and confirmation invariants.

## Risks / Trade-offs

- [Two uploads/parses before confirmation] → Existing bounds limit cost; browser later uploads unchanged original bytes. No durable preflight optimization in this stage.
- [Canonical-only headings require more questions] → Explicit ordinal overrides preserve correctness; aliases are outside the reviewed contract.
- [Questions/issues overwhelm the byte budget] → Fail safely with the existing overflow error rather than hiding errors.
- [Multipart spooling survives invalid form] → Tests track cleanup on parse, envelope, processing and serialization failures.
- [Stale foundation text in project.md] → Backend docs describe this additive API; the dependent frontend change owns the approved journey/status update.

## Migration Plan

No migration/backfill. Deploy the additive backend endpoint without changing existing routes. Verify the narrow suite, isolated PostgreSQL suite and backend stage checks before preparing the dependent frontend implementation change. Rollback can remove the unused endpoint; report/source/history data needs no change. Preserve the parent's task 1.2 as incomplete until both focused changes are reviewed and validated in order.

## Required Verification

From repository root; deterministic fakes only. For PostgreSQL, use the repository's safety-validated isolated `_test` database and `APP_ENV=test`/`TEST_DATABASE_URL` setup described in local-development documentation; never point these fixtures at shared application data.

1. `uv --cache-dir backend/.uv-cache --directory backend run pytest tests/unit/processing/test_analysis_intake.py tests/contract/api/test_analysis_intake_routes.py tests/unit/processing/test_csv_import.py tests/unit/processing/test_normalization.py tests/unit/processing/test_kpi_calculation.py`
2. `uv --cache-dir backend/.uv-cache --directory backend run pytest -m postgres tests/integration/db/test_analysis_intake_flow.py tests/integration/db/test_import_review_service.py tests/integration/processing/test_confirmed_import.py`
3. `npm run backend:check`
4. `openspec validate gh-30-backend-analysis-intake-preflight --strict --json`
5. `openspec validate gh-30-simplify-analysis-entry-upload-csv-and-enter-a-r-90ddbc42 --strict --json`

Record exact results and unrun checks before backend handoff. Parent acceptance coverage: this stage supplies backend evidence for derived metadata, validated dataset through explicit confirmation, ambiguity/errors, missing values, malformed files and ownership. Post-login UI, local retry orchestration and browser accessibility/regressions remain pending in the dependent frontend change. No backend planning or passing schema validation is evidence of issue-wide completion.
