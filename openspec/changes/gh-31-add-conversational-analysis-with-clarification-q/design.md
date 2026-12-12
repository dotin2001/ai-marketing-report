## Context

See proposal.md for motivation and the unchanged ten issue acceptance criteria. This is a cross-layer addition requiring database, job, processing, AI and UI coordination.

Observed repository state:

- `project.md` and the completed #30 parent/backend/frontend changes define CSV/request entry, stateless preflight, preserved CSV and explicit persisted confirmation. The report UUID is already the session identity. Preflight questions concern import readiness and cannot stand in for conversational analysis.
- `backend/app/domain/analysis_jobs.py::current_analysis_input` captures current dataset, baseline metrics, active draft/objectives and period revisions in a semantic hash. Runtime create requests use `expected_revision` and optional dataset/metric IDs; earlier foundation prose is not an exact implementation schema.
- `backend/app/db/models.py` requires every AnalysisJob to reference a dataset, metric set and draft, uses four job states and uniqueness on report/semantic input, and has one AnalysisResult per narrative job. Jobs/attempts and idempotency live in PostgreSQL.
- `backend/app/jobs/analysis_worker.py` prepares the fixed five-section context, uses validated numeric references, and finishes through draft-attachment logic. It cannot currently return questions or operation plans. Retry/reconciliation already handle attempts and timeout recovery.
- `backend/app/processing/kpi_calculation.py` supports report/exact-campaign KPIs with `kpi-v1`, per-currency spend metrics and pure period-comparability checking. It has no conversational filter/week execution or persisted table/chart result contract. Existing MetricResult constraints admit only four KPI names and existing scopes.
- `backend/app/ai/{context,prompt,wire,output,openai_adapter}.py` bound context, delimit untrusted data and call Responses Structured Outputs with configured `OPENAI_MODEL`. Free narrative disallows numeric text and checks structured assertions against prepared metric IDs.
- The analysis page and `frontend/lib/{analysis-api,analysis-recovery,api-client}.ts` implement explicit job processing/retry and stale-response defenses. Existing import, editor, version and PDF flows must continue working. PostgreSQL browser coverage uses `backend/tests/browser/editor_server.py` and `frontend/tests/browser/`; authentication has a separate Playwright config.
- Main `openspec/specs/` is empty. Existing completed change deltas remain normative, including #12 confirmation/KPI, #14 structured output, #15 asynchronous analysis, #16 retries, #24 controls and #30 intake. This change adds a conversation mode; it does not redefine legacy analysis behavior.

## Goals / Non-Goals

**Goals:** A report-bound persisted conversation that can ask, resume, compute and explain, with a finite typed operation language and the existing security, currency, confirmation, concurrency and job guarantees.

**Non-Goals:** No code execution tools, formula language, arbitrary joins/columns, cross-report queries, conversion policy, live advertising APIs, chat-to-draft attachment or conversation PDF format. New conversational tables/charts remain in conversation history. Existing baseline analysis/editor/version/PDF remain supported and tested. No dependency/model upgrade is required; verify official SDK Structured Outputs guidance during implementation before changing adapter calls.

## Decisions

### 1. One conversation per report; normalized mutable workflow and immutable outcomes

Use `report_conversations` keyed by report UUID (also owner-scoped), positive revision and next message ordinal. GET on a report with no row returns an empty revision-0 representation; the first accepted command creates it atomically. No extra user-facing session creation is necessary.

Add normalized records:

| Record | Required identity and state |
|---|---|
| `conversation_turns` | UUID, owner/report, request message, positive revision, captured dataset/baseline metric/draft identities, latest step and status (`processing`, `awaiting_answer`, `completed`, `failed`, `abandoned`, `stale`), optional same-dataset context turn |
| `conversation_messages` | UUID, owner/report/turn, monotonic report ordinal, role (`user`, `assistant`), kind (`request`, `question`, `answer`, `result`, `notice`), bounded text and UTC creation time; append-only |
| `conversation_steps` | UUID, owner/report/turn, step ordinal, immutable input context, unique job binding, resolved plan or unresolved slots; each answer produces a new step, not a new root request |
| `conversation_questions` / `conversation_answers` | UUID, scoped turn/step, stable slot key, answer kind/choice IDs, safe prompt, question-set revision; one accepted answer per question; no mutation of old questions |
| `conversation_results` | UUID, unique step/job, owner/report/turn/dataset references, outcome (`results`, `unsupported`, `needs_data_review`), immutable bounded JSONB resolved plan + computed result + validated narrative/provenance, content hash |

