## Context

See proposal.md for motivation and issue provenance. Read-only inspection found implemented import/confirmation UI at `frontend/app/reports/[reportId]/import/`, safe same-origin transport at `frontend/lib/api-client.ts`, and typed report reads at `frontend/lib/reports-api.ts`. #23 and its separate `add-import-review-read-and-normalized-preview` prerequisite have completed task lists. `project.md` opens with an obsolete foundation-era status; actual source/tests establish the current baseline. No main specs or browser test runner are currently present.

`backend/app/api/analysis_jobs.py`, `analysis_job_schemas.py` and `domain/analysis_jobs.py` already supply owner-scoped create/list/detail/retry. List summaries omit captured input references and sort by `(created_at DESC, id DESC)`, not latest attempt update. Details contain `dataset_id`, `metric_result_set_id`, `draft_id`, `draft_revision`, attempts, `result_id` and optional result. Report detail contains active draft and current dataset/metric/analysis references, but the frontend parser currently discards these. Backend #16 limits one logical job to three total attempts and rejects stale input; a different create key for the same semantic input returns the existing logical job. A fresh key cannot bypass retry policy.

The default authentication dependency returns 401; existing backend contract fixtures use explicit test principal overrides. Browser verification needs an isolated authenticated test fixture and deterministic provider/worker execution, not production credentials or live OpenAI.

## Goals / Non-Goals

**Goals:** Use the existing job contracts with explicit actions, durable reload recovery, race-safe read updates and frontend feedback that respects backend freshness/idempotency decisions.

**Non-Goals:** Derive the backend semantic hash in JavaScript, add a new current-job endpoint, change workers or retry policy, introduce a draft editor, or load unrestricted sources/provider responses. Full narrative review and the remaining version/PDF journey belong to later stages.

## Decisions

### 1. Centralized typed clients consume actual runtime contracts

Add `frontend/lib/analysis-api.ts` over the existing `request` helper. Runtime-parse owned envelopes, UUIDs, positive counters, allowed states, nullable safe failure, attempts and result identity. Ignore additive fields; reject malformed or wrong-report/job responses. Do not render the optional narrative payload in this issue. Extend `ReportDetail` parsing with `active_draft.id`, `active_draft.revision`, `current_dataset_id`, `current_metric_result_set_id` and `current_analysis_result_id`; validate their runtime shape and update existing frontend fixtures accordingly without requiring job fields in report listing summaries.

| Operation (under `/api/v1`) | Request / response used |
|---|---|
| `GET /reports/{reportId}` | Existing report detail with draft and current references |
| `POST /reports/{reportId}/analysis-jobs` | `{ expected_revision, dataset_id, metric_result_set_id }`, `Idempotency-Key`, `202 { data: detail }` |
| `GET /reports/{reportId}/analysis-jobs?limit=25&cursor=…` | Existing summary collection and `{ limit, has_more, next_cursor }` |
| `GET /reports/{reportId}/analysis-jobs/{jobId}` | `200 { data: detail }` |
| `POST /reports/{reportId}/analysis-jobs/{jobId}/retry` | `{ expected_attempt_count }`, `Idempotency-Key`, `202 { data: detail }` |

Use actual field names, not older prose aliases such as expected-draft-revision or expected-attempt-ordinal. Add safe analysis error handling for `job_not_retryable` and contextual revision/idempotency conflicts without changing existing import-specific messages. Render allowlisted local failure messages for `provider_timeout`, `provider_unavailable`, `provider_refusal`, `incomplete_response`, `invalid_structured_output`, and `stale_result`; unknown codes use generic failure guidance. Never echo arbitrary server messages, result text or raw errors. Local type validation does not replace backend authorization.

Alternative: fetch directly in components or infer state from the report stage. Rejected because response validation and safe errors already belong in clients, and stage cannot convey attempts/failure state.

### 2. Separate route and explicit navigation preserve import edits

Add a small App Router server wrapper at `app/reports/[reportId]/analysis/page.tsx` and a client controller/view in that directory. Add an accessible “Analysis” link from the import page and confirmed review panel; navigation is always explicit. Keep import review state isolated and do not remount it as a side effect of polling. Update static import copy that says analysis has never started to describe confirmation separately from analysis, so revisiting after analysis does not show a false claim.

Only enable Analyze after complete recovery with current dataset/metric IDs, active draft revision and `analysis_ready`, no current matching job, and no unresolved command. Block unsupported/unconfirmed text input with review guidance. Unknown stages or inconsistent references fail closed with refresh guidance. Matching failed jobs use eligible Retry analysis; matching active jobs disable mutations; matching completed jobs show Completed. Changed inputs can offer a new Analyze command once the server reports readiness. Review/editor/version behavior is deferred.

Alternative: mount analysis polling inside the mapping form. Rejected because a dedicated status route can recover after reload without disturbing unsaved mapping edits or mixing form state with background work.

### 3. Recover an applicable job by persisted references, not list position

On entry/reload/explicit refresh, read report detail, then sequentially page job summaries and read candidate details in server order. Request at most one history page or candidate detail at a time; validate report/job parent identities. For queued/running/failed candidates, visible current-input matching requires identical dataset, metric set, active draft ID and captured draft revision. This is a conservative UI check; the backend alone checks the complete semantic identity. A succeeded candidate establishes attached completion only when its non-null `result_id` equals the report's current analysis reference and its dataset/metric/draft IDs match; do not require the old captured revision to equal a later narrative-only draft revision when the server still marks that result current.

