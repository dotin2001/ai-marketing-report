# Implementation verification

## Foundation/schema gate

Isolated local PostgreSQL on port 55440; disposable database
`mra_gh31_conversation_test`. `APP_ENV=test`, `AI_LOCAL_DISABLE_DOTENV=1`,
`TEST_DATABASE_URL` and `MIGRATION_DATABASE_URL` target that database;
`DATABASE_URL` uses a different application database name. No shared schema was
changed and no external provider was called.

- `uv --cache-dir backend/.uv-cache --directory backend run pytest -m postgres tests/integration/db/test_conversation_migration.py tests/integration/db/test_conversation_constraints.py`
  — **5 passed**, including legacy upgrade/defaults, unused downgrade/re-upgrade,
  transactional refusal after conversation use, scoped bindings, active-turn and
  ordinal uniqueness, append-only records and write-once computation checkpoint.
- `uv --cache-dir backend/.uv-cache --directory backend run pytest -q tests/unit/api/test_conversation_schemas.py tests/integration/db/test_conversation_migration.py tests/integration/db/test_conversation_constraints.py`
  — **21 passed** on the initial focused run. The schema-only gate was rerun
  after lint/type fixes; runtime API schemas will receive additional coverage in
  the backend stage.
- `npm run database:check` — **121 passed**: 31 metadata/safety/snapshot units,
  70 domain integration cases, 10 storage integration cases and 10 migration/
  catalog cases. Includes full metadata-to-migration parity and empty round trip.
- `uv --cache-dir backend/.uv-cache --directory backend run ruff check .`
  and `ruff format --check .` — passed (191 files formatted).
- Focused mypy on conversation contracts/models and new PostgreSQL fixtures —
  passed, five source files.

## Backend work and pending decision

Implemented inert owner-scoped reads, typed complete answers, abandon/retry,
frozen idempotency receipts and equivalent-command convergence under report-first
locking. Explicit domain invalidation covers source/configuration/dataset changes,
metadata/draft/objectives and restored drafts. Historical records stay immutable.

- Focused contract/schema/PostgreSQL command:
  `uv --cache-dir backend/.uv-cache --directory backend run pytest -q tests/unit/api/test_conversation_schemas.py tests/contract/api/test_conversation_routes.py tests/integration/db/test_conversation_service.py`
  — **40 passed** (26 schema/HTTP/OpenAPI cases and 14 PostgreSQL service cases).
  Includes concurrent same/different-key acceptance and answers, receipt replay
  after revision changes, explicit later identical intent, retry equivalence,
  safe publication failure, transaction rollback without message ordinal gaps,
  ownership, pagination and input invalidation.
- `npm run backend:check` — **416 passed**, 199 deselected, plus lint/format,
  mypy (188 files), application import. This run preceded the final draft-hook
  ordering fix and route deactivation; it is not a completed backend delivery gate.
- Database regression initially found **2 failures / 68 passes** in domain
  integration: the new draft invalidation query triggered autoflush after
  objectives_revision changed but before draft.revision advanced. Moved the hook
  after the paired revision update, strengthened the conversation draft fixture
  to edit objectives, and reran `npm run database:check` — **121 passed**.
- Final lint, format and strict OpenSpec validation passed. Mypy passed for all
  188 application/test files during the backend work.

The proposal requires the first request to be the complete accepted objective,
bounded to 2,000 characters. Existing manual reports accept up to 20 separate
objectives, each up to 2,000 characters. The artifacts do not specify selection
or combination for that existing input. A user decision is pending: explicitly
select one existing objective (recommended), combine with an explicit shortening
flow, or automatically use the first objective. The current provisional service
accepts exactly one full objective and rejects multi-objective starts without
writing state; this is an incomplete behavior, not an approved scope reduction.
Task 2.2 remains open and must be completed after the decision is recorded.

