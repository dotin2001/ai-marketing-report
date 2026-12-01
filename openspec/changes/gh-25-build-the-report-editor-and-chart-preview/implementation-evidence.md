# Apply evidence — 2026-12-01

## Backend contract review (task 1.1)

- `backend/app/api/report_schemas.py`: `DraftDetail` includes narrative, limitations, claims, charts, revision and current metric/analysis references. `UpdateDraftRequest` requires a positive expected revision and a supplied non-null collection; empty lists clear collections. Editor requests will omit objectives.
- `backend/app/domain/reports.py`, `ReportServices.update_draft`: verifies unchanged content for supplied existing IDs; changed/new items omit IDs. Omitted collections remain unchanged. Revision checks, ownership and reference validation precede atomic replacement. PATCH does not provide idempotency replay (`backend/app/api/reports.py`).
- `backend/app/api/dataset_schemas.py`: available metrics expose exact-string value/unit; unavailable variants expose reason/supporting field without numeric value. `MetricsEnvelope` contains `data` and `result_set_id`. `backend/app/api/datasets.py` accepts an unfiltered read; scope filters accept report/campaign only.
- `backend/app/api/analysis_job_schemas.py` and `backend/app/domain/analysis_jobs.py`: detail exposes captured draft/dataset/metric identity, attached result ID, five section arrays, classifications and public model/prompt/request provenance. Existing `frontend/lib/analysis-recovery.ts` matches attached successful results without requiring the original draft revision after narrative-only edits.
- The contract suites below passed, including runtime OpenAPI assertions. PostgreSQL report-management, chart, dataset/metric and analysis-job repository tests passed, covering collection omission/clearing, ID retention/replacement, save/reopen, ownership, atomic conflicts, current chart references and retained immutable analysis provenance.

## Commands and observed results (task 1.2 remains incomplete)

Use Node 22.23.2 from the installed NVM path for npm/OpenSpec; the default login-shell Node 18 cannot execute the installed OpenSpec CLI.

The first contract invocation failed during Settings construction because local dotenv content contains migration/test variables. Subsequent service-free checks used the existing documented isolation settings `APP_ENV=test AI_LOCAL_DISABLE_DOTENV=1`; no configuration or test files were changed.

```sh
APP_ENV=test AI_LOCAL_DISABLE_DOTENV=1 uv --cache-dir backend/.uv-cache --directory backend run pytest tests/contract/api/test_reports_and_drafts.py tests/contract/api/test_datasets_and_metrics.py tests/contract/api/test_analysis_jobs.py
```

Result: **6 passed**. An ignored pytest-postgresql/mirakuru exit cleanup callback encountered sandbox process-enumeration restrictions after the successful run.

```sh
APP_ENV=test AI_LOCAL_DISABLE_DOTENV=1 PATH=/Users/macbookpro/.nvm/versions/node/v22.23.2/bin:$PATH npm run backend:check
```

Result: formatting (155 files), Ruff, mypy (148 source files), application import passed; **315 tests passed, 2 skipped, 148 deselected**. Skips are existing opt-in PDF browser cases because Playwright Chromium is absent. The same ignored plugin cleanup restriction appeared after pytest.

An isolated temporary PostgreSQL 18.6 cluster was initialized under `/tmp/mkt-gh25-pg` with UTF-8, local port 55445, and a separate database `mkt_gh25_test`. Existing Alembic migrations upgraded it to `c17d4a0f8b21`. The test environment used `APP_ENV=test`, `AI_LOCAL_DISABLE_DOTENV=1`, `DATABASE_URL`, `TEST_DATABASE_URL`, and `MIGRATION_DATABASE_URL`; the application comparison target differed from the test database. No shared database or product schema was manually modified.

With those variables set (values omitted):

```sh
uv --cache-dir backend/.uv-cache --directory backend run pytest -m postgres tests/integration/db/test_report_management_service.py tests/integration/db/test_draft_charts.py tests/integration/db/test_datasets_and_metrics.py tests/integration/db/test_analysis_jobs.py tests/integration/db/test_analysis_job_service.py
```

Result: **33 passed, 3 setup errors**. All three tests in `test_analysis_job_service.py` request the unavailable `concurrent_engine` fixture. It is defined in sibling module `test_analysis_jobs.py`, not the shared `conftest.py`, and is not imported/registered for the service tests. This is a pre-existing test wiring blocker, not evidence of a missing runtime contract.