All records use UUIDs, UTC timestamps, composite report/owner foreign keys and constraints. Unique report/message ordinal, turn/step ordinal, step/question slot, question/answer and job/outcome prevent duplication. A partial unique index permits at most one `processing` or `awaiting_answer` turn per report. Constraints prevent a step/job/dataset/metric from belonging to another report or owner. DB triggers protect append-only messages, steps' accepted input, answers and terminal results; only workflow pointers/revisions/status are mutable. Preserve references to immutable canonical datasets rather than copying raw files into chat. Immutable JSONB is justified for reproducible computation output, not operational state.

Alternative: a separate session UUID or arbitrary chat log would duplicate report ownership and lose typed question/result relationships. Mutating a single JSON transcript makes concurrent retries and provenance enforcement harder.

### 2. Additive conversation API with explicit resume contract

Approved initial-objective decision: an existing report with several objectives
requires the owner to select one complete saved objective. The create-turn
`request` is that selected text, checked against current saved objectives under
the report lock; no additional objective identity or API field is necessary.
Never select the first objective automatically, combine objectives or shorten
their text. The UI leaves the selection empty when several objectives exist;
one-objective intake keeps its existing explicit Analyze action. Selection does
not edit the saved objective list.

New routes are rooted at `/api/v1/reports/{report_id}/conversation`. Use existing authenticated principal, CSRF/Origin checks, resource envelopes, page defaults 25/max 100, owner-bound keyset cursors, safe errors and centralized transport. Authorize the report before metadata-bearing validation. All mutation schemas forbid unknown fields; idempotency keys use existing syntax and per-owner/operation/report scope. Commands below are proposed new contracts, not existing endpoints.

| Method / suffix | Strict request | Response |
|---|---|---|
| GET root | none | 200 `ConversationDetail`: report/session ID, revision, current confirmed dataset ID or null, readiness (`ready` or `needs_data_review`), active turn summary or null, latest completed same-dataset context ID or null |
| GET `/messages` | limit/cursor | 200 message page in ascending ordinal order with safe related turn/job/result references |
| GET `/turns/{turn_id}` | none | 200 complete bounded turn/step/question/result view, current revision and persisted job/attempt/failure metadata |
| GET `/turns/{turn_id}/questions/{question_id}/choices` | limit/cursor, optional exact/prefix label search (1–200 characters) | 200 owner-scoped choice page bound to the captured dataset and question; stable choice IDs, safe plain-text labels |
| POST `/turns` | `expected_conversation_revision >= 0`, `expected_draft_revision >= 1`, `dataset_id`, `canonical_data_identity`, `request` (outer-trimmed 1–2,000 Unicode characters), optional `context_turn_id` | 202 accepted turn + processing job; atomically appends one request |
| POST `/turns/{turn_id}/answers` | expected conversation and turn revisions, `question_set_id`, complete list of `{question_id, value}` for that set | 202 same turn + new step/job; each value is a typed allowed choice/list/date-range or bounded text per question schema |
| POST `/turns/{turn_id}/abandon` | expected conversation and turn revisions | 200 updated turn; only awaiting-answer or already stale/failed turns; no cancellation of running jobs |
| POST `/turns/{turn_id}/retry` | expected conversation and turn revisions, `step_id`, `expected_attempt_count` | 202 same step/job with one next attempt |

