# Backend local-auth verification

Implemented the reviewed local-password contract. No schema, migration, dependency or
product ownership change. The existing dotenv startup correction is preserved.

- Focused command from tasks.md: 99 passed (configuration, password helper, domain
  lifecycle, Redis adapter, real principal dependency and API contracts).
- `npm run backend:check`: format, Ruff, mypy (165 files), 337 service-free tests and
  application import passed. Tests needing Chromium ran outside the sandbox.
- Guarded PostgreSQL test: 1 passed on a newly created UUID-named local `_test`
  database, migrated through c17d4a0f8b21. Actual login/create/list/reopen/logout
  HTTP paths used the real principal dependency; foreign-owner 404 and concurrent
  principal upsert uniqueness passed. No shared tables were changed.
- Redis smoke command from tasks.md: passed against a fresh UUID namespace, verifying
  idle TTL, absolute expiry, revocation and atomic throttling. Removed only exact
  test-owned keys; no Redis flush or key-pattern deletion.

API contract: POST login and GET session return 200 data with principal_id, username,
expires_at and csrf_token; raw opaque session token appears only in the HttpOnly,
SameSite=Strict, host-only `/api/v1` cookie. POST logout revokes and clears it. Auth
responses/errors are no-store. Invalid/missing credentials remain 401; unsafe Origin
or CSRF failures 403; JSON media-type failure 415; strict input 422; login admission
429 with Retry-After; storage failures retryable 503. Auth configuration remains
backend-only, disabled by default and prohibited outside local mode.

The existing environment:check failure (outdated public upload-limit allowlist) is
unrelated and was not modified. No GitHub synchronization, archive, commit, push or
deployment performed. Frontend is a separate dependent stage.

After local account provisioning, test configuration explicitly disables auth and
uses `_env_file=None` so the developer's enabled login cannot affect isolated tests.
The final full backend check passed again (337 tests). A local admin principal was
provisioned through the actual login service, not direct table/schema changes; real
Redis/database login, owned report listing and logout passed. The running server
on port 8000 also passed the same login/report/logout HTTP smoke. No generated
password or hash is recorded in this artifact; only the ignored environment file
contains the configured password hash.
