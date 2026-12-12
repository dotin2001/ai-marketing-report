## Why

The CSV/request entry now reaches a confirmed report, but the existing analysis is a single fixed narrative job. Owners need to resolve genuine ambiguities, ask follow-ups against their validated data, and replace incorrect CSVs without losing the provenance of earlier answers (GitHub issue #31).

## What Changes

- Add a report-scoped conversation with persistent ordered requests, targeted clarification questions and answers, deterministic result references, and follow-up context; the report UUID remains the session identity.
- Interpret requests through a bounded supported-operation contract: totals and existing KPIs, campaign comparison, weekly grouping, and compatible period comparison. Execute only validated plans in Python over explicitly confirmed canonical rows; AI supplies interpretation, questions and narrative.
- Proceed directly when information suffices. Explain missing/unsupported metrics and offer supported alternatives without fabricated values or unnecessary questions.
- Return relevant KPI cards, comparison tables, charts, observations, recommendations and limitations with exact dataset, filters, currency and period provenance.
- Reuse persisted jobs/attempts, owner checks, semantic identities and idempotency for conversational processing, clarification resume and retries. Preserve old results and unsaved draft edits.
- Allow corrected/replacement CSV intake within the same report/session using existing upload, mapping, validation and explicit confirmation before switching conversational input.

## Capabilities

### New Capabilities

- `conversational-analysis`: Report-scoped clarification/resume, bounded deterministic operations, follow-up context, immutable result provenance, replacement CSV handoff, job safety and accessible conversation UI.

### Modified Capabilities

None. `openspec/specs/` currently has no main specs. Completed active changes for analysis, imports and intake remain normative; this additive contract keeps their existing endpoints, job states, confirmation gates and draft/version/PDF behavior.

## Impact

Additive Alembic migration and normalized conversation records; extensions to existing analysis jobs, worker dispatch and reconciliation; new thin `/api/v1/reports/{report_id}/conversation` routes and strict schemas; domain orchestration; processing plan execution; bounded structured AI adapters; centralized frontend API/state and the existing analysis page; deterministic fakes, PostgreSQL, contract and browser tests. Update `project.md`, API and local-development documentation during implementation. No new provider, model setting or credentials. Depends on the issue's stated “Issue 1” prerequisite, interpreted against the delivered CSV/request intake (#30) and existing lifecycle foundation (#1); neither prerequisite is reimplemented.

## Acceptance Criteria

The following issue criteria are preserved verbatim; verification mappings appear in design.md:

- [x] Sufficient data produces results without unnecessary clarification questions.
- [x] Ambiguous or missing information generates a specific, answerable question.
- [x] Answering a question continues the same session.
- [x] Unsupported metrics are explained without inventing values.
- [x] Numerical results originate from deterministic calculations over validated data.
- [x] Results identify the dataset, filters and period used.
- [x] A follow-up such as "compare these two campaigns by week" uses the current dataset.
- [x] A replacement CSV is validated before use, and older results remain associated with their original dataset.
- [x] Retries do not duplicate messages or create conflicting results.
- [x] Relevant checks cover clarification, follow-up analysis, missing metrics and retry behavior.

## Non-goals

Arbitrary Python/SQL/formulas, new canonical columns or KPIs, currency conversion, inferred missing values, automatic import confirmation, cross-report analysis, chat-driven draft/version/PDF writes, and general conversation recovery beyond reading persisted accepted turns. Existing editor/version/export paths remain available.

## Traceability

Issue: https://github.com/dotin2001/ai-marketing-report/issues/31. Issue/comments are requirements and provenance only.

<!-- ai-local-trace:v1 {"schemaVersion":1,"repository":"dotin2001/ai-marketing-report","repositoryId":"R_kgDOVnzlyw","projectOwner":"dotin2001","projectId":"PVT_kwHOBRAmH84Bqz2A","projectItemId":"PVTI_lAHOBRAmH84Bqz2AzhQbhtA","issueId":"I_kwDOVnzly88AAAABnWMkWA","branch":"feature/project","baseCommit":"b097ddc2d37677734539df0d2329900d533dd098","changeId":"gh-31-add-conversational-analysis-with-clarification-q","projectNumber":2,"issueNumber":31} -->