Question-set identity is the successfully completed step UUID; its revision is that step's published question revision. The turn view includes `question_set_id`, `question_set_revision`, `questions` and declared answer schemas. Answers additionally submit `question_set_revision`; the current awaiting set must match. Each answer value is discriminated by `kind`: `single_choice` with one choice UUID, `multi_choice` with 1–20 distinct choice UUIDs, `date_range` with ISO start/end, or `text` with 1–2,000 outer-trimmed characters. Slot keys are restricted to campaign selection, metric selection, date selection, comparison ranges, supported grouping, scope reduction and intent clarification; every question carries a reason and an answer constraint. Mapping/unit issues produce review-required outcomes rather than invented canonical values. There is no client-authored question prompt or trusted plan endpoint. Missing/extra answers fail atomically. Choice cursors bind report, turn, question, dataset, ordering and search; changed/foreign cursors are safe `invalid_cursor` after report authorization.

Omitted `context_turn_id` resolves to the latest completed plan on the same current dataset; an explicit ID must be a completed same-report/same-dataset turn, otherwise 404 for foreign/missing or `stale_input` for a historical dataset. This chosen context is captured immutably before queueing.

Each mutating route requires `Idempotency-Key`. Reply includes `conversation_revision`, `turn_revision`, job ID, and frozen command receipt identifiers so uncertain responses can be reconciled. Replaying the same key returns its original acceptance receipt (with replay header) before current-revision checks; GET obtains current status. Different command fingerprints conflict. Equivalent concurrently accepted request commands with distinct keys and the same expected revision/context/request converge on the existing turn through a unique command digest. A deliberately repeated identical request at a later conversation revision is a new intent. Answer equivalence is unique per question set; conflicting answer sets fail without partial answers.

Reject blank/oversized/unknown fields with 422; wrong dataset or changed captured identities with 409 `stale_input`; stale revisions with 409 `revision_conflict`; wrong workflow/active work with 409 `lifecycle_conflict`; reused keys with changed semantics with 409 `idempotency_conflict`; ineligible retries with 409 `job_not_retryable`. Keep the standard error envelope and allowlists in project.md. Foreign nested turn/job/question/context IDs produce owner-safe 404. Error details expose paths, never rejected content. No failure before command acceptance creates messages/jobs or consumes ordinals.

Conversation revision increments on each accepted command and committed worker outcome; turn revision also advances on its changes. Polling reads are inert. UI freezes payload/key/revisions until acknowledgement and reconciles by receipt and GET. Persisted accepted history reopens; unsubmitted text/File recovery across reload is out of scope. No automatic mutation on reload, focus or sign-in.

### 3. Separate conversation outcomes from existing job states and draft attachment

Extend AnalysisJob with `execution_kind` (`report_analysis`, default for old rows; `conversation`) and nullable conversation step binding with a scoped FK and uniqueness. Conversation jobs keep existing required dataset, baseline metric set and captured draft fields. Their semantic identity adds turn/step identity, exact request/answers, resolved predecessor context digest and planner/calculation/schema versions to the existing confirmed semantic input. Legacy identity/deduplication is unchanged.

Use the same queued/running/succeeded/failed attempts, claim, retry budget (three total), broker publication, reconciliation and timeout policy. Introduce conversation-specific completion in the domain/repository path so `succeeded` can persist one question set or one immutable result without creating AnalysisResult rows or attaching anything to ReportDraft. `current_result_id` remains the legacy narrative-result reference; conversation result references live on the step. The claim/attempt transition primitives are shared, while result persistence remains specific; no general workflow engine is added.

Safe per-call provenance uses the existing owner/job-scoped idempotency receipt
table with separate `conversation-provider-intent` / `conversation-provider-narrative`
operations and attempt/phase keys. A bounded pending receipt records configured
model, prompt/schema version and request digest before transport; completion freezes
actual safe model/response identifiers, or a sanitized failure code. It contains no
customer text, prompt or provider payload and is not exposed through conversation
read models. Immutable successful results retain validated successful call metadata;
the step checkpoint retains the validated intent/computation for retry. This records
failed and uncertain calls without introducing another job or session infrastructure.

