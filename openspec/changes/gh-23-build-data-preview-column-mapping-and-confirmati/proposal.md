## Why

Issue #23 requests: “Display sample data, column mappings, validation errors, and normalized results. Prevent confirmation while blocking errors remain.” The existing import page ends at an unvalidated raw preview; owners need an explicit, revision-safe review before their data can become analysis-ready.

## What Changes

- Extend the existing report import route with editable ordinal-based mappings, supported date-format settings, validation feedback, normalized samples, warning acknowledgement, and explicit confirmation.
- Consume an owner-scoped read of the saved CSV configuration and bounded normalized validation samples, once a separate focused backend prerequisite supplies those missing contracts.
- Keep blocking errors, dirty mappings, incomplete review, stale responses, failures, and retries explicit; preserve local edits and use the same confirmation command identity after response loss.
- Recover persisted configuration and confirmed dataset status on revisit without saving, confirming, or starting analysis automatically.

## Capabilities

### New Capabilities

- `data-preview-mapping-and-confirmation`: Accessible CSV review UI consuming revision-bound configuration, validation, normalized samples, and explicit confirmation contracts.

### Modified Capabilities

None. `openspec/specs/` currently contains no main capability specifications. This change adds to the active #10/#11/#12 contracts and completes the follow-on intentionally excluded by #22; existing confirmation, processing, and ownership invariants remain normative.

## Impact

- Frontend: `app/reports/[reportId]/import/`, centralized `lib/` clients and safe errors, component/API tests, Tailwind/shadcn conventions.
- Backend prerequisite: a separate reviewed backend change must supply saved-configuration retrieval and normalized validation samples before frontend implementation begins. Its required contract and verification are recorded in design.md. This change does not implement backend behavior or combine delivery stages. No database migration, new policy, provider, or environment variable is expected here.
- Dependencies: existing #21/#22 frontend and #10/#11/#12 import services. Current backend schemas use `expected_revision`, `validation_id`, and warning UUIDs; use those actual contracts rather than introducing incompatible aliases from older prose.

## Acceptance Criteria and Non-goals

Preserve the complete issue acceptance statement above: sample data, column mappings, validation errors, normalized results, and blocked confirmation while errors remain. The sole comment identifies “Frontend workflow”; it adds no further acceptance criteria. Source: https://github.com/dotin2001/ai-marketing-report/issues/23 and comment https://github.com/dotin2001/ai-marketing-report/issues/23#issuecomment-7189107795.

CSV is the structured mapping path. Existing pasted content remains visibly unvalidated claims; implementing the separately specified text review-confirmation API/UI is outside this issue. No analysis controls, editor, versions, PDF, replacement ingestion rules, currency conversion, arithmetic, authentication provider, or visual redesign is included.

## Required Verification

- Prerequisite evidence: backend contract and PostgreSQL integration tests prove owner isolation, configuration recovery, bounded exact normalized values, freshness, and no confirmation/calculation side effects from review reads or validation. Require that separate backend stage to pass before this frontend stage begins.
- Frontend API/component tests prove all issue criteria, error/warning gates, stale response protection, preserved edits, confirmation replay, and keyboard/focus behavior.
- Run focused tests before `npm run backend:check` and `npm run frontend:check`; run the authenticated browser review journey and PostgreSQL gates specified in tasks. Record blockers and all unrun gates.
- Planning gate: `openspec validate gh-23-build-data-preview-column-mapping-and-confirmati --strict --json`, exactly one matching versioned traceability marker, and a planning-only diff review. Application checks are future implementation requirements.

<!-- ai-local-trace:v1 {"schemaVersion":1,"repository":"dotin2001/ai-marketing-report","repositoryId":"R_kgDOVnzlyw","projectOwner":"dotin2001","projectId":"PVT_kwHOBRAmH84Bqz2A","projectItemId":"PVTI_lAHOBRAmH84Bqz2AzhMEKJE","issueId":"I_kwDOVnzly88AAAABitfk5w","branch":"feature/frontend","baseCommit":"83920be654f50221bfd4986c87995759397ad261","changeId":"gh-23-build-data-preview-column-mapping-and-confirmati","projectNumber":2,"issueNumber":23} -->