Choose the first applicable candidate in server order. Continue beyond page one until found or history is exhausted; retain the newest historical detail only as clearly labeled earlier-analysis feedback. An earlier historical job cannot enable Retry or establish current completion. Re-read report references after recovery; if they changed, discard the recovery and restart once. If instability continues, show “Report changed; refresh status” with mutations blocked instead of looping indefinitely. Detect repeated/malformed cursors and fail safely. If stage is `analysis_pending` but a matching job cannot be established, show a reconciling/refresh state, not a fabricated empty or failed state.

Use the same recovery on window focus/visibility return to observe changes from another tab, and after conflicts. A known accepted job ID can be read directly for immediate feedback, but must still be reconciled against report data. No job ID or job state in local/session storage is authoritative; route/report plus backend reads suffice after reload.

Alternative: always select the first summary or persist a job ID in browser storage. Rejected because creation ordering, later retries and changed inputs make both unreliable. A backend current-job endpoint would simplify recovery, but is not necessary for this bounded frontend issue.

### 4. Poll status without replacing report content

Poll queued/running details with a self-scheduled timeout, initially every two seconds after the previous read settles. Read current report references in the same cycle. Keep one cycle in flight; clear timers on terminal outcomes, route/job change, auth loss and unmount. Pause while hidden; visibility/focus return performs recovery and resumes if active. After a recoverable read failure, retain “Last known: …; status could not be refreshed”, stop automatic polling and provide Refresh status. Do not turn a network failure into a persisted Failed job.

Tag asynchronous work with report ID, selected job ID and a monotonically increasing generation; verify generation before accepting responses. Prevent older attempt counts or older same-attempt states from regressing accepted status. On successful retry, increment the generation before applying the returned detail. Terminal outcomes trigger a report-reference read; report refresh failure remains a separate stale-status warning. If current references changed, run recovery and label old status historical. No cycle writes report narrative, objectives, form values, metrics or editor state; do not replace a whole shared report/draft store with a poll response.

Alternative: fixed intervals or router-wide refresh. Rejected because they permit overlapping reads or unnecessary subtree updates that can disturb local state. Two seconds is a documented implementation default, not a new environment variable or latency guarantee.

### 5. Freeze mutations and distinguish resubmission from job retry

Keep an in-flight ref as well as disabled controls. Before sending a command, capture payload, scope and `crypto.randomUUID()` key as one immutable pending operation. A create captures the reviewed report revision/dataset/metrics; a retry captures job ID and observed `attempt_count`. Retain the operation on network/invalid-response uncertainty and offer Refresh status or “Resend request” using exactly that payload/key. Do not allocate a fresh key on automatic rerender, timeout or click. GET reconciliation can resolve an uncertain create when a matching logical job is found; a retry is acknowledged when that same job has advanced beyond the captured count, including a retry that already reached terminal state. This is safe even if another tab won the same retry race.

Keep unresolved command state while this controller remains mounted. After a full reload, recover persisted status first; a later explicit fresh submission remains safe through backend semantic uniqueness and attempt compare-and-set. No secrets or source data need browser persistence. If input changes while a command is uncertain, block new submission until recovery establishes the old operation's outcome or the owner explicitly leaves that operation; do not replay its payload as new input.

For failed-job Retry analysis, require `failure.retryable`, fewer than three total attempts, visible current references and failed state. Treat backend retryability as authoritative; do not infer eligibility from failure code alone. `409 revision_conflict` and `409 job_not_retryable` end that command and trigger recovery without automatic retry; `idempotency_conflict` blocks resubmission and asks the user to refresh/review. `401` clears protected view and `404` shows owner-safe missing state, with no further work. Request-level retryability never means the analysis job itself is retryable.

### 6. Accessible feedback and meaningful evidence

Use existing Tailwind/button/focus conventions and shadcn-compatible composition without adding a visual system. Show status in text with a polite live region; use no fabricated progress percentage or decorative animation requirement. Explain disabled actions, show attempt count, provide review/back links, and focus a safe error summary after explicit action failure. Routine polling must not move focus. Test inert markup-like failures, narrow layouts and reduced motion.

Use Vitest/Testing Library with fake timers and deferred promises for race/cleanup behavior. Extend report fixtures with actual backend references and include reload/remount cases for every persisted state. The browser gate uses the existing browser tooling or available Playwright; no browser runner dependency is required by this plan. Record exact invocation or browser procedure and durable observations in the handoff, including reload, same logical job/attempt identities, real 401 and foreign-owner 404. Use existing deterministic backend test infrastructure for actual job transitions. Full seven-step browser coverage remains owned by integrated verification; this stage extends the create/import/confirm segment through analysis and retry.

## Risks / Trade-offs

- [History recovery can require many reads] → Sequential bounded pages, early stop on an applicable match, cancellable generations and explicit loading/error feedback. Do not silently cap history and claim no job.
- [Public fields cannot prove every semantic input attribute] → Conservative visible matching, server-derived stage/result references and authoritative backend mutation conflicts; never recreate the semantic hash or bypass a conflict.
- [State changes between reads] → Recheck report references, one automatic recovery restart, generation guards and explicit refresh if state remains unstable.
- [Existing report test fixtures omit runtime fields] → Update detail fixtures and parser tests alongside client additions; preserve summary parsing compatibility.
- [Authenticated browser setup is not a production login flow] → Use an isolated test-only principal override and fake provider/storage; report unavailable gates rather than weakening authorization.

## Migration Plan

No schema migration or new required configuration. Verify backend prerequisites first, then clients, route and recovery/polling, then frontend and browser gates. Rollback removes the route/navigation and frontend clients while preserving all persisted jobs, attempts and results; no destructive cleanup or job replay is needed. Record new commands or required variables in documentation if implementation introduces any.
