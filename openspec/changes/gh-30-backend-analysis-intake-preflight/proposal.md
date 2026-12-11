## Why

Issue #30 needs CSV/request preflight before durable report creation so owners can start without manually entering derivable metadata. The reviewed issue contract `../gh-30-simplify-analysis-entry-upload-csv-and-enter-a-r-90ddbc42/` requires a separately approved and verified backend delivery before frontend intake can be implemented.

## What Changes

- Add authenticated, Origin/CSRF-protected `POST /api/v1/analysis-intake/preview` accepting one CSV, a nonblank request of at most 2,000 Unicode characters, and strict optional mapping/date/period options.
- Reuse bounded CSV parsing and full-record normalization to suggest only unambiguous canonical mappings, derive the display name and inclusive period, and return located clarification questions and unconfirmed bounded evidence.
- Keep preflight stateless: no durable file, report, source, dataset, metric, job or version is created. Preserve existing explicit persisted confirmation and ownership contracts.
- Verify handoff to existing create/upload/configuration/validation/confirmation services with PostgreSQL and deterministic storage fakes; document the runtime API and request/session identity handoff.

## Capabilities

### New Capabilities

- `analysis-intake-preflight`: Backend-only preflight request/response, conservative inference, safe clarification, full-data validation, limits, cleanup and compatibility with explicit persisted confirmation.

### Modified Capabilities

None. `openspec/specs/` is empty; the parent issue delta and completed source/import changes remain the behavioral references. Existing persistence APIs and confirmation semantics are preserved.

## Impact

Backend API schemas/router registration, a small domain orchestration service, processing helpers, unit/contract/PostgreSQL integration tests, and backend-facing API/local-development documentation. No frontend code, database migration, environment variable, secret, provider integration or background job is added. This transfers parent tasks 2.1–2.8 and design Decisions 1–2; frontend and integrated browser acceptance remain in the later dependent change. The parent's eight issue acceptance criteria remain unchanged and cannot all be marked complete by backend evidence alone.

## Verification

Run the parent's backend verification commands 1–3, including the isolated PostgreSQL handoff suite, plus strict validation of this focused change and the parent contract. Exact commands and expected evidence are in design.md and tasks.md. These are required future checks, not current passing results.
