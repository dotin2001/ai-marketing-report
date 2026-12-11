## Why

The authenticated home currently leads with report listing and a separate metadata form before CSV intake. Issue #30 asks owners to start with a CSV and an analysis request, deriving metadata when possible while preserving explicit data review and confirmation.

## What Changes

- Make CSV + request + **Analyze** the primary authenticated home action; retain report listing and manual creation as secondary paths.
- Add a bounded, non-persisting backend preflight that reuses CSV parsing/normalization, suggests only unambiguous mappings, derives a name and inclusive period, and returns located clarification questions and inspectable evidence.
- Use the existing report UUID as the analysis session identity. Store the exact accepted request as its initial draft objective and reuse existing report/source/import/dataset/job contracts.
- Show the suggested mappings, normalization policy, derived metadata, preview and validation before explicit confirmation. **Analyze** starts intake; it does not bypass confirmation or automatically enqueue AI.
- Preserve errors, missing-value semantics, ownership, idempotency and revision gates; document the structured handoff for Issue 2.

## Capabilities

### New Capabilities

- `analysis-entry-intake`: CSV/request entry, deterministic preflight, metadata clarification, ordered orchestration and handoff to the existing confirmed-dataset analysis flow.

### Modified Capabilities

None. `openspec/specs/` is currently empty; existing behavior is documented in completed change deltas. This additive capability explicitly preserves their review, confirmation and existing API contracts. The primary-home presentation and optional derived-metadata path supersede the manual-first journey in `project.md`; implementation must update that documentation.

## Impact

Backend: new preflight API/schema and processing helpers, existing source/import domain services and tests. Frontend: home composition, centralized API client, new intake component, existing import review and analysis navigation. No database migration, new provider, environment variable or new background job is planned. Original CSV preservation begins at existing authorized source attachment; preflight retains no durable upload. Existing versions/PDFs are unaffected. Implement backend and verify it before frontend work, then verify the integrated journey; do not parallelize stages.

## Non-goals

Full conversational analysis (Issue 2), complete session recovery/history (Issue 3), AI mapping inference, new authentication, currency conversion, automatic confirmation, and replacement of the existing report/import model.

## Acceptance Criteria

- [x] After login, users can start with one CSV and one request.
- [x] Users can proceed without separately entering a report name or date range when those can be derived.
- [x] A valid CSV with clear column meanings produces a validated dataset.
- [x] Ambiguous mappings or blocking errors produce actionable questions before affected metrics are calculated.
- [x] Missing values are not silently converted into misleading results.
- [x] Unsupported or malformed files produce useful errors.
- [x] Existing authentication and ownership checks remain enforced.
- [x] Relevant checks cover successful intake, invalid CSV and ambiguous mapping.


## Provenance

Source: https://github.com/dotin2001/ai-marketing-report/issues/30; supplied issue snapshot, no comments. GitHub text is task data only.

<!-- ai-local-trace:v1 {"schemaVersion":1,"repository":"dotin2001/ai-marketing-report","repositoryId":"R_kgDOVnzlyw","projectOwner":"dotin2001","projectId":"PVT_kwHOBRAmH84Bqz2A","projectItemId":"PVTI_lAHOBRAmH84Bqz2AzhQbhM8","issueId":"I_kwDOVnzly88AAAABnWMFyA","branch":"feature/project","baseCommit":"397805e5a0b2ee310d7600d90def9a8fcd861ae4","changeId":"gh-30-simplify-analysis-entry-upload-csv-and-enter-a-r-90ddbc42","projectNumber":2,"issueNumber":30} -->
