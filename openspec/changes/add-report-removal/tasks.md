## 1. Database availability marker

- [x] 1.1 Add nullable UTC `Report.removed_at` and an additive Alembic migration; verify upgrade retains existing rows as active and existing immutable/foreign-key constraints in isolated PostgreSQL migration tests.
- [x] 1.2 Guard downgrade when removed rows exist and verify empty/unused downgrade succeeds while used-feature downgrade fails transactionally without re-exposing reports.
- [x] 1.3 Add active-report repository lookup/list predicates and removal-only owner lookup under row lock; verify active/missing/foreign/removed cases and keyset pages with removals in PostgreSQL tests.

## 2. Backend command and availability enforcement

- [x] 2.1 Implement transactional removal in the report domain service with first-time timestamp, owner/report idempotency scope and active-job gate; verify same/fresh-key retries, rollback, unchanged retained contents and queued/running analysis/PDF rejection in `backend/tests/integration/db/test_report_removal.py`.
- [x] 2.2 Add Pydantic acknowledgement and authenticated CSRF-protected DELETE route, existing safe error envelopes/context and generated OpenAPI declarations; verify 200/401/403/404/409/422, malformed keys, receipt replay and foreign-owner non-disclosure in `backend/tests/contract/api/test_report_removal.py` and the existing OpenAPI suite.
- [x] 2.3 Apply active-report authorization to source/import/configuration/confirmation/dataset/metric routes and direct repository joins; verify removed-report child reads and writes return safe 404 without storage/content disclosure.
- [x] 2.4 Apply active-report checks to draft, analysis job/result, version/history/restore and export/download paths, including old idempotency receipts and report-create replays; verify every removed child family is denied while unaffected reports still work.
- [x] 2.5 Serialize report mutation and analysis/PDF admission, retry, worker claim/finalization and redelivery through consistent report-before-child lock ordering; verify PostgreSQL races yield either accepted active work blocking removal or removal blocking work, and removed-report redelivery invokes no providers/renderers.
- [x] 2.6 Recheck availability after storage verification before source/download response authorization; verify an in-flight read whose report was removed before final authorization is denied and no new object deletion API is introduced.
- [x] 2.7 Run focused removal/API/OpenAPI/worker tests, `npm run backend:check`, `npm run database:check`, and focused PostgreSQL removal/migration tests using guarded disposable `_test` settings; record results and complete this backend gate before frontend work.

## 3. Frontend confirmation and list updates

- [x] 3.1 Add typed DELETE transport with existing CSRF support, validated acknowledgement and caller-supplied idempotency key; verify correct method/headers/body absence, malformed response, errors and no automatic replay in `frontend/tests/reports-api.test.ts` or a focused removal transport module.
- [x] 3.2 Add a separate Remove report card button and accessible named modal with retention/no-restore explanation, Cancel initial focus, Escape/cancel, focus trap and pending announcements; verify keyboard/component tests send no mutation until explicit confirmation.
- [x] 3.3 Remove acknowledged reports from loaded and created-highlight state, filter stale list/highlight responses, handle focus/success/empty state and preserve unrelated reports; verify duplicate-click and out-of-order-read component tests.
- [x] 3.4 Handle active-job conflict, authentication/CSRF failure, ordinary errors and uncertain outcomes with visible explicit retry and an in-memory intent/key; verify lost-response retry, no false success from generic 404 and no mutation on login/reload.
- [x] 3.5 Run focused report-list/removal/API tests and `npm run frontend:check`; verify formatting, types, lint, build and existing listing behavior before browser integration.

## 4. Integrated verification and handoff

- [x] 4.1 Extend the maintained guarded PostgreSQL browser harness with removal scenarios; run Chromium checks for cancel, keyboard confirmation, successful removal/reload, empty list, foreign/removed direct links, historical PDF denial, active-job conflict and explicit uncertain-outcome retry without live providers. Verify originals and immutable snapshots remain stored using the validated test database.
- [x] 4.2 Document Remove report, retained data/no restore, active-job blockers, explicit retry and migration/rollback constraints in project/local-development docs; verify examples match runtime behavior and introduce no secret/default credential or new required environment variable.
- [x] 4.3 Run the existing create/import/confirm/analyze/edit/version/export/history browser journey after the focused removal journey against isolated PostgreSQL, plus `openspec validate add-report-removal --strict --json` and `git diff --check`; record exact outcomes and any unavailable checks, preserve unrelated user edits and leave deployment/commit actions outside this change.


## Verification — 2026-12-10

Used a disposable loopback PostgreSQL cluster and a separate `report_removal_test`
database, with `APP_ENV=test`, `AI_LOCAL_DISABLE_DOTENV=1`, distinct application/test
URLs, and `MIGRATION_DATABASE_URL` matching the guarded test target. No shared schema
or live provider was used.

- `npm run database:check`: passed (31 database unit, 70 integration, 10 storage,
  10 migration/catalog tests).
- `uv --cache-dir backend/.uv-cache --directory backend run pytest -q -m 'postgres and not storage_live'`:
  181 passed, 341 deselected.
- `uv --cache-dir backend/.uv-cache --directory backend run pytest -q tests/integration/db/test_report_removal.py tests/integration/db/test_report_removal_migration.py tests/contract/api/test_report_removal.py`:
  15 passed, including the final child API matrix and storage-read removal race.
- `npm run backend:check`: passed; formatting, lint, mypy, 339 non-PostgreSQL tests
  and application import. The sandbox denied Chromium/local HTTP operations on the
  first run; the full rerun outside the sandbox passed.
- `npm --prefix frontend test -- tests/report-removal.test.tsx tests/reports-api.test.ts tests/page.test.tsx`:
  32 passed.
- `npm run frontend:check`: passed; lint, TypeScript, all 357 component/transport
  tests and the production build.
- `npm --prefix frontend run test:browser -- report-removal.spec.ts`: 4 passed in
  Chromium (1440×1000 and 390×844). Verified Cancel/Escape, focus containment,
  explicit confirmation/retry, active work conflict, reload/empty state, removed and
  foreign links, historical PDF denial, and identical retained child-row hashes.
  Inspected `/tmp/report-removal-desktop.png` and `/tmp/report-removal-mobile.png`:
  readable layout, no clipping, overflow or framework error overlay.
- After removal verification,
  `npm --prefix frontend run test:browser -- report-editor.spec.ts version-history.spec.ts`:
  all 12 passed, including the full create/import/confirm/analyze/edit/version/PDF/
  history/restore journey, immutable PDF content, ownership, retries and pagination.
- After the browser harness extension,
  `uv --cache-dir backend/.uv-cache --directory backend run pytest -q tests/browser/test_editor_harness.py`:
  2 passed; frontend lint/types and backend formatting/lint also passed.
- `openspec validate add-report-removal --strict --json`: passed with no issues.
- `git diff --check`: passed.

Browser plugin was unavailable; used the maintained Playwright harness. Live OpenAI
and live object-storage suites were intentionally not run. Next.js-generated type
path changes were restored; no commit, deployment, archive or task synchronization
was performed. This change has no issue linkage requiring `ai:local --sync-task`.
