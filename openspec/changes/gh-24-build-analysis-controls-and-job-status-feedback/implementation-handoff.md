# Analysis controls and persisted status

## Scope and contracts

Implemented the approved frontend change without backend edits, new dependencies, migrations, required environment variables, or authentication-provider changes. Existing #13–#16 analysis services and #21–#23 report/import contracts were verified from runtime Pydantic schemas, generated OpenAPI contract tests and isolated PostgreSQL evidence before frontend implementation.

`ReportDetail` now retains typed active-draft ID/revision and nullable current dataset, metric-set and analysis-result IDs. Collection-summary parsing remains compatible. Existing detail fixtures were updated to match fields the backend already returned.

`frontend/lib/analysis-api.ts` centralizes same-origin create/list/detail/retry. It validates UUIDs, states, counters, timestamps, attempts, scope and result identity while tolerating additive fields. It discards optional narrative/provider payloads. Local allowlisted failure copy is used independently of public job retryability. Analysis-context errors do not change import error copy.

| Operation under `/api/v1` | Contract |
| --- | --- |
| GET `/reports/{reportId}` | Active draft and current input/result references |
| POST `/reports/{reportId}/analysis-jobs` | `{ expected_revision, dataset_id, metric_result_set_id }`, `Idempotency-Key`; persisted detail in 202 envelope |
| GET `/reports/{reportId}/analysis-jobs?limit=25&cursor=…` | Summaries plus `{ limit, has_more, next_cursor }` |
| GET `/reports/{reportId}/analysis-jobs/{jobId}` | Detail with captured dataset/metrics/draft/revision, attempts and result ID |
| POST `/reports/{reportId}/analysis-jobs/{jobId}/retry` | `{ expected_attempt_count }`, `Idempotency-Key`; same-job persisted detail in 202 envelope |

## Behavior and recovery

The server route wrapper at `/reports/{reportId}/analysis` hosts a client controller. Explicit Analysis links appear in import navigation and confirmed review feedback. Import copy describes confirmation separately from requesting analysis; revisits no longer assert that analysis has never started.

Entry, reload and refresh read report references, sequentially traverse history pages and candidate details, then recheck references. Recovery selects the first applicable job, not the newest list summary. Queued/running/failed matching checks dataset/metric/draft IDs and captured draft revision. Succeeded matching requires the attached result ID and matching dataset/metrics/draft, allowing a later narrative-only revision. Newest earlier feedback is labeled historical. Repeated cursors/IDs fail safely; one automatic restart handles a changed snapshot, with explicit refresh required if it remains unstable. Pending reports without an established job display reconciliation guidance.

Analyze requires confirmed current references, `analysis_ready`, complete recovery and no matching job/unresolved command. Retry analysis requires current failed input, public retryability and fewer than three attempts. Historical, non-retryable and exhausted jobs cannot enable Retry; unchanged-input policy cannot be bypassed through Analyze. The backend retains semantic-input authority.

Each mutation has an in-flight guard and frozen payload/key. An uncertain create/retry triggers read reconciliation: a matching logical create job or an advanced retry attempt resolves the operation, including already-terminal attempts from another tab. Otherwise Resend request reuses the exact command/key. Changed input blocks resend/new submissions until reconciliation resolves the old command or the owner explicitly leaves it. Conflicts do not silently rotate keys or automatically mutate again.

Polling self-schedules two seconds after the previous cycle settles. One serialized read queue, report/job generations, attempt counters and state ordering prevent overlaps and regressions. Hidden tabs pause; focus/visibility return recovers authoritative status. Terminal states, read errors, auth loss, navigation and unmount retire polling. Read failures retain last-known status and an explicit Refresh status action; they never fabricate a failed job. Auth/owner-safe missing responses clear protected view state and stop further automatic reads. Status updates do not replace report content or unrelated local input.

Controls use existing native/Tailwind conventions, visible focus, disabled explanations, safe live text and a focusable action-error summary. Routine polling does not take focus. No narrative editor, charts, versions or PDF behavior is introduced.

## Automated verification

| Gate | Result |
| --- | --- |
| Required backend contract files | 4 passed |
| Required isolated PostgreSQL prerequisite suites | 27 passed |
| Backend stage check | Passed: formatting, lint, mypy (148 files), tests and import |
| Backend non-live tests | 315 passed, 2 skipped, 148 deselected |
| Five focused frontend suites | 120 passed |
| Frontend stage check | Passed: lint, TypeScript, 180 tests across 11 files, production webpack build |
| Strict OpenSpec validation | Passed, zero issues |
| Proposal traceability | Exactly one v1 marker, every supplied identity field unchanged |
| Diff whitespace check | Passed |

The two existing PDF browser tests skip because Playwright-managed Chromium is absent. Browser acceptance instead uses the installed Chrome executable. No live OpenAI, real object-storage or additional browser engine was needed or run. Sandboxed backend pytest emits an existing non-fatal `mirakuru` process-enumeration cleanup warning after passing tests.

The exact PostgreSQL command in tasks initially yielded 24 passes and three missing-fixture errors due to collection/plugin discovery. Explicitly registering its existing fixture module through the Python module entry point resolved this without editing backend tests:

```sh
# Privately supply distinct application DATABASE_URL and guarded disposable
# TEST_DATABASE_URL/MIGRATION_DATABASE_URL, with APP_ENV=test.
uv --cache-dir backend/.uv-cache --directory backend run python -m pytest -p tests.integration.db.test_analysis_jobs -m postgres tests/integration/db/test_analysis_jobs.py tests/integration/db/test_analysis_job_service.py tests/integration/db/test_report_management_service.py
APP_ENV=test AI_LOCAL_DISABLE_DOTENV=1 npm run backend:check
npm --prefix frontend test -- tests/analysis-api.test.ts tests/report-analysis.test.tsx tests/reports-api.test.ts tests/report-import.test.tsx tests/import-review.test.tsx
npm run frontend:check
openspec validate gh-24-build-analysis-controls-and-job-status-feedback --strict --json
```

