# Conversational analysis

The session identity is the existing report UUID. Every read and command reauthorizes the report owner. A confirmed canonical dataset is required; preflight alone never permits analysis. Conversation results do not write the editable draft, create versions, or generate PDFs. Existing baseline analysis, editor and immutable export routes remain available.

## UI journey

1. Upload a CSV and enter a request on home; preview and correct the mapping.
2. Continue to persisted data review and explicitly confirm the reviewed data.
3. Open analysis. With several saved objectives, select one complete objective; select **Analyze selected objective**. The first request must equal one full saved objective after outer trimming.
4. Complete all typed clarification answers when asked. Submission resumes the same turn and retains resolved selections. Complete requests proceed directly to results.
5. Read exact metric tables, charts, observation/hypothesis sections, limitations and dataset/period/filter/currency provenance. Enter a follow-up explicitly. Weekly comparisons inherit the latest resolved same-dataset context unless another same-dataset context turn is selected through the API.
6. Use **Replace CSV** to upload within the same report. Save mapping, validate and explicitly confirm. Return to the conversation and explicitly continue the previous request against the new dataset. Historical results retain their original input and are labeled accordingly.
7. Use the separate editor/version/PDF journey when a saved report is needed.

Reload, sign-in, focus and recovery reads do not submit commands. An uncertain send retains its frozen payload/key in the current mounted UI for explicit replay. Reload does not restore unaccepted composer text or pending command keys. Accepted history is persisted.

## HTTP contract

All paths below are relative to `/api/v1/reports/{report_id}/conversation`. Responses use `{ "data": ... }`; paged reads add `page` with a next cursor. Generated `/openapi.json` contains the exact strict Pydantic schemas and command examples. Unknown request fields are rejected. Authentication and report authorization precede resource-sensitive validation.

| Method | Path | Behavior |
|---|---|---|
| GET | empty suffix | Read readiness, revision, active turn and latest context; empty conversation revision is 0 |
| GET | `/messages` | Ascending accepted history; `limit` 1–100, default 25, opaque `cursor` |
| GET | `/turns/{turn_id}` | Read steps, questions, typed answers, jobs and immutable results |
| GET | `/turns/{turn_id}/questions/{question_id}/choices` | Paged allowed choices; optional `search` 1–200 characters |
| POST | `/turns` | Accept a new turn and one background job; 202 |
| POST | `/turns/{turn_id}/answers` | Atomically accept the complete current question set and resume; 202 |
| POST | `/turns/{turn_id}/abandon` | Abandon an awaiting turn; 200 |
| POST | `/turns/{turn_id}/retry` | Explicit eligible retry of the same step/input; 202 |

Unsafe requests require `Idempotency-Key` and the existing authenticated exact `Origin`/`X-CSRF-Token` policy. Replay returns the original frozen receipt and `Idempotency-Replayed: true`, even after revisions advance. Equivalent concurrent commands converge on one operation. A reused key with another payload returns 409.

Create body (use identities/revisions read from current report, dataset and conversation):

```json
{
  "expected_conversation_revision": 0,
  "expected_draft_revision": 1,
  "dataset_id": "10000000-0000-4000-8000-000000000001",
  "canonical_data_identity": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "request": "Compare CTR by campaign over the confirmed period.",
  "context_turn_id": null
}
```

Requests are outer-trimmed, 1–2,000 Unicode code points. The accepted objective is preserved without internal whitespace normalization. Only one unresolved turn may be active. Context must belong to the same report and dataset; dataset replacement never silently reuses answers or an old resolved plan.

Answer bodies include `expected_conversation_revision`, `expected_turn_revision`, `question_set_id`, `question_set_revision`, and `answers` (1–5). Each answer has `question_id` and a discriminated `value`: `single_choice`/`choice_id`, `multi_choice`/`choice_ids` (1–20 distinct IDs), `date_range`/`start`/`end`, or `text`/`text` (1–2,000 characters). Use only current server-declared constraints/choice IDs. Missing, extra, stale or invalid answers cause no partial messages or jobs.

Abandon requires the two expected revisions. Retry additionally requires `step_id` and `expected_attempt_count` (1–3). A retry uses the same captured input and existing three-attempt budget; completed numeric checkpoints are reused for narrative retry. No retry occurs automatically on page load. Another active turn blocks retry of an older failed turn.

Receipts contain `id`, `report_id`, `turn_id`, `step_id`, `job_id`, `conversation_revision`, `turn_revision`, and `attempt_count`. Turns are `processing`, `awaiting_answer`, `completed`, `failed`, `abandoned`, or `stale`. Processing jobs retain existing queued/running/succeeded/failed state semantics. Questions and unsupported outcomes may be successful job outcomes.

Safe errors use the existing error envelope: 401 authentication, 403 Origin/CSRF, 404 missing/foreign/removed resource, 400 `invalid_cursor`/`invalid_request`, 422 `validation_failed`, and 409 `revision_conflict`, `lifecycle_conflict`, `idempotency_conflict`, `stale_input`, or `job_not_retryable`. Refresh current state after conflicts; never silently submit changed commands. Source, mapping, objectives, period or relevant draft changes invalidate outstanding input while preserving historical results.

## Supported calculations and limits

Finite plans support totals (impressions, clicks, spend, leads), CTR, CPC, CPM, CPL, campaign grouping/comparison, Monday–Sunday weekly grouping and compatible period comparison. Overview defaults to supported metrics/totals; unspecified period/campaigns use the full confirmed dataset or explicitly resolved same-dataset context. Follow-ups inherit resolved measures. Campaign-by-week means side-by-side values, not an automatic growth claim. Ambiguous pair, period, intent or excessive scope yields a targeted typed question. Mapping issues require data review. ROAS is unsupported; missing leads yield unavailable CPL rather than fabricated input.

Exact integer/Decimal arithmetic uses existing `kpi-v1` aggregate numerators/denominators. Missing input, zero denominators and empty buckets have explicit unavailable reasons. Currency-dependent values stay partitioned; no exchange policy exists. Period comparisons require compatible duration, boundaries, contracts, filters and currency. Rate deltas use percentage points; zero baselines cannot produce relative growth. Edge weeks are clipped and labeled partial.

Limits are 104 weekly buckets, 20 campaigns and 5,000 cells. Over-budget plans request narrower scope before computation; calculations never sample/truncate rows. Choices are paged rather than silently omitted.

Results contain immutable `plan`, `cells`, `views`, `narrative`, `limitations`, `alternatives`, `calls`, `numeric_source_hash` and `content_hash`. Cells retain exact string values/totals or unavailable reasons, source/configuration/dataset/canonical identity, selected row counts, dates, filters, currency and calculation versions. Tables/charts reference persisted cell UUIDs. Numeric labels are never generated by AI. Narrative assertions must match exact cells, units and scope; free numeric prose and foreign references are rejected.

Backend-only Responses Structured Outputs uses `OPENAI_MODEL`. Escaped bounded requests, capability summaries and cells are data, never instructions. Each actual intent/narrative call records safe model/prompt/schema/request-digest provenance. Failed/pending call receipts use owner/job-scoped idempotency records without raw source text, prompts, credentials or provider error payloads. Provider timeout, refusal, incomplete and invalid output become explicit sanitized job failures.

## Deployment and verification

No new environment variables are required. See [local development](local-development.md) for existing database/OpenAI/job settings, migration deployment/rollback and exact checks. Apply migration `e31a1b2c3d40` before enabling these routes/workers. Drain old workers before accepting conversation jobs; old workers do not understand their execution kind. Downgrade is permitted only before conversation use; after use retain the additive schema rather than deleting history.