Conversation routes are exercised by the HTTP contract harness but deliberately
not registered in the application until conversation worker dispatch is ready;
otherwise queued conversation jobs could reach the legacy draft-attachment path.
Task 2.5 and the backend stage gate remain open. No frontend, processing execution,
conversation worker/provider integration, live-provider checks or browser journey
has been delivered or verified. These results do not establish the ten issue
acceptance criteria. No GitHub synchronization, issue closure or archive was run.

## Resume: independent API verification

Re-read CLI apply instructions: `spec-driven`, 8/34 complete, `ready`. The
multi-objective decision above remains unanswered and the artifacts are unchanged.
No assumption was made about the selected option. The repeated apply invocation
was used to finish independent portions of task 2.5.

- Added runtime-valid OpenAPI examples for create/answer/abandon/retry and their
  acceptance receipts, including the documented `Idempotency-Replayed` header.
- Tightened public counter/attempt bounds and question/answer collection sizes;
  conversation history/result timestamps use the existing UTC public serializer.
- Initial-objective validation errors now locate `request`; answer failures locate
  `answers`, without exposing submitted values.
- Exercised real local login/session authentication with a deterministic session
  store and fake conversation service: all four writes reject missing/invalid
  Origin/CSRF, authenticated owner requests succeed, foreign reports remain safe
  404s, and logout revokes reads. An initial assertion expected `csrf_failed`;
  corrected the test to the existing authentication contract's `forbidden` code.
- `uv --cache-dir backend/.uv-cache --directory backend run pytest -q tests/unit/api/test_conversation_schemas.py tests/contract/api/test_conversation_routes.py`
  — **49 passed**. Includes schema examples, unknown/oversized values, answer and
  retry bounds, UTC serialization, replay documentation and safe domain errors.
- `npm run backend:check` — **431 passed**, 203 deselected; lint, formatting,
  mypy and application import passed. Eight additional sanitized-error fixtures
  were added after that run began collection and passed in the final focused
  49-test run. No application behavior changed after the backend run started.
- Final `ruff check .`, `ruff format --check .`, `mypy app tests` (188 files),
  and `openspec validate gh-31-add-conversational-analysis-with-clarification-q --strict`
  — passed.

No PostgreSQL/browser/live-provider checks were rerun in this resume: no database,
processing, worker or frontend behavior was changed. Task 2.5 is now complete: its strict routes and contracts are implemented and
verified through the mounted runtime harness. Application activation belongs to
the end-to-end wiring in task 4.5 and remains disabled until conversation worker
dispatch is ready; it is not a prerequisite for testing the backend transport.
Tasks 2.2 and 2.7 remain open. Overall progress is **9/34**. The next dependent
stage must wait for the objective-selection decision and backend gate.

## Approved objective selection and backend gate

The owner explicitly chose option 1: select one existing objective. Updated design,
the specification scenario and tasks to record that decision. First-turn acceptance
checks complete submitted text against the current saved objective list, under the
existing report lock and expected draft revision. No automatic first selection,
combination, shortening or objective edits occur.

- Focused backend command (schema/route/service suites together) — **65 passed**:
  49 API/schema and 16 PostgreSQL cases, including complete Unicode/multiline second
  objective selection, rejection of shortened/combined text, unchanged saved
  objectives, latest same-dataset context capture and foreign-context denial.
- `npm run backend:check` — **439 passed**, 205 deselected; format, lint, mypy
  (188 files) and application import passed.
- Strict OpenSpec validation passed after the approved artifact update.

Tasks 2.2 and 2.7 are complete; **11/34** tasks complete before processing work.
Earlier notes about the pending objective decision describe the historical pause;
the decision is now resolved. Production conversation activation remains part of
worker integration (4.5), as previously recorded.

## Deterministic processing gate

Added finite plan selection/defaults, exact dataset-filter validation, bounded
pandas selection/grouping, Monday/Sunday clipped and empty buckets, exact totals
and existing pure `kpi-v1` formulas. Period deltas use existing comparability
checks and preserve source cell references; zero baselines stay unavailable.
Stable UUIDs/hash, input/config/source provenance, represented currencies and
backend-generated table/chart references are retained without provider arithmetic.