Tests cover all persisted remount states, blocked/no-job/inconsistent states, pagination beyond page one, historical success, narrative-only revision, recovery restarts, frozen create/retry/resend, competing retries, refusal/schema/stale/exhausted policy, polling non-overlap/regression/cleanup, hidden-tab/focus recovery, route switches, preserved sibling edits, safe errors and ownership loss. No checker rules were weakened.

## Authenticated browser evidence

Browser plugin was unavailable; the frontend-testing-debugging skill's permitted fallback used Python Playwright and installed `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`, headless, with reduced motion. Viewports: 1440×1000 and 390×844. App URL: `http://127.0.0.1:3024`; isolated backend: `http://127.0.0.1:8024`.

Temporary `/tmp/analysis-browser-server.py` uses the real FastAPI routes/domain services, PostgreSQL, an explicit test-principal dependency override and `FakeObjectStorage`. Its recorded test dispatcher avoids Redis/provider calls. Test-only `/__test` controls invoke real `execute_analysis` with a gated deterministic provider, allowing running-state reloads before completion or a sanitized timeout/refusal. These controls and the principal override exist only in this temporary harness, not production source. Existing disposable `marketing_reports_import_review_test` holds synthetic browser data; prerequisite integration tests use the separate `marketing_reports_import_review_final_test`. Credentials are loaded privately and the existing database isolation guard is applied.

Exact local procedure from the repository root, with those previously initialized disposable databases:

```sh
# Terminal 1: synthetic authenticated backend, fake storage/provider.
APP_ENV=test AI_LOCAL_DISABLE_DOTENV=1 backend/.venv/bin/python /tmp/analysis-browser-server.py
# Terminal 2: ordinary frontend with the existing API-origin setting.
NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8024 npm --prefix frontend run dev -- --hostname 127.0.0.1 --port 3024
# Terminal 3: deterministic real-browser acceptance.
backend/.venv/bin/python /tmp/analysis-browser-journey.py
```

The journey creates a report through the browser, uploads/maps/validates/confirms CSV and explicitly navigates to Analysis. It loses a committed create response and recovers one logical queued job without reposting. Queued, running, failed and completed states survive reload without job/attempt mutations. A deliberately failed poll leaves last-known status and keyboard Refresh recovers it. Changed objectives produce historical earlier success and a new-input Analyze option.

A second unchanged-input report fails retryably, reloads Failed, then keyboard Retry analysis loses its accepted response and recovers the same job with exactly one additional attempt, later completing. Another fixture aborts create before persistence and verifies identical key/payload Resend request. Separate refusal and exhausted fixtures prove disabled retry/create and the three-attempt ceiling. Foreign-owner and absent job reads share safe 404; switching to the real unauthenticated dependency returns 401 and clears the protected page.

| Fixture | Report / job | Observed counts |
| --- | --- | --- |
| Main | `ba7bfbfd-f248-4c93-b99f-dc97151ff452` / `af404f71-153e-4716-a33f-519d6837e579` | 1 job, 1 attempt through queued/running/completed reloads |
| Retry | `43b769bd-5fc4-4687-8688-3a43cedf9aff` / `12beb0dc-213e-4583-9972-50ff2b8b42f0` | 1 job/1 failed attempt → same job/2 attempts, completed |
| Resend | `debc4fac-7a14-461b-8690-4aec995ef49b` / `257d3c3a-9cad-4865-9c1d-e13238c9fcf2` | 0 jobs after aborted request → 1 job/1 attempt after identical-key resend |
| Refusal | `ab52211a-0f75-45d3-bd43-0ea8f988eccc` / `e6a9c536-16a8-4932-8eb8-65d55f26b0a9` | 1 failed job/1 attempt, non-retryable after reload |
| Exhausted | `2bffe6dc-bea9-43fe-9062-8b1ac2d364ab` / `03facd2c-0d8f-4ec4-8986-843ed68e4f1d` | Same failed job at 3 attempts; retry remains disabled after reload |

Keyboard Enter drives Analyze, Refresh, Resend and eligible Retry. Narrow layout has no horizontal document overflow. Screenshots were inspected for labels, focus, wrapping and contrast. Page identity/nonblank content, absence of framework overlays and all interactions passed. Unhandled page errors: zero. Console failures correspond to deliberately aborted requests, safe 404/401 exercises and the pre-existing missing favicon resource.

Durable observations are above; full transient results are `/tmp/analysis-browser-result.json`. Screenshot evidence is `/tmp/analysis-desktop.png` and `/tmp/analysis-mobile.png`. Temporary scripts/results/screenshots remain outside the repository. Test servers are stopped at handoff. No live provider/broker compatibility check or full edit/version/export/history journey was run; those remain owned by their backend/integrated stages.

## Planning boundary and next step

Task 6.2's proposal-only stop belongs to the original planning handoff. The user's explicit apply instruction supersedes that stop and authorizes this implementation. Original proposal/design/spec and the issue/Project/branch/base-commit traceability identity remain unchanged. No Project/issue synchronization, branch changes, commit, push, merge, deployment or archive was performed.

Before archive, run synchronization while this active change directory remains present:

```sh
npm run ai:local -- --sync-task --change gh-24-build-analysis-controls-and-job-status-feedback
```
