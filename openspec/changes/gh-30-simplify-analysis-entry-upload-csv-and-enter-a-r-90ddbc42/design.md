## Context

See proposal.md for motivation and specs/analysis-entry-intake/spec.md for the behavior contract. Inspection found working application code despite the stale foundation-only status paragraph in `project.md`:

- `frontend/app/page.tsx` renders `ReportListing`; login defaults to `/` with safe explicit return paths.
- Manual creation requires name, period and objectives. Reports and sources are ownership scoped; removal availability enforcement must continue to apply.
- `backend/app/domain/sources.py` preserves CSVs via bounded parsing, verified storage and persisted idempotency. Import review and confirmation services already save revisions, validate full data, persist canonical datasets and calculate deterministic metrics.
- `source_envelope.py`, `csv_import.py`, `normalization.py` and `normalized_preview.py` implement accepted formats, dimensions, measures, located errors and bounded evidence. Current browser mapping suggestions are local, editable, unconfirmed candidates.
- `ImportReview` already enforces warning acknowledgement, exact revision confirmation and save reconciliation. Analysis creation uses dataset, canonical identity, metrics and draft/objective revisions. `openspec/specs/` is empty; completed change deltas are the current behavioral references.

Repository delivery policy requires separate focused backend and frontend implementation changes. This issue-level planning package defines their concrete shared contract and acceptance coverage; it does not authorize a combined backend/frontend apply. See Migration Plan for the mandatory handoff gate.

## Goals / Non-Goals

**Goals:** Reduce required initial inputs while retaining the existing trusted processing and persisted confirmation boundaries. Reuse the report as the durable session, keep preflight free of persistence, and make all inference deterministic and inspectable.

**Non-Goals:** New session tables, placeholder periods, LLM parsing/mapping, live providers, implicit unit conversions, automatic AI submission, cross-reload command recovery and conversational turns. Backend preflight is advisory evidence, never an authorization token for confirmation.

## Decisions

### 1. Stateless preflight before durable report creation

Add `POST /api/v1/analysis-intake/preview`, authenticated and protected by the same unsafe-request Origin/CSRF controls as other POST routes. Multipart fields: exactly one `file`, `request` (1–2,000 Unicode characters and nonblank after whitespace checking), and optional strict JSON `options`. Reject duplicate/unknown fields. `options` accepts only unique ordinal `mappings`, supported `date_format`, and optional explicit `period` using existing schema constraints. With absent mappings derive suggestions; an explicitly supplied empty list means no mappings. Apply the existing objective contract by trimming only outer request whitespace on acceptance; preserve internal text unchanged and keep entered textarea text locally until submission. Use current CSV media/encoding/byte/record limits, bounded reading and spool cleanup on all paths.

Return HTTP 200 `{data: IntakePreview}` for parseable data even when clarification is required. `IntakePreview` includes:

- `status`: `needs_clarification` or `ready_for_review` (never confirmed).
- `file_checksum_sha256`, safe display filename, full record count, raw preview using existing bounds and ordinal/record conventions.
- `mappings`, `date_format`, `normalization_policy_version`, proposed `metadata` (name and optional period), and derivation provenance (`request_prefix`, `csv_date_extent` or `owner_period`).
- `questions`: stable code, safe message, nullable canonical field/ordinal/record index and action enum (`choose_mapping`, `choose_date_format`, `enter_period`, `replace_csv`). Mapping questions list candidate ordinals; date questions list existing supported formats. No original values in question messages.
- `validation`: full-data counts/issues and bounded normalized sample when mappings and period allow processing; otherwise null with explicit prerequisite questions. No fabricated clean counts when validation could not run. `ready_for_review` requires full validation with zero blocking errors; warnings are still reviewable and unconfirmed.

Use existing HTTP error envelope: 401 authentication; existing 403 Origin/CSRF failure; 413 limits; 415 media/encoding; 422 malformed envelope/options; 503 recoverable dependency failure; sanitized 500 otherwise. Header-only CSV is parseable but blocked with `empty_dataset`. Enforce the configured response-byte budget for the complete representation, not each subfield separately; overflow returns the existing safe validation-response-too-large failure without partial success. Preflight is non-persisting and therefore needs no idempotency key. No new environment variable or database migration.

Alternative: create a nullable-period report or a durable intake table before parsing. Rejected because report constraints and consumers require valid periods, and a new durable session/storage lifecycle is unnecessary for Issue 30. Preflight bytes live only in bounded temporary storage until cleanup; the browser retains the original File, and the existing source upload later preserves the exact bytes durably.

### 2. Conservative deterministic inference