## Initial pause (resolved by subsequent authorization)

Task 1.1 complete; task 1.2 remains unchecked. No frontend implementation, browser tests, frontend stage checks, task synchronization, GitHub updates, branch changes, commits, pushes or archival were performed. The existing untracked change directory was preserved. Apply paused under the skill's error/blocker guardrail pending direction on the prerequisite fixture repair. The temporary PostgreSQL server was stopped after verification; its isolated data directory remains for a subsequent run.

## Resumed apply

User authorized repairing the prerequisite fixture and continuing. Moved `concurrent_engine` from `test_analysis_jobs.py` into `tests/integration/db/conftest.py` and removed sibling-module plugin registration from `test_analysis_job_service.py`. The exact PostgreSQL prerequisite suite now passes **36/36** against the same isolated cluster. The backend check rerun passes Ruff formatting/lint, mypy, import and **315 tests**, retaining the two pre-existing optional PDF browser skips.

Focused frontend command from task 6.1 passes **150 tests in seven files** at the initial implementation checkpoint. Pure preview/state tests cover exact scaling, compatibility, serialization, command capture, next-revision reconciliation and later edits. Further browser/coverage verification is in progress.

## Implementation and acceptance coverage

- `frontend/lib/editor-api.ts`: editor-only public parsing and whitelisted PATCH, independent panel failures, paginated attached-result matching, parent/dataset/result-set checks, bounded final recheck/restart and caller generation guards. Draft references can retain historical bindings after a new import; current metric display uses reconciled report/dataset identities. Attached AI additionally requires matching report/draft attachment. This observed backend distinction is handled by the frontend without changing runtime contracts.
- `frontend/lib/editor-state.ts`: normalized collections, stable local keys, complete changed-collection replacement, unchanged item IDs, no IDs for replacement items, frozen expected-revision commands, later-edit preservation, exact next-revision uncertain-response reconciliation. Python-compatible Unicode whitespace/code-point length handling; no browser-storage persistence.
- `frontend/lib/chart-preview.ts`: stored metric references in declared order, compatibility guards and bounded decimal-string/BigInt presentation scaling. Exact values are retained for display; absent/unavailable/incompatible/all-zero/unsafe series use explained tables.
- `frontend/app/reports/[reportId]/edit/`: server wrapper/keyed controller, grouped read-only KPI details, all five AI reference sections and explicit per-item copies, narrative/limitation/claim/chart editors, status, conflict review, uncertain-save recovery, guarded exits, visibility-aware polling and authorization clearing. Analysis now links to the editor independently of analysis success. New chart references must be current; unchanged historical charts can remain omitted on narrative-only saves.
- Opt-in Playwright harness is entirely under backend/frontend test directories. It overrides the existing principal dependency in the test process, uses real PostgreSQL-backed services/routes and real analysis execution with a deterministic runner, and supplies fake object storage. No production authentication change, provider call, schema migration or runtime environment variable was introduced.

| Acceptance/scenario area | Maintained evidence |
| --- | --- |
| Display KPIs; zero/exact decimal/unavailable/currency/provenance | editor API tests, chart preview tests, editor component fixtures and browser mixed-currency case |
| Chart presentation/reference limits/fallbacks/order | chart preview tests, editor-state validation, editor chart-control tests and browser stale/mixed-currency case |
| Five immutable AI sections and explicit labeled copying | editor API/component tests and browser create/import/analyze/edit/save/reopen |
| Edit/save/dirty/reopen without versions or provenance mutation | editor-state/component tests; browser real-commit count/revision/metric/AI assertions |
| Optimistic conflicts and explicit review | PostgreSQL service tests; component conflict test; competing-browser-editor case |
| Lost/malformed response and typing during save | state reconciliation tests, controlled-promise component tests, browser real commit with dropped PATCH response |
| Refresh/poll/hidden/focus/unmount/route switch | deferred API tests and component polling/generation/selection tests; browser refresh while dirty |
| Ownership and safe error content | API/component auth/error tests, PostgreSQL tests, two-owner/anonymous browser sessions |
| Unsaved exits and no browser draft storage | component unload/dialog/storage tests and browser stay/discard flow |
| Keyboard/responsive/reduced motion | component focus/error tests; maintained desktop/narrow browser actions and screenshot inspection |

