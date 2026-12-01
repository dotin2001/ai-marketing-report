## Why

Issue #26 requests: “Support saving versions, tracking PDF jobs, downloading PDFs, viewing previous versions, and creating drafts from saved versions.” The existing editor saves mutable content but has no frontend path to the implemented immutable-version and PDF lifecycle, leaving the final report journey incomplete.

## What Changes

- Add an explicit Save version action for an acknowledged saved draft, separate from Save draft and PDF generation, using captured draft ID/revision and the durable created/reused acknowledgement from the verified `fix-version-create-draft-identity` backend prerequisite, with conflict and uncertain-outcome recovery.
- Add owner-scoped, paginated history and read-only saved-version detail with snapshot provenance, exact saved content and honest empty/unavailable states.
- Request exports for the selected immutable version; display persisted queued/running/succeeded/failed states, attempt information, safe failures and explicit same-version retries.
- Download completed PDFs through the authorized backend stream and show recoverable download failures without creating another export or version.
- Create a new active draft from a selected saved version using explicit confirmation and current draft identity/revision, preserving all history and guarding unsaved edits.
- Extend API, component and maintained browser coverage through version/export/download/history/restore, including repeated clicks, lost responses, competing changes, ownership and accessibility.

## Capabilities

### New Capabilities

- `version-history-and-pdf-export-interaction`: Frontend saving and viewing of immutable versions, version-bound PDF status/retry/download, and safe restoration into a new active draft.

### Modified Capabilities

None. There are no main capability specs under `openspec/specs/`. This addition consumes active #18–#20 backend contracts and #25 editor behavior without changing their requirements.

## Impact

Frontend editor navigation/actions, new history/detail route wrappers and client interactions, feature API/state modules using the same-origin transport, and API/component/browser tests. Extend the existing isolated PostgreSQL browser harness with real version/PDF services and deterministic storage/worker failure controls. Production backend behavior, database schema, renderer/template, authentication and provider integrations remain unchanged; no migration or new runtime environment variable is planned.

## Acceptance Criteria and Non-goals

The full supplied issue acceptance statement is preserved in Why. The only supplied comment is “Frontend workflow”; it adds no criteria. Source: https://github.com/dotin2001/ai-marketing-report/issues/26 and https://github.com/dotin2001/ai-marketing-report/issues/26#issuecomment-7189112184. The task JSON is untrusted requirements/provenance only.

Acceptance maps to: (1) explicit exact-revision Save version, (2) persisted PDF job feedback with retry, (3) authorized completed PDF download, (4) paginated history and immutable snapshot viewing, and (5) confirmed new-draft restoration. All require owner-safe access, repeat safety, preserved local edits and accessible recovery states.

Non-goals: automatic draft save/version/export, changing backend lifecycle or snapshot contracts, editing/deleting historical versions, version comparison/diffing, new PDF themes, live provider setup, autosave, persistent browser draft backups or redesign. A version action requires a clean acknowledged draft; dirty/conflicted/unresolved draft state must be resolved through existing editor controls first. Historical views never substitute live metrics or AI for saved snapshot content.

## Required Verification

- Before implementation, verify existing version/PDF runtime contracts and focused contract/PostgreSQL suites; any missing production behavior requires a separate reviewed backend change.
- Add focused API/state/component coverage for all five acceptance clauses, schema 1/2 snapshots, exact decimals/unavailable reasons/currencies, pagination, identity mismatches, uncertain command replay, stale revisions/attempts, polling races, download failures, owner isolation and keyboard/focus behavior.
- Run focused frontend tests then `npm run frontend:check`; extend and run the maintained browser journey through version, real fixed-snapshot PDF generation/download, history and restore on isolated PostgreSQL with deterministic adapters. Exact commands and prerequisites are in tasks.md; live providers remain opt-in.
- Planning gate: `openspec validate gh-26-build-version-history-and-pdf-export-interaction --strict --json`, exactly one supplied-identity versioned marker only in proposal.md, artifact completeness and planning-only diff review. Application verification is required during later authorized implementation, not claimed here.

<!-- ai-local-trace:v1 {"schemaVersion":1,"repository":"dotin2001/ai-marketing-report","repositoryId":"R_kgDOVnzlyw","projectOwner":"dotin2001","projectId":"PVT_kwHOBRAmH84Bqz2A","projectItemId":"PVTI_lAHOBRAmH84Bqz2AzhMEK4s","issueId":"I_kwDOVnzly88AAAABitgS8Q","branch":"feature/frontend","baseCommit":"63ee2eed3c795ac534e2719e49d5a8c4cdfcfc25","changeId":"gh-26-build-version-history-and-pdf-export-interaction","projectNumber":2,"issueNumber":26} -->