Use all records, not preview samples. Normalize header matching only by trim and case folding; recognize the seven canonical field names already supported. Map only a unique ordinal to a unique field. Duplicate headers, missing required mappings and unknown aliases yield questions. No heuristic alias dictionary or LLM inference in this increment. User-selected ordinal mappings override suggestions.

Derive a non-empty report name from the first 200 characters of the request, trimming only the display name. Preserve the entire accepted request as the initial objective; validate rather than truncate if it exceeds objective limits. Derive the period using valid dates from every mapped row under ISO or an owner-selected supported explicit format. Use the existing date normalizer with the representable calendar bounds for date extent discovery, then run `process_csv` against the final proposed period. Any invalid/missing date prevents automatic extent derivation. An owner-entered period still requires every row to pass date/period validation; it cannot repair a missing date column. No request-language date extraction, browser-locale parsing, current-date fallback or filename date inference.

Transform existing validation issues into actionable questions without changing their severity or inclusion policy. Ambiguous numeric units require selecting the right raw column or replacement CSV; do not add a conversion policy. Required dimensions remain date, campaign_name and currency; at least one measure remains required. Unknown columns warn; mapped blanks error; absent measures remain absent; duplicate rows remain included; currency partitions remain separate.

Alternative: derive metadata and normalize data in React. Rejected because pandas, validation and canonical semantics belong in the backend processing layer. Keep new helpers within processing and a small domain orchestration service; routes authenticate, validate and serialize.

### 3. Reuse the report UUID and existing mutations

After inspection and resolution, an explicit **Continue to data review** action creates the report with derived metadata and `[request]` as objectives, then uploads the same File, saves the selected configuration with `expected_revision: 0`, and requests persisted validation. Use existing APIs and public runtime Pydantic schemas exactly; do not replace their revision fields with preflight identities. Keep report/source IDs and each completed step in component state. Source checksum must match preflight before accepting prepared evidence; mismatch invalidates it.

Persisted review shows metadata, mappings, normalization, normalized samples and warnings through existing import controls. Preflight evidence is replaced by authoritative saved validation. The owner then explicitly confirms the current revision with warning IDs. The initial Analyze action never confirms anything. Confirmation commits the dataset/metric set through `ImportConfirmationServices`; only afterwards expose **Continue to analysis**, which opens `/reports/{reportId}/analysis`. Existing explicit start/retry controls govern AI jobs.

The exact request is already persisted in draft objectives and is captured through the existing objective revision, analysis input and version snapshot. No parallel request table or new job payload is needed. This is the Issue 2 handoff contract:

| Field | Authoritative source |
|---|---|
| session_id / report_id | Same report UUID from report detail |
| request | Initial objective text; subsequent objective edits use existing revision rules |
| source_id / checksum | Current source detail |
| dataset_id / canonical_data_identity | Confirmed import and current dataset read |
| metric_result_set_id | Current report/dataset metrics |
| objectives_revision | Current active draft/objectives |
| active_draft_id / revision | Current report detail |
| job IDs and states | Existing persisted owner-scoped analysis-job reads |

Consumers reauthorize and reread current identities; route parameters or preflight status never grant access or imply freshness. Existing analysis provenance snapshots supply the durable analysis request; this change adds no conversation API or history list.

### 4. Explicit browser state and recovery

Compose a focused intake Client Component into the home; keep existing listing/manual links secondary and preserve login return paths. Put preflight and orchestration adapters alongside `frontend/lib/*-api.ts`, sharing existing API/error/CSRF handling. Reuse source limits and import review components. Limit edits to relevant components rather than redesigning the site.

States: idle, preflighting, needs clarification, review-ready, creating report, uploading, saving mapping, validating persisted data, awaiting confirmation, confirmed, failed/uncertain. Capture a local edit generation for asynchronous results; edits immediately invalidate prior evidence. No background write on rendering, reload, polling or sign-in.

Use separate stable keys for report creation and upload, with existing confirmation keys later. Preserve original command payloads and completed step IDs; retry the failed/uncertain step with its original key. Read and reconcile saved configuration after uncertain save before a new expected-revision write. After durable work begins lock input controls; offer explicit restart for new input, explain the existing partial report remains accessible, and require a deliberate new intent/key. No auto removal/cleanup of partial reports. Reload may lose File and in-memory keys: do not resume writes automatically; direct owners to the existing report/import path if its identity is known. Complete recovery remains Issue 3.

## Risks / Trade-offs