Focused command from task 6.1 now passes **156 tests in seven files**. Full `npm run frontend:check` passes lint (zero warnings), TypeScript, **257 tests in 15 files**, and production build including the editor route. Backend check after adding the harness passes formatting (158 files), Ruff, mypy (151 source files), **318 tests**, and application import with **no skips**. Installing Chromium enabled the earlier two PDF tests; the final backend run was outside the sandbox because they require browser execution and an HTTP listener. No live provider/storage test was enabled.

The browser suite completed its initial five scenarios successfully. The main journey asserted revision **1 → 2**, version/export counts **0 → 0**, source count **1 → 1**, analysis-result count **1 → 1**, identical metric JSON and identical attached AI detail/provenance. Observed fixture report: `0ec74dfa-4019-44f4-8c6c-62cde35bc9d5`; draft: `8d0d198b-7c6e-4152-9ea5-7cb997f7aab8`. These are isolated test fixtures only. A final run adds narrow keyboard copy/edit/chart/save/navigation and scroll checks after screenshot review found overly compressed mobile tables; table overflow was repaired with a minimum table width inside the scoped scroll container.

## Exact verification procedure

Use the repository's Node 22 path. For backend service-free checks set `APP_ENV=test AI_LOCAL_DISABLE_DOTENV=1`. For PostgreSQL/browser checks also export the existing `DATABASE_URL`, `TEST_DATABASE_URL`, and `MIGRATION_DATABASE_URL`, satisfying the isolated target rules in `docs/local-development.md`. Values are intentionally omitted from this handoff. The temporary cluster uses port 55445, UTF-8, PostgreSQL 18.6, and database `mkt_gh25_test`.

```sh
uv --cache-dir backend/.uv-cache --directory backend run pytest tests/contract/api/test_reports_and_drafts.py tests/contract/api/test_datasets_and_metrics.py tests/contract/api/test_analysis_jobs.py
uv --cache-dir backend/.uv-cache --directory backend run pytest -m postgres tests/integration/db/test_report_management_service.py tests/integration/db/test_draft_charts.py tests/integration/db/test_datasets_and_metrics.py tests/integration/db/test_analysis_jobs.py tests/integration/db/test_analysis_job_service.py
npm run backend:check
npm --prefix frontend test -- tests/editor-api.test.ts tests/editor-state.test.ts tests/chart-preview.test.ts tests/report-editor.test.tsx tests/reports-api.test.ts tests/analysis-api.test.ts tests/report-analysis.test.tsx
npm run frontend:check
npm --prefix frontend exec -- playwright install chromium
npm --prefix frontend run test:browser -- tests/browser/report-editor.spec.ts
openspec validate gh-25-build-the-report-editor-and-chart-preview --strict --json
openspec status --change gh-25-build-the-report-editor-and-chart-preview
git diff --check
```

Browser verification uses `http://127.0.0.1:3025` and a fixture backend at `http://127.0.0.1:8025`, desktop 1440×1000 and narrow 390×844 with reduced motion. Browser plugin was unavailable, so regular Playwright was used as required by the testing skill fallback. Screenshot artifacts are `/tmp/mkt-gh25-editor-desktop.png` and `/tmp/mkt-gh25-editor-narrow.png`; they are not committed. Playwright starts and tears down both services and refuses existing-server reuse. `tests/browser/test_editor_harness.py` verifies fail-closed settings before any destructive test setup.

Strict OpenSpec validation passes with **zero issues**; status confirms all four planning artifacts. The original GH-25 task JSON was recovered from its recorded proposal-run output (the transient task file had been removed). `scripts/ai-local/traceability.mjs` parsed exactly one v1 marker matching every original identity field, and the proposal retains the exact original issue acceptance body. Its issue comment only says “Frontend workflow” and adds no acceptance clause. The initial working tree contained only the untracked planning change directory, preserving the planning-only boundary before separately authorized apply. Task 7.2's proposal-handoff restriction was phase-specific; the explicit apply request and subsequent fixture-repair authorization control this implementation phase.