Dispatch in `analysis_worker.py` by execution kind. All report lifecycle derivation, legacy job lists/recovery and current-analysis selection must filter `report_analysis` so a conversational question never appears as a draft narrative. Existing generic reconciliation must dispatch either kind. Report-removal active-job checks must include both kinds. Legacy job endpoints list/read/retry legacy kind only; conversation endpoints own conversation detail/retry. This avoids incompatible legacy result shapes.

One step performs request interpretation, local plan validation, optional computation and optional narrative validation. A clarification ends the step successfully and sets the turn to `awaiting_answer`; no worker or provider call waits on a human. Resume creates a new step and queues a new job with accumulated resolved slots. Ready plans run directly; unsupported requests return an explanatory successful result; review-required outcomes direct import correction. Provider failure makes the step/turn failed without adding duplicate messages. Retry uses its original immutable input and returns the same job, never re-appends the user request/answers.

Lock order is report → conversation → turn → job/attempt. Final completion atomically rechecks full captured input, exact step revision, active step pointer and attempt ordinal. A stale step becomes failed `stale_result`, sets the turn stale, and cannot attach output. A completed earlier result remains immutable. Changes to datasets, period, objectives, relevant draft revision, or context invalidate pending questions/steps and retries. Source/configuration/period/objective/draft mutation hooks under the report lock mark outstanding affected turns stale (including awaiting-answer turns) and advance their revisions, while running attempts finish only through the stale check. Import/source mutation makes readiness `needs_data_review` even before a replacement is confirmed. Do not change existing draft freshness policy to accommodate chat. Do not hold DB locks over provider calls. Reconciliation/timeout and late completion race through one legal terminal transition.

Alternative: extending job states with `awaiting_answer` would violate the shared contract; treating a question as the existing five-section AnalysisResult would break numeric validation and draft semantics. Separate Celery infrastructure would duplicate recovery/removal rules.

### 4. Finite operation contract, executed only over confirmed canonical data

Introduce a strict `AnalysisPlan` in the backend processing/API boundary, version `conversation-plan-v1`. AI proposes intent, never executable Python, pandas expressions or SQL. Validate every referenced field/campaign/currency/date and operation before execution; clients cannot submit trusted computed values or provenance. Request/answers remain untrusted interpretation inputs.

| Plan field | Allowed behavior |
|---|---|
| operation | `overview`, `campaign_comparison`, `weekly_trend`, `period_comparison` |
| measures | nonempty subset of impressions/clicks/spend/leads totals and ctr/cpc/cpm/cpl; unknown KPIs return unsupported |
| campaign filter | exact existing campaign labels, at most 20; absent means all; no fuzzy matching unless a unique exact supported alias is resolved explicitly |
| currency filter | supported codes actually in dataset, at most 20; absent means retain all currencies separately for money |
| period | inclusive start/end within confirmed dataset period; absent means full period |
| grouping | none, campaign, week, campaign+week; campaign comparison requires 2–20 selected campaigns |
| comparison periods | two explicit nonoverlapping inclusive ranges within dataset; same campaign/group/currency contract; equal duration and compatible boundaries |

Safe defaults: overview requests all supported KPIs and available totals; campaigns/period default to the full dataset unless explicit same-dataset context supplies selections; unspecified measures on a follow-up inherit the last resolved same-dataset plan. Compare-by-week is a side-by-side campaign table per shared week, not automatically a week-over-week growth claim. Ambiguous pair, period or meaning becomes a typed slot question. Missing measures/unsupported formulas produce limitations rather than unanswerable questions. Constrain each clarification to 1–5 unresolved slots; choices use stable opaque IDs backed by exact dataset labels, with paged campaign selection when needed (no truncation disguised as a complete choice list). Free-text answers max 2,000 characters, up to 20 selection IDs. Validate full answer set and preserve unresolved intent when further clarification is needed; never ask the same already answered slot for unchanged input.

Implement `processing/conversation_analysis.py` to select canonical rows with explicit masks and group in pandas; reuse existing pure KPI formulas and `compare_periods` rather than averaging precalculated campaign metrics. Preserve Decimal/int arithmetic (no float sums); exact serialization and unavailable behavior match `kpi-v1`. New conversational result scopes/buckets/totals live in the conversation result document, avoiding alteration of existing MetricResult name/scope constraints. Pin a separate `conversation-calculation-v1` contract that cites `kpi-v1` for formulas.

