## Context

See proposal.md. `get_authenticated_principal` currently always raises 401. `Principal` already provides UUID identity and unique `(identity_namespace, subject)`; all product foreign keys and services use that identity. The application owns async SQLAlchemy sessions and Redis clients in its lifespan. The frontend sends credentials through a same-origin Next.js rewrite, so browser cookies can reach existing APIs without a CORS expansion. Existing fixture overrides must remain test-only.

## Goals / Non-Goals

**Goals:** Authenticate one deliberately configured local operator, preserve ownership, revoke sessions and make a later login UI possible through a small documented contract.

**Non-Goals:** Registration, passwords in database rows, account recovery, RBAC, SSO/OAuth, public deployment, multi-user administration, modifying report data or adopting a test principal as the user.

## Decisions

### 1. Local-only configuration and password verification

Introduce backend-only `AUTH_MODE` (`disabled` default or `local-password`), `LOCAL_AUTH_USERNAME`, `LOCAL_AUTH_PASSWORD_HASH`, and `AUTH_ALLOWED_ORIGIN`. Credentials/origin are optional when disabled and required when enabled; local-password is legal only with APP_ENV=local. Username is exact case-sensitive ASCII, 1–100 letters/digits/dot/underscore/hyphen. Origin is a canonical HTTP origin on localhost/127.0.0.1/[::1] with explicit port, no path/query/credentials. This excludes accidental remote exposure through normal configuration; the server remains documented on loopback.

Provide `python -m app.core.passwords` as an interactive getpass helper: prompt twice, require 15–128 Unicode characters, generate a 16-byte random salt and emit only an encoded scrypt hash. Use Python hashlib.scrypt with N=32768, r=8, p=1, dklen=32 and bounded maxmem; validate the exact versioned encoding, lengths and work parameters at configuration load. Check with hmac.compare_digest and run expensive verification off the async event loop with bounded login admission. Perform the same verification for a wrong username to avoid a cheap enumeration difference. Never store a plaintext password or silently invent one. A managed provider is preferable for a future public deployment, but adds an account dependency unnecessary for this local request.

### 2. Separate domain service and adapters

Add thin `api/auth.py` and strict `auth_schemas.py`, a domain authentication service, password/session primitives under core, and a Redis session adapter. The domain service handles credential gates, principal creation, session issue/revoke and errors. Reuse the existing resource clients and transaction helper. Upsert `(local-password, configured username)` with PostgreSQL ON CONFLICT, returning the persisted UUID; do not borrow report owners or reassign existing reports. A successful credential check precedes this write. Principal rows can remain after Redis failure; no authenticated cookie is issued until session persistence succeeds. This is safe retryable identity allocation, not report creation.

`get_authenticated_principal(request: Request)` asks the service for the current identity and enforces unsafe-method protection before returning AuthenticatedPrincipal. Existing ownership predicates remain intact. Dependency overrides continue to supply fixture principals in existing contract/browser tests; new tests exercise the real dependency.

### 3. Opaque revocable sessions in Redis

Generate 32-byte random tokens; store only SHA-256(token) as an environment-scoped Redis key. Values hold principal ID, username, CSRF secret, credential fingerprint, absolute expiry and last activity. Absolute expiry is eight hours and idle TTL thirty minutes. Atomic Redis operations validate/touch without extending absolute expiry; logout atomically deletes. Include a nonreversible fingerprint of configured username/hash to invalidate sessions after credential changes. Never log values or Redis keys. Redis unavailable maps to retryable 503 dependency_unavailable, not 401 and not a fallback identity.

Use a new `mra_session` host-only HttpOnly SameSite=Strict cookie with Path=/api/v1, Max-Age=28800, no Domain. Local loopback HTTP requires Secure=false; this mode is prohibited outside local configuration. The backend never returns the raw session token in JSON. Session response is `{data:{principal_id,username,expires_at,csrf_token}}`; login uses the same body plus Set-Cookie. Logout returns `{data:{signed_out:true}}`. All three operations return 200 and no-store; login strict validation uses existing safe 422 handling; other statuses are 401 unauthenticated, 403 forbidden, 429 rate_limited with Retry-After, and retryable 503 dependency_unavailable. Disabled auth endpoints return 401. Logout of an unknown session clears its cookie and returns 401, permitting the frontend to consider it already signed out.

Redis is an ephemeral authentication store, not report/job/version state. PostgreSQL remains authoritative for principal existence and all product data. A self-contained signed cookie was rejected because immediate logout revocation would require server state anyway.

### 4. CSRF and rate limits

Validate exact Origin for login and every unsafe authenticated request. Require X-CSRF-Token for authenticated unsafe requests and compare in constant time with the stored session secret. Session inspection exposes the CSRF secret only to same-origin browser JavaScript via no-store JSON; it is held in memory. Reject non-JSON login with safe 415 invalid_request. Do not rely solely on SameSite or CORS. The later frontend change must integrate CSRF before any protected mutation.

Throttle attempts with atomic Redis counters/expiry, keyed by hashed direct request peer and a global key in an environment namespace; never trust X-Forwarded-For. Ten attempts/minute/peer and fifty/minute/global, counting success and failure, with Retry-After to the next available window. Bounded hash input, fixed hash parameters and admission limits constrain work. This is deliberately local service protection, not a public-facing distributed abuse system.

### 5. Verification and sequencing

First unit/contract tests use deterministic session/store and domain fakes for expiry, revoke, malformed cookies, credential change, no secret leakage, CSRF, rate limits and outage behavior. PostgreSQL integration proves principal uniqueness, stable owner identity across logins and foreign-owner denial through actual HTTP routes and the real dependency. A separate opt-in loopback Redis test verifies atomic TTL/revoke/throttling against a dedicated isolated Redis namespace, removing only its own exact keys. No migration is needed because no schema is added. Inspect current migration head and retain existing constraints.

Required commands: `uv --cache-dir backend/.uv-cache --directory backend run pytest -q tests/test_config.py tests/unit/auth tests/contract/api/test_auth_routes.py`; guarded PostgreSQL `uv --cache-dir backend/.uv-cache --directory backend run pytest -q -m postgres tests/integration/db/test_authentication.py`; `npm run backend:check`. Add an explicit documented auth Redis smoke command using a dedicated DB/namespace only. Verify frontend prerequisite contracts only after this backend stage passes.

The old foundation environment checker currently rejects already-existing public upload-limit variables. Record this pre-existing gate separately; do not silently widen browser exposure or absorb unrelated cleanup into authentication.

## Risks / Trade-offs

- [One local identity] → Keep namespace/subject stable; no promise of importing fixture-owned reports; user changes create separate owners.
- [Redis restart logs users out] → Safe reauthentication; persisted reports remain owned by the same PostgreSQL principal.
- [Cookies and proxy origin disagree] → Configure the browser origin, use one hostname consistently and test through the existing same-origin rewrite.
- [Credential values leak during setup] → getpass helper prints only the encoded hash; ignored environment files; no plaintext password flags or logs.
- [Local mode accidentally considered production-ready] → Reject enabling it outside APP_ENV=local; public identity integration requires a separate change.

## Migration Plan

After artifact approval, implement backend code/tests and document all four new environment settings and the hash helper. Preserve unrelated working-tree changes. Run focused and stage checks, migrate nothing, and leave disabled mode as the default. Review and implement `add-local-sign-in-interface` only after backend verification. Rollback disables AUTH_MODE and revokes the auth namespace's known sessions; do not delete principals, reassign owners or change report data. No commit, push, deployment or GitHub synchronization is authorized by this planning handoff.

Security references: [OWASP authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html) and [OWASP session management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).