Pandas was absent from the repository despite the approved processing design.
Added exact `pandas==3.1.2` and development `pandas-stubs==3.1.2.261202`, with
resolved `numpy==2.5.5` in `uv.lock`. Existing pinned dependencies were preserved.
Documented setup and verification in `docs/local-development.md`; no new env vars.
The initial sandboxed dependency lookup failed DNS; installation completed using
the authorized network escalation.

- Focused conversation and existing KPI suites: initial **26 passed**, then
  **28 passed** with exact 104-week/5,000-cell boundary and filtered large-decimal
  fixtures. Coverage includes aggregate 2/110, 0.10+0.20, missing/zero values,
  currency partitions, empty/partial weeks, explicit scope rejection, period
  duration/boundary mismatch, compatible percentage-point/relative deltas,
  repeatable IDs/hash/provenance and table/chart reference consistency.
- `npm run backend:check` — **457 passed**, 205 deselected, plus lint, format,
  mypy (190 files) and application import. Two final boundary tests were added
  after collection started and passed in the final focused run.

Tasks 3.1–3.6 complete; **17/34** tasks complete before worker/AI integration.

## Conversation AI/jobs gate

Implemented execution-kind dispatch, report/conversation/turn/job lock ordering,
same-turn clarification/resume, immutable step checkpoints, exact grounded
five-section narratives, safe provider-call receipts and isolated conversation
terminal persistence. Generic recovery/removal includes both kinds; legacy
lists/detail/retry and report stage derivation exclude conversation jobs. Routes
are now registered with the conversation-aware worker dispatch in place.