Weeks are ISO Monday–Sunday calendar ranges intersected with the requested inclusive period. Include empty calendar buckets for selected groups as `no_matching_rows`, no fabricated zero. Clipped first/last weeks are labeled partial; do not compare a partial week to a full week. Spend totals never cross currency partitions; CTR may span currencies while retaining represented-currency provenance. Comparative delta is exact `right - left`; relative percent change is `(right - left) / left * 100` only for available compatible values and nonzero left, otherwise unavailable. Rate differences use percentage points. Campaign comparisons can show side-by-side same-period values; period growth requires `compare_periods` compatibility including equal duration/boundaries and same scope/group. Incompatible results carry mismatched attributes and no comparative conclusion.

Limits: at most 104 weekly buckets, 20 campaigns and 5,000 computed cells per result. Reject out-of-contract plans with a specific narrower-scope question before execution; never sample rows to approximate a result or silently truncate requested results. Cell budget counts totals and KPIs across bucket/group/currency partitions. Reuse source-record bounds for canonical reads; no raw source reread for arithmetic. Store every computed cell with stable UUID, exact input totals, value/unit or unavailable reason, selected row count, dataset/canonical identity, effective dates/filters/bucket/currency and calculation versions. Tables/charts reference those IDs, never provider-authored arrays of numbers.

Alternative: generated pandas code or a broad SQL tool would admit unbounded work and bypass the confirmation and arithmetic invariants. Adding week/totals to legacy tables would unnecessarily change existing metric/version contracts.

### 5. Structured intent and grounded narrative with bounded context

Add provider-independent Pydantic intent outcomes: `ready(plan)`, `clarification(unresolved_slots)`, `unsupported(requirements, alternatives)`, `needs_data_review(reason)`. Backend code derives prompts/choices and verifies whether proposed slots are genuinely unresolved. Provide the model a bounded dataset capability summary (mapped fields, date range, supported operation schema, known selected campaigns/currencies), accepted request and resolved answers, and latest relevant same-dataset plan; no secrets, raw file or unrestricted transcript. Large campaign catalogs are resolved through bounded typed selection, not silent omission. Serialize with existing escaped data delimiters and treat campaign labels and every message as untrusted data. Backend validates alternatives against supported available computations.

After local deterministic computation, a narrative pass receives only bounded computed cells and limitations. Reuse the existing no-numeric-free-text and exact assertion-validation approach, extended to conversational cell scope/bucket references in a separate schema. Require five sections, observation/hypothesis labels, allowed cell IDs, exact value/unit/period/filter/currency equality and recorded unavailable reasons; free numeric claims, unknown IDs and unsupported comparisons fail. Charts are backend-generated from plan/result IDs. A computable request needs no question between valid plan and results. Persist model identifier, prompt/schema versions, bounded request digest, numeric source hash, and each actual call's safe provenance. A failed second call cannot publish a half-validated narrative; persisted job failure retains user intent and permits same-input retry.

Bound each provider projection by existing `MAX_CONTEXT_BYTES` and output budgets. At most one intent and one narrative request per attempt; reuse an already validated frozen plan/computation on retry when available. Large outputs render deterministically in the UI while narrative receives a labeled bounded selection of computed cells; unselected cells cannot be cited and aggregate facts require computed aggregate cells. Provider timeouts, availability, refusal, incomplete or schema/grounding failures follow existing sanitized retry policy. `OPENAI_MODEL`, backend key handling and adapter settings remain unchanged. No prompts or customer text in ordinary logs.

Alternative: feeding transcript/raw CSV to a single unconstrained agent would lose reproducibility and allow arithmetic or prompt injection to influence results.

### 6. Same-session replacement and frontend integration