Supported limitations are documented in `docs/local-development.md`: browser-controlled back/close/forced reload cannot guarantee prompts/recovery; browser storage is not a backup. Version/export/history UI and the later full seven-step journey remain outside this change. No task synchronization, Project/issue update, branch change, commit, push, merge, deployment or archive is part of apply.

## Final browser checkpoint

The exact full browser command passes **6/6 scenarios**, including the expanded narrow keyboard flow. The additional terminal-status guard has **4 dedicated API regression cases** (queued/running/failed without output; a newer failed attempt with a prior attached result). The final focused frontend command passes **160/160 tests**. After that guard, the main browser journey and stale/mixed-currency scenario were rerun with `npm --prefix frontend run test:browser -- tests/browser/report-editor.spec.ts --grep 'create/import|stale'`: **2/2 passed**. No runtime code changed after these checks.

The final browser report is `daa06b8e-d6d9-472b-8c78-7552966edb6a`, draft `d3d6a816-5141-4594-9b48-d0108fd1baeb`. Again revision **1 → 2**, unchanged counts `{versions: 0, exports: 0, sources: 1, analysis_results: 1}`, unchanged exact metric envelope and attached AI detail. The six-case full run's main fixture was `53dd1ce6-f7b1-456c-9246-fca91e42e867` with the same count/revision assertions.

Desktop/narrow screenshots were inspected. The narrow table compression was fixed by scoped horizontal scrolling; the maintained test verifies actual keyboard scrolling while document width stays within the viewport. Native dialog focus moves to Stay, returns to the exit link after cancellation, and keyboard discard navigates. Reduced-motion media preference is verified. The main journey asserts a nonblank editor, correct route, no Next error overlay and no relevant browser console/page errors. Screenshot viewport crops for review are also available at `/tmp/mkt-gh25-editor-desktop-viewport.png` and `/tmp/mkt-gh25-editor-narrow-viewport.png` (original full-page screenshots remain unchanged).

Earlier transient failures were resolved: local dotenv test settings, sibling fixture registration, outdated existing-flow locators, stale draft-binding assumptions, a test that confused Next dev tools with an error overlay, and competing-editor test timing against focus refresh. The competing-editor case now asserts an actual HTTP 409, verifies the saved winner is unchanged, explicitly refreshes the second dirty editor, and performs narrow keyboard review/reapply followed by a separate save. No required browser case is skipped or left failing. Live providers, other browser engines and later version/export/history UI were not run; they are outside this stage. Playwright tore down both app services, and the temporary PostgreSQL server was stopped. No synchronization or archive was run.

## Final handoff

Final `npm run frontend:check` completed successfully after the status guard: **261 tests in 15 files**, zero lint warnings, clean TypeScript and successful production build. `next-env.d.ts` returned to its existing production-generated paths. Next dev generated `frontend/AGENTS.md`; its installed-version documentation instructions were read and the relevant local Server/Client Component and router guides checked. This generated instruction file is retained; no existing instruction file was replaced.

All **25/25 tasks** are complete. No unresolved required check, failure or skip remains. `git diff --check` passes. The active change directory exists and remains unarchived. Required next step before archival (not executed by apply):

```sh
npm run ai:local -- --sync-task --change gh-25-build-the-report-editor-and-chart-preview
```

After synchronization, archive with `$openspec-archive-change gh-25-build-the-report-editor-and-chart-preview`.

## Sync-gate follow-up — focus assertion race

The user's subsequent `--sync-task` attempt recorded a frontend check failure in `.ai-local/evidence/gh-25-build-the-report-editor-and-chart-preview/2026-12-01T06-02-57-373Z-a66c221b-1646-4ade-9075-13fd0b510ca2.json`: **260 passed, 1 failed**. The failing pre-existing CSV review case was `recovers network save by exact persisted comparison`, at `frontend/tests/import-review.test.tsx:90`. Its alert was already rendered, but the immediate `toHaveFocus()` assertion observed the body before the component's passive `useEffect` focused the alert. This explains why earlier full-suite runs passed and this invocation failed.

Changed only the test to await `waitFor(() => expect(alert).toHaveFocus())`; it still requires actual focus and does not remove the accessibility assertion or change product behavior. The focused import-review suite passes **32/32** and the exact gate command `npm run frontend:test` passes **261/261**. `git diff --check` passes. Synchronization was not rerun automatically because it can update the GitHub Project item; the user can rerun the same sync command.