Rechecked official guidance before adapter calls:
[OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=responses)
and [Python SDK helpers](https://github.com/openai/openai-python/blob/main/helpers.md?plain=1).
The adapter uses backend-configured `OPENAI_MODEL`, `responses.parse` with a
Pydantic `text_format`, no SDK retries, bounded output and explicit refusal,
incomplete/schema/timeout/availability handling. No live provider was called.

- AI/dispatch plus route suites — **40 passed**, including escaped bounded input,
  exact assertion equality, foreign IDs, altered figures/units/buckets/filters,
  numeric prose, unsupported direction, request provenance and provider failures.
- PostgreSQL conversation jobs + legacy analysis jobs + report removal —
  **39 passed**. Includes direct results, targeted questions and same-turn answers,
  weekly same-dataset follow-up, ROAS/missing CPL/review outcomes, concurrent
  delivery, frozen-computation narrative retry, provider call receipts,
  publication recovery, three-attempt budget, stale input during transport and
  timeout/retry/late-completion races. Draft/version/PDF isolation verified.
- `npm run backend:check` — **476 passed**, 215 deselected; format/lint/mypy
  (197 source files) and application import passed.
- `npm run database:check` — **121 passed** (31 unit, 70 operational integration,
  10 storage, 10 migration/catalog).

Tasks 4.1–4.7 complete; **24/34** tasks complete before frontend implementation.
Browser plugin not available; the frontend stage will use the repository's
PostgreSQL-backed Playwright workflow with deterministic provider/storage adapters.

## Frontend gate

Read local Next.js 16.4.6 server/client and forms guidance, repository frontend
instructions, senior-frontend-nextjs/Tailwind UI architecture and verification
guides, React best practices and frontend testing/debugging guidance. Reused the
existing Tailwind tokens, transport/error normalization, dataset and job parsers.

Added centralized typed conversation transport and frozen-command/state helpers;
the existing analysis page composes a conversation panel above baseline controls.
Multiple objectives require explicit selection; complete Unicode/multiline text
is preserved. Reads are serialized and generation/revision guarded, with no mount,
focus, reload or sign-in writes. Complete typed question sets use paged choices.
Uncertain sends retain the original payload/key for explicit replay. Dataset-bound
exact tables, currency/measure-separated magnitude charts, partial weeks,
unavailable reasons, limitations and classified escaped narrative are rendered.
Same-report replacement returns through import validation/explicit confirmation;
continuation creates a new dataset-bound turn with original intent only.

- Design Required Verification command 5 (conversation, report-analysis,
  analysis-intake and report-editor component suites) — **84 passed**.
- `npm run frontend:check` — **394 passed**, 27 test files, lint/typecheck and
  production Next.js build passed.
- Component evidence includes inert recovery, required objective selection,
  complete paged answers, original-key uncertain replay, unsent text and sibling
  focus preservation, authentication denial, confirmed replacement continuation
  without old choices, exact cell/chart references, partial weeks, escaped
  narrative and foreign/invalid numeric response denial.

Tasks 5.1–5.6 complete; **30/34** tasks complete. Browser, real-auth integration,
final documentation and final cross-stage evidence remain pending.

## Integrated verification work

Final UI/API documentation is in `docs/conversational-analysis-api.md`, with the
updated product journey in `project.md` and existing configuration/check/deploy
instructions in `docs/local-development.md`. No new environment variables.
Command schemas and examples are exercised by
`test_empty_reads_and_receipts_runtime_openapi` and
`test_command_examples_are_runtime_valid` in the route contract suite.

Browser harnesses use real isolated PostgreSQL and deterministic bounded
intent/narrative plus object-storage adapters. The workflow harness uses its
existing test owner dependency; the auth harness uses real login/session,
principal and Origin/CSRF dependencies with an in-memory test session adapter.
No live OpenAI, broker or external object-store calls are required for acceptance.
Browser plugin not available; repository Playwright is the selected fallback.

Issues found and corrected during integrated checks:

- The first browser run had an incorrect empty-composer enabled assertion and
  overly broad alert locators that also matched Next's route announcer. These
  test assertions now target the labeled composer and actual error text.
- A worker commit between related turn/job/attempt queries could yield a mixed
  status view and stop UI recovery. Turn and conversation detail reads now use
  one PostgreSQL repeatable-read snapshot. The deterministic concurrent test
  `test_turn_read_keeps_job_and_attempt_in_one_snapshot` commits processing in
  the middle of a read and verifies coherent before/after views.
- Retrying an old failed turn while another turn is active now returns a safe
  lifecycle conflict before a uniqueness violation. Regression test:
  `test_retry_older_failure_rejects_another_active_turn`.
- Final contract review added deterministic missing-field requirements,
  supported alternatives and replacement guidance for unavailable requested
  metrics, and an explicit canonical-revenue explanation for unsupported ROAS.
  PostgreSQL outcome tests and both browser outcomes assert these details.
- A report-isolation assertion initially counted legacy rows left by the browser
  across the whole disposable database. It now scopes counts to the tested
  report and provenance receipts to the tested job, matching the invariant.
- The sandbox blocked existing Chromium/local HTTP PDF tests (2 failures); the
  authorized unsandboxed backend gate resolved that. One subsequent gate had
  an unrelated wall-clock health timeout assertion under concurrent build load
  (0.148s versus 0.12s). A quieter rerun passed all 476 backend tests. No health
  threshold or product behavior was weakened.

Final checks completed so far:

- `npm run frontend:check`: **394 passed**, 27 files; lint, TypeScript and
  production Next.js 16.4.6 build passed, including persisted-cell KPI cards.
- `npm run backend:check`: **476 passed**, 217 deselected; format/lint, mypy
  (197 files) and application import passed before final explanatory-copy and
  supported-alternative refinements. A final repeat is still required below.
- Isolated PostgreSQL conversation schema/domain/jobs and legacy worker command:
  `uv --cache-dir backend/.uv-cache --directory backend run pytest -q -m postgres tests/integration/db/test_conversation_jobs.py tests/integration/db/test_conversation_service.py tests/integration/db/test_conversation_constraints.py tests/integration/db/test_conversation_migration.py tests/unit/jobs/test_analysis_worker.py`
  — **53 passed**, including the two new concurrency/lifecycle regressions.
- `npm run database:check`: **121 passed** (31 unit, 70 operational, 10 storage,
  10 migration/catalog).
- After explanatory-copy refinements: processing/AI/dispatch focused suites
  **37 passed** and PostgreSQL conversation jobs **12 passed**.
- First integrated full browser run: **22 passed, 1 failed**; all 16 existing
  editor/removal/version/PDF regressions passed. The single conversation failure
  exposed the mixed status read described above. Final rerun is pending.

The final workflow rerun has passed all **7 conversation browser tests**,
including the missing-input/alternative assertions, and the direct numerical
and weekly follow-up path now passes with coherent status reads. Task 6.1 is
complete. Desktop (1440×1000) and mobile (390×844) screenshots were inspected;
no page-level horizontal overflow, runtime overlay, page errors or unexpected
console errors occurred on the direct/follow-up/reopen path. Exact tables scroll
inside their own container. A final narrow screenshot repeat will verify the
small-screen table minimum-width and normal word-wrap adjustment.

## Acceptance evidence map

| Criterion | Passing behavior evidence |
|---|---|
| 1 Direct results | Processing `test_sufficient_request_defaults_and_same_dataset_followup`; job `test_results_redelivery_legacy_isolation_and_safe_provenance`; browser “direct results, selected campaigns and weekly follow-up…” |
| 2 Answerable ambiguity | Processing `test_genuine_unresolved_choices_are_typed`; service `test_answers_same_turn_complete_atomic_choices_and_pagination`; browser “complete objective selection and keyboard clarification…” |
| 3 Same session resume | Job `test_clarification_answers_same_turn_then_weekly_followup` and browser keyboard clarification assert same report/turn with a second step and request/question/answer/result history |
| 4 Unsupported/missing | Job `test_unsupported_missing_and_review_are_truthful_successes`; browser unsupported ROAS and missing CPL cases verify alternatives, required leads and no invented values |
| 5 Deterministic figures | Processing exact aggregate/decimal, currency, missing/zero, compatible/incompatible period and frozen-hash tests; AI `test_malicious_or_ungrounded_narrative_cannot_succeed`; direct browser verifies exact 2/110 CTR |
| 6 Dataset/filter/period | Processing `test_frozen_input_reproduces_cells_hash_and_provenance_without_row_order_dependence`, `test_filtered_subset_has_exact_effective_period_and_large_decimal_totals`; component exact result rendering and browser provenance |
| 7 Weekly follow-up | Processing partial/empty bucket fixtures, same-dataset job follow-up and direct browser campaign/week request retain pair, dataset and persisted cells |
| 8 Replacement/history | Browser “same-report replacement blocks unconfirmed data and preserves historical results”; service input-mutation invalidation; job stale-provider-completion test |
| 9 Retry uniqueness | Service concurrent equivalent/frozen receipt, rollback, retry equivalence and publication failure tests; job redelivery/narrative retry/timeout race/three attempts; browser lost response and explicit retry |
| 10 Relevant checks | Exact staged and integrated commands/results in this file; final stage summary follows |

Additional boundaries: route contracts cover real authentication/CSRF dependencies,
foreign/removed report denial and safe OpenAPI errors. Job tests cover both kinds,
removal blocking, stale completion, explicit retry and no draft/version/PDF writes.
Existing editor/version/PDF browser suites check retained immutability and the
separate complete report journey. Accepted history reopens without writes and
unsent text survives polling/recoverable status refresh in component/browser tests.

The second full workflow run passed all 7 conversation and 15/16 legacy browser
cases. The existing mobile last-report-removal heading-focus check failed once;
three isolated repeats reproduced it (2 passed, 1 failed), so it was treated as a
real regression gate rather than dismissed as timing noise. The listing had
scheduled focus in a requestAnimationFrame before React necessarily committed
the dialog/report removal. The focused task-6.2 fix in `report-listing.tsx` now
performs the successful-removal focus handoff in a post-commit effect, after the
dialog cleanup, without changing removal commands or persistence. Existing
component tests verify next-action and empty-list heading focus. Final browser
repeats and auth results are recorded below.

## Final stage results

- Final `npm run backend:check` after explanatory/alternative refinements:
  **476 passed, 217 deselected**, 206 files formatted, lint, mypy (197 files) and
  application import passed.
- Final `npm run frontend:check` after post-commit focus and responsive-table
  fixes: **394 passed / 27 files**, lint, types and production build passed.
  Final browser-test-only navigation wait also passed lint/typecheck separately.
- PostgreSQL focused final schema/domain/jobs/legacy worker command: **53 passed**.
  Final explanatory/alternative job rerun: **12 passed**. Database stage command:
  **121 passed**. Same disposable test service/guarded URLs as earlier gates.
- Workflow command from design Required Verification 6 ran all **23 cases**.
  Its final full run was **22 passed, 1 failed** (existing removal focus race),
  followed by the post-commit focus fix and **3/3 passing isolated mobile repeats**.
  All **7 conversation cases** passed in that full run. The final direct-result /
  weekly / reload screenshot repeat also passed (**1/1**) after responsive sizing.
  Final full removal-suite results follow below. The other editor/version/PDF
  cases passed in the full workflow run and were not needlessly repeated after
  the listing-only focus fix. No failing assertion or timeout was weakened.
- Real-auth design command
  `npm --prefix frontend run test:browser -- --config playwright.auth.config.ts`:
  **5 passed**. The added case initially extracted a report ID before the intake
  link's route navigation completed; waiting for the actual analysis URL/control
  corrected the test. Final case proves real CSRF/Origin rejection, foreign
  report/turn 404, successful conversation, reload without writes, stale revision
  409 and post-logout 401.
- Post-focus component regression command
  `npm --prefix frontend test -- tests/report-removal.test.tsx tests/conversation.test.tsx`:
  **19 passed**. Final frontend lint/typecheck passed after the auth-test wait.

Visual QA used Chromium at `http://127.0.0.1:3025` (workflow) and
`http://127.0.0.1:3031` (real auth), desktop 1440×1000 and mobile 390×844 with
reduced motion. Page identity, nonblank rendering, no runtime overlay, expected
interaction transitions and no unexpected console/page errors passed on the
instrumented conversation path. Inspected final mobile and desktop artifacts:

- `/tmp/mra-conversation-desktop-viewport.png`
- `/tmp/mra-conversation-desktop.png`
- `/tmp/mra-conversation-mobile.png`

Screenshots use deterministic fixture narration. Tables have internal horizontal
scrolling and exact persisted-cell text; KPI cards, labels and controls fit the
mobile page. Browser screenshots/traces/build artifacts are not committed in source.

Omitted intentionally: live OpenAI, live external object storage, live broker,
Firefox/WebKit and physical devices. Deterministic provider/storage adapters and
real PostgreSQL satisfy the change's acceptance contract; existing opt-in live
checks are unchanged. No shared application database was mutated manually; only
Alembic and guarded disposable test fixtures/harnesses touched the test database.
No GitHub sync, issue closure, commit, push or archive was performed.

Final full removal rerun: `npm --prefix frontend run test:browser -- tests/browser/report-removal.spec.ts` — **4 passed** after the focus fix. All 23 unique workflow cases and all 5 real-auth cases have passing evidence, with the failure/fix/rerun history above retained explicitly. Task 6.2 complete.

Final strict OpenSpec validation and `git diff --check` passed. All ten acceptance criteria have passing mapped evidence; **34/34 tasks complete**. The temporary PostgreSQL cluster was stopped and generated `next-env.d.ts` changes were restored. The active change remains available for explicit task synchronization and later archive.