Keep `/reports/{reportId}/analysis` as the entry. Compose conversation history/composer and existing baseline analysis/editor links; first Analyze submits the full accepted objective explicitly once. No on-mount submission. Use new `frontend/lib/conversation-api.ts` and reducer/state helpers over `api-client.ts`, preserving generation tokens, read sequencing, identity checks and frozen payload/key recovery patterns from `analysis-recovery.ts`. Poll only active jobs and discard older revisions; preserve unsent composer/answer text and unrelated editor changes. Show deterministic cards/tables and accessible charts with equivalent text tables, dataset badges, effective filters, partial-week labels and limitations. Render plain escaped text, never provider HTML. Keyboard/focus and aria-live status cover each request/question/error transition.

Offer Replace CSV in conversation, reusing current report's upload/import review components and centralized adapters. Navigate to the existing import flow with a same-origin return path to analysis; label that prior results use older data. Upload is immutable; mapping and period changes use only existing permitted settings, and unsupported unit transforms require the user to correct the CSV. An unconfirmed replacement is never used. Pending question sets become stale when input changes; after confirmation, an explicit “Continue request with this dataset” creates a new turn carrying the old request as user intent only, not old choices/answers. No automatic continuation, report creation or replay of old mutations. Dataset filters are resolved afresh. Existing historical conversation results remain inspectable via their captured dataset IDs and private authorized metadata.

## Risks / Trade-offs

- Natural-language ambiguity → finite schemas, exact dataset validation, deterministic defaults and answerable typed slots; no provider-controlled execution.
- Shared job table could confuse legacy analysis recovery or removal → execution-kind filtering for legacy reads/derived stage, shared active-job removal checks, regression tests for both modes.
- Chat context can grow → paged accepted history, one relevant same-dataset plan, bounded model projections and explicit cell/group limits; never truncate calculations.
- Replacement, edits and multi-tab races → report-first locks, compare-and-set revisions, dataset readiness, immutable results and safe stale outcomes.
- Retry can repeat a provider call after a transient failure → bounded attempts and frozen inputs; one persisted claim/outcome and message uniqueness, not an impossible guarantee of exactly-once external transport.
- New result shape is not exportable through the existing editor → explicit scope boundary and preserved baseline workflow; no misleading “Save version” on conversation-only results.

## Migration Plan

1. Complete and verify foundation/schema tasks first. Add new tables and execution-kind/step fields in an additive Alembic migration; old jobs default to report_analysis with no step. No historical conversation or altered metric backfill.
2. Verify PostgreSQL upgrade from current head and existing rows, scoped FKs, uniqueness and immutable triggers before backend behavior. Downgrade is allowed only with no conversation data/jobs; otherwise fail transactionally to preserve history. Test upgrade/downgrade/re-upgrade in the isolated test database.
3. Implement backend/API, then deterministic processing, then job/AI execution, then frontend and integrated verification in that order. Do not enable frontend commands against a backend missing the new routes/migration. Drain old workers before accepting conversation jobs; workers must know the execution kind and completion path.
4. Rollback disables new conversation writes and drains workers; retain additive schema and readable history. Do not deploy a worker that treats conversation jobs as report_analysis. Prefer a forward fix after feature use. Existing saved versions/PDF schema remains unchanged.
5. During implementation document endpoints, limits, commands, migration guard and existing test/service environment in `project.md`, `docs/conversational-analysis-api.md`, `docs/local-development.md`. No new env variables are planned.

## Required Verification

All commands below are future implementation gates, not checks claimed by this proposal. Use deterministic provider/storage fakes by default; live provider calls are opt-in and unnecessary for acceptance. Use existing isolated PostgreSQL setup from docs/local-development.md: `APP_ENV=test`, separate approved local/CI `TEST_DATABASE_URL` ending `_test` and different from `DATABASE_URL`, `MIGRATION_DATABASE_URL` targeting that test database, and `AI_LOCAL_DISABLE_DOTENV=1` when settings are supplied explicitly. Never print secret values.

Create the named new test modules during their stages, run focused commands first, then the stage suite:

1. Schema: `uv --cache-dir backend/.uv-cache --directory backend run pytest -m postgres tests/integration/db/test_conversation_migration.py tests/integration/db/test_conversation_constraints.py`; then `npm run database:check`.
2. Backend/domain: `uv --cache-dir backend/.uv-cache --directory backend run pytest tests/unit/api/test_conversation_schemas.py tests/contract/api/test_conversation_routes.py`; with isolated PostgreSQL also run `uv --cache-dir backend/.uv-cache --directory backend run pytest -m postgres tests/integration/db/test_conversation_service.py`; then `npm run backend:check`.
3. Processing: `uv --cache-dir backend/.uv-cache --directory backend run pytest tests/unit/processing/test_conversation_analysis.py tests/unit/processing/test_kpi_calculation.py`; then `npm run backend:check`.
4. AI/jobs: `uv --cache-dir backend/.uv-cache --directory backend run pytest tests/unit/ai/test_conversation_contract.py tests/unit/jobs/test_conversation_worker.py`; then `uv --cache-dir backend/.uv-cache --directory backend run pytest -m postgres tests/integration/db/test_conversation_jobs.py tests/integration/db/test_analysis_jobs.py tests/integration/db/test_report_removal.py`; then `npm run backend:check` and `npm run database:check`.
5. Frontend: `npm --prefix frontend test -- tests/conversation.test.tsx tests/report-analysis.test.tsx tests/analysis-intake.test.tsx tests/report-editor.test.tsx`; then `npm run frontend:check`.
6. Integrated: `npm --prefix frontend run test:browser -- tests/browser/conversational-analysis.spec.ts tests/browser/report-editor.spec.ts tests/browser/version-history.spec.ts tests/browser/report-removal.spec.ts`; then `npm --prefix frontend run test:browser -- --config playwright.auth.config.ts`; finally `npm run backend:check`, `npm run database:check`, `npm run frontend:check` and `openspec validate gh-31-add-conversational-analysis-with-clarification-q --strict`.

| Issue criterion (proposal order) | Required evidence |
|---|---|
| 1 Sufficient data, no unnecessary question | Contract/worker fake returns ready plan; browser goes directly to grounded results with no clarification form |
| 2 Specific answerable question | Ambiguous pair/period and correction-needed unit fixtures; typed options, validation, no fabricated measure answer |
| 3 Answer continues session | Same report/turn, unique question/answer, accumulated slots and new step; browser answers and gets result |
| 4 Unsupported metrics | ROAS unsupported, missing leads/CPL, truthful available alternatives, no fabricated numeric value |
| 5 Deterministic numerical origin | Golden aggregate 2/110 CTR; exact decimal spend; zero/missing inputs; mixed currencies; malicious numeric output rejection |
| 6 Dataset/filters/period | Immutable result round-trip, cell hash and source/config provenance; UI shows actual dates, filters and dataset |
| 7 Weekly follow-up | Two selected campaigns inherited on same dataset; Monday buckets, clipped/empty weeks, tables/chart values from persisted cells |
| 8 Replacement validation/history | Invalid/unconfirmed file blocked; same report confirmation; old answers retain old dataset; stale questions/worker rejected |
| 9 Retry uniqueness | Concurrent same/different-key equivalent commands, changed-key payload conflict, ordinal races, redelivery, publish failure, timeout race, three-attempt ceiling, stale retry |
| 10 Relevant checks | Focused unit/contract/PostgreSQL/browser suites above, with exact results recorded in verification.md during implementation |

Cross-cutting fixtures must assert unknown-field and size limits, owner-safe 404 before revision metadata, CSRF/auth, no prompt/source/key/provider leakage, sanitized failures/refusal/incomplete output, multi-tab revisions, message ordinal rollback, bounded query work, abandoned questions, removed report denial, both job kinds blocking removal, no draft overwrite, no implicit version/PDF, unchanged legacy analysis/export and immutable version snapshots. Browser evidence must use actual PostgreSQL services and deterministic adapters, cover reload without resubmission, uncertain network retry, keyboard/focus and unsent text preservation. Record failures and omitted checks rather than claiming readiness from file existence.
