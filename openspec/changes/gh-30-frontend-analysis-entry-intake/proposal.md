## Why

The backend preflight is implemented and verified, but the authenticated home still starts with the report list and a separate manual metadata form. This focused frontend delivery completes the reviewed Issue #30 contract `../gh-30-simplify-analysis-entry-upload-csv-and-enter-a-r-90ddbc42/` using the stabilized backend change `../gh-30-backend-analysis-intake-preflight/`.

## What Changes

- Make one CSV plus a bounded analysis request and Analyze the primary authenticated home entry, retaining report listing and manual creation as secondary paths and existing login return protections.
- Show unconfirmed backend suggestions, derived metadata, samples/counts and located clarification questions, with explicit re-preflight after corrections.
- Explicitly continue through existing idempotent report creation, unchanged CSV upload, mapping save and persisted validation; reuse existing import review for exact-revision owner confirmation and warning acknowledgement.
- Preserve local intent and completed-step identities during failures, ignore stale responses, reconcile uncertain saves and reuse exact mutation payloads/keys rather than duplicating reports or sources.
- Verify accessibility and the authenticated browser path plus editor/version/PDF regressions; update product journey/status and local documentation and record evidence for all eight unchanged parent acceptance criteria.

## Capabilities

### New Capabilities

- `analysis-entry-interface`: Frontend intake, inspectable clarification, safe persistence orchestration and explicit confirmed-data analysis handoff.

### Modified Capabilities

None. `openspec/specs/` remains empty; the parent contract and completed source/import/analysis/editor/history deltas remain normative. No persistence API or confirmation rule changes.

## Impact

Frontend home composition, focused client intake components, centralized API/state adapters, minimal import-review integration, component/API tests and authenticated browser harness/fixtures. Backend harness changes are test-only; backend runtime contracts stay fixed. Documentation: `project.md`, `docs/local-development.md`. No migration, new secret/environment setting, provider call, background job type, conversation API, session table or full cross-reload recovery.

This transfers parent tasks 3.1–3.8 and 4.1–4.3 after the backend verification recorded in its `verification.md`. All eight issue acceptance criteria are preserved. This proposal is ready for review, not evidence that UI or browser behavior is complete.