- [Preflight and persisted validation duplicate parsing/upload] → Existing limits bound cost; do not add persistence merely to optimize this first entry path.
- [Canonical-header recognition misses common synonyms] → Explicit ordinal questions preserve correctness; broader aliases can be a separate reviewed extension.
- [CSV data contradicts the request's claimed period] → Derive from actual dates, label provenance and allow explicit correction; do not pretend to interpret arbitrary natural-language claims.
- [Later-step failure leaves a partial report] → Retain IDs and command keys locally, link to that report and retry only the failed step; no implicit duplicate creation.
- [Issue wording suggests immediate automatic analysis] → Button helper text explains review first. Explicit mapping/normalization confirmation is required by AGENTS.md.
- [Source previews contain executable-looking text] → Render inert text; maintain export formula protections, field redaction, authorized access and response budgets.

## Migration Plan

This planning change is the issue-level contract. Before implementation, derive separately reviewed focused changes with this exact scope: (1) backend preflight API/processing and contract tests, then (2) frontend intake/orchestration and browser verification against the stabilized backend. This honors `project.md`'s prohibition on combining backend and frontend implementation in one change. No stage work or further change creation is authorized by the current planning-only request. These follow-up boundaries are explicit delivery prerequisites, not unresolved product decisions.

No database migration or backfill is necessary. Deploy backend first, preserving all existing routes. Enable the new home only once its contract passes. Rollback the home composition to report listing/manual creation; the additive preflight can remain or be removed after clients stop using it. Existing reports, datasets, jobs, versions and PDFs require no rollback. Update `project.md` journey/status and `docs/local-development.md` with the new route, request limit, confirmation boundary and verification commands in the appropriate focused change.

## Required Verification

Tests must use deterministic storage/AI fakes; live providers remain opt-in. New named suites below are implementation deliverables, not claims of current existence. All eight acceptance criteria in proposal.md map to the scenarios in the delta spec and these checks:

| Acceptance coverage | Required evidence |
|---|---|
| Start after login; derived name/period | Component tests plus authenticated browser happy path, one report/source |
| Clear CSV becomes validated dataset | Preflight unit/contract tests, persisted PostgreSQL integration through explicit confirmation, browser continuation |
| Ambiguous mappings and blocking errors | Duplicate/unknown headers, slash dates, unsupported units, missing required fields and errors outside preview; no metric/job writes |
| Missing values | Mapped blank rejects, absent measure produces unavailable KPI, zero remains genuine zero, mixed currency retains partitions |
| Malformed files | Byte/record limits, content type, encoding, invalid quotes, header-only data, response overflow, temporary cleanup |
| Authentication and ownership | Preflight auth/CSRF, owner/foreign/removed resource cases on every persisted step; no provider/object-key disclosure |
| Relevant intake checks | Narrow suites below, stage checks, browser regression including existing editor/version history |

From repository root, use the existing uv cache conventions:

1. `uv --cache-dir backend/.uv-cache --directory backend run pytest tests/unit/processing/test_analysis_intake.py tests/contract/api/test_analysis_intake_routes.py tests/unit/processing/test_csv_import.py tests/unit/processing/test_normalization.py tests/unit/processing/test_kpi_calculation.py`
2. `uv --cache-dir backend/.uv-cache --directory backend run pytest -m postgres tests/integration/db/test_analysis_intake_flow.py tests/integration/db/test_import_review_service.py tests/integration/processing/test_confirmed_import.py`
3. `npm run backend:check`
4. `npm --prefix frontend test -- tests/analysis-intake.test.tsx tests/analysis-intake-api.test.ts tests/import-review.test.tsx tests/report-analysis.test.tsx`
5. `npm run frontend:check`
6. `npm --prefix frontend run test:browser -- --config playwright.auth.config.ts` and `npm --prefix frontend run test:browser` after adding intake coverage to the authenticated harness and retaining existing workflow tests.
7. `openspec validate gh-30-simplify-analysis-entry-upload-csv-and-enter-a-r-90ddbc42 --strict --json`

Backend checks require `APP_ENV=test`; PostgreSQL checks also require isolated approved `DATABASE_URL`, `TEST_DATABASE_URL` and `MIGRATION_DATABASE_URL` per existing safety guards, with existing migrations applied. Use `AI_LOCAL_DISABLE_DOTENV=1` for explicit test environments. Browser auth tests use `backend/tests/browser/auth_server.py`; extend that deterministic harness for the intake route and journey. Cover desktop/narrow keyboard flow, focus, announcements and reduced motion. Include lost create/upload/confirmation responses, save conflicts, duplicate clicks, input generation changes and explicit sign-in recovery. Run narrow suites before each stage suite; report skipped checks as blockers, not passing evidence. No application tests run during this planning-only workflow.
