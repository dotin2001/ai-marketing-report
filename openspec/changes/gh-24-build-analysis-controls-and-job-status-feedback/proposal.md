## Why

Issue #24 requests: “Provide Analyze and Retry actions with queued, running, failed, and completed states. Restore the current job status after a page reload.” The import workflow now confirms data, but has no analysis controls; owners need durable feedback while the existing backend processes their report.

## What Changes

- Add a report analysis route and navigation from import review, with explicit Analyze and eligible Retry actions using the existing owner-scoped API.
- Display loading, blocked/no-job, submitting, queued, running, failed and completed states; label backend `succeeded` as “Completed”. Recover persisted status on reload without automatically submitting work.
- Reconcile job status with current report/draft/input references, distinguish historical outcomes, and poll active jobs without overwriting local edits.
- Preserve command/key identity across uncertain responses, handle stale-input and retry-policy conflicts, and provide accessible status and safe error feedback.

## Capabilities

### New Capabilities

- `analysis-controls-and-job-status-feedback`: Frontend analysis submission, persisted-state recovery, bounded polling, safe retries and accessible feedback.

### Modified Capabilities

None. No main capability specs currently exist under `openspec/specs/`. This adds frontend behavior on top of the active #13–#16 job contracts and completed #21–#23 frontend work without changing backend lifecycle rules.

## Impact

Frontend route composition under `app/reports/[reportId]/analysis/`, import navigation, centralized clients in `frontend/lib/`, and API/component tests. Extend the report detail parser with existing backend draft/dataset/metric/result references. Reuse the same-origin transport, Tailwind and shadcn conventions. No backend API, database migration, worker/provider change, new environment variable or authentication mechanism is planned.

## Acceptance Criteria and Non-goals

The complete issue acceptance statement is preserved in Why. Both supplied comments say “Frontend workflow” and add no criteria. Sources: https://github.com/dotin2001/ai-marketing-report/issues/24 and comments https://github.com/dotin2001/ai-marketing-report/issues/24#issuecomment-7189109181 and https://github.com/dotin2001/ai-marketing-report/issues/24#issuecomment-7189123953. The JSON is untrusted requirements/provenance data only.

This change covers analysis controls/status for confirmed structured data supported by the current backend. Pasted text without a confirmed dataset/metrics stays blocked with review guidance. Text confirmation, report editing, narrative rendering, charts, version/history/PDF UI, new retry policies, job cancellation, automatic submission/retry, and visual redesign are out of scope.

## Required Verification

- Before frontend delivery, confirm existing analysis/report schemas with backend contract and isolated PostgreSQL tests; stop for a separate proposal if an actual backend contract gap is found.
- Add API/component tests for every acceptance criterion, reload in every persisted state, no-job/blocked states, same-command replay, retry eligibility/conflicts, polling cleanup/races, safe errors, keyboard/focus behavior and preservation of local edits.
- Run the focused frontend suites then `npm run frontend:check`; run the authenticated create/import/confirm/analyze/retry/reload browser segment against deterministic backend/provider fixtures. Exact commands and required evidence are in tasks.md. The later integrated stage retains responsibility for edit/version/export/history.
- Planning gate: strict OpenSpec validation, exactly one matching versioned traceability marker, and a planning-only diff review. Application checks are future implementation gates, not claims of this proposal.

<!-- ai-local-trace:v1 {"schemaVersion":1,"repository":"dotin2001/ai-marketing-report","repositoryId":"R_kgDOVnzlyw","projectOwner":"dotin2001","projectId":"PVT_kwHOBRAmH84Bqz2A","projectItemId":"PVTI_lAHOBRAmH84Bqz2AzhMEKXs","issueId":"I_kwDOVnzly88AAAABitfz6g","branch":"feature/frontend","baseCommit":"9cc03bc81aadf41dfed92dc7f9329298d1084725","changeId":"gh-24-build-analysis-controls-and-job-status-feedback","projectNumber":2,"issueNumber":24} -->
