# Backend verification

## Scope and approval

The user repeated the parent apply instruction after this focused backend proposal
was presented. That authorizes implementation of the reviewed backend delivery.
The parent remains the issue contract; this change implements its tasks 2.1–2.8.
Frontend implementation still requires its separately presented focused change.

## Delivered

- Strict authenticated stateless multipart preflight at `/api/v1/analysis-intake/preview`.
- Canonical-only suggestions, explicit date policy, full-record period derivation,
  located clarification and bounded unconfirmed raw/normalized review evidence.
- Exact-byte checksum/full request preservation, no persistence or KPI/job side
  effects, no-store success response, sanitized errors and upload cleanup.
- PostgreSQL continuation through existing idempotent create/upload, saved mapping,
  persisted validation and explicit exact-revision warning-aware confirmation.
- Backend API and local-development documentation; no migration, new environment
  variable, credential, provider integration or frontend code.

## Passing checks

1. Design command 1 (processing/preflight API plus parsing/normalization/KPI regressions):
   **86 passed**. Repeated after final cleanup hardening: **86 passed**.
2. Design command 2 (PostgreSQL intake/import-review/confirmed-import):
   **16 passed**. Repeated after strengthening stale-confirmation and unavailable
   metric assertions: **16 passed**.
3. `npm run backend:check`: format check, lint, typecheck, **390 passed / 184
   deselected**, and application import all passed. After final cleanup/test changes,
   format check, lint, mypy (**176 source files**) and the narrow 86-test suite passed again.
4. Strict focused and parent OpenSpec validation: passed with no issues.
5. `git diff --check`: passed.

PostgreSQL ran in a dedicated temporary cluster `/tmp/mra-gh30-intake-pg`, bound
only to loopback port 55440, with database `mra_gh30_intake_test`, `APP_ENV=test`,
and distinct application/test URLs satisfying the fail-closed test guard. Existing
Alembic migrations reached head before testing. No shared database was changed.
Tests used deterministic object-storage/auth adapters; no live provider was called.

An initial test collection error (reserved pytest parameter name) and a stream
cleanup test that relied on HTTP client's chunk preservation were corrected. The
stream test now injects actual incremental ASGI request chunks; it proves spool
creation before limit failure and cleanup afterwards. Formatting/type issues were
resolved before the passing stage checks. One check invocation used an incorrect
relative working directory; the required checks were rerun successfully from root.

## Remaining issue evidence

Frontend/component/build and both browser suites are not run in this stage.
Post-login entry, retained inputs, frontend retry keys, keyboard/narrow UI and
editor/version/PDF browser regressions remain in the dependent frontend change.
The parent's eight acceptance criteria remain unchecked pending complete evidence.
No synchronization, archive, commit or push was performed.
