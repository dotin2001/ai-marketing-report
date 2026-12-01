## Context

See proposal.md and the backend prerequisite. `api-client.ts` is the centralized JSON fetch boundary with same-origin credentials and safe errors. Next.js rewrites `/api/v1/*` to the backend. Current auth states explain an unconfigured organization sign-in but provide no link. The editor owns unsaved navigation guards; automatic redirects would break that behavior. Root layout is a Server Component. Existing browser harness overrides principals for workflow tests; it cannot establish evidence for actual login.

## Goals / Non-Goals

**Goals:** A small local login page and session-aware transport that unlock existing workflows and preserve command identity.

**Non-Goals:** UI redesign, global redirects, persistent auth storage, automatic login, registration, client-chosen owner UUIDs, changing production backend contracts in this stage.

## Decisions

### 1. Implement only after backend verification

Require completed backend verification.md, stable generated auth OpenAPI and passing prerequisite tests. No backend schema/API implementation is folded into this stage. Read the repository's installed Next.js documentation before coding, and apply the Next.js, Tailwind and React skills for the touched areas.

### 2. Feature API and transport integration

Add `frontend/lib/auth-api.ts` for strict session/login/logout parsing and allowlisted local error copy. Use a narrow low-level auth fetch that does not recursively invoke CSRF augmentation. Maintain session metadata and CSRF token only in memory, with one in-flight session read and a generation increment on login/logout/401. Reject late results from prior generations. For unsafe feature requests, `api-client.ts` obtains a token then sets X-CSRF-Token using Headers so FormData boundaries and existing Content-Type/Idempotency-Key values are preserved. Caller headers cannot overwrite the authenticated CSRF value. Auth login/session calls are exempt from recursive preflight; logout needs token protection. Do not change GET/binary download behavior.

Surface 401, 403 forbidden, 429 rate_limited, 503 dependency_unavailable and malformed/network responses using bounded local copy. A 403 clears cached CSRF metadata and offers explicit session review; it never automatically resubmits a mutation, including uncertain version/export/restore requests. The session contains no raw authentication token in JSON, and the HttpOnly cookie remains browser-managed.

Alternative: localStorage bearer tokens or a hard-coded frontend owner. Both expose identity or bypass the real principal boundary. Always fetching a session for each write would work but causes unnecessary duplicated reads; coalesce and retain only current-generation metadata until authoritative invalidation.

### 3. Focused login UI and safe navigation

Add Server Component route `/login` with a small Client Component form matching existing cards/buttons and labels. Preserve username and clear password after every completed attempt. Pending submission excludes duplicates synchronously. On ambiguous login error, an explicit Check session action can inspect whether login committed; never automatically replay credentials. Login acknowledgement is followed by session inspection before navigation. Allow return targets only `/` or canonical `/reports/...` paths built/validated from known route segments and UUIDs, reject backslashes, controls, protocol-relative paths and escape encodings; default to `/`. Avoid a generic arbitrary redirect parameter.

Add Sign in links in each existing 401 view. The editor delegates the link through its existing departure guard if it retains local content or unresolved state; do not introduce a forced global auth redirect. Existing auth denial clearing remains authoritative. UI text explains local account configuration when login cannot be used; never expose server credential values or pretend registration exists.

Show username and Sign out only on the report listing after session inspection. Session metadata failure must not turn an otherwise authorized report list into an invented not-found state; render a recoverable session-control error. Logout confirmation clears metadata and listing then replaces route with `/login`. On lost logout response inspect session: 401 proves logout; authenticated response offers explicit retry; network error remains unresolved. Keep logout away from dirty editor controls to avoid introducing another unguarded exit.

### 4. Maintain fixture and real-auth browser coverage separately

Add an auth-specific Playwright configuration/harness on unused loopback ports (3031/8031) with the existing fail-closed database validation. It uses migrated isolated PostgreSQL, a deterministic session store implementing the backend adapter contract and actual password verification, auth routes and principal dependency. No principal dependency override. Credential fixtures are test-only, generated from a known test password; no live account is needed. Seed a foreign principal/report through test-only database setup to exercise owner-safe denial. Never truncate a shared database.

Existing GH-25/GH-26 harness may adapt its test-only session inspection adapter to the new centralized CSRF preflight while retaining its fixture principal override. It must not add a bypass in production. Existing API tests need session-preflight fixtures rather than weakening CSRF handling. The auth journey proves login, one report creation, listing, reopening, logout, cookie replay denial, bad credentials, duplicate clicks, malicious return destination, narrow keyboard behavior and no credentials in browser storage/logs. Backend adapter tests own real Redis behavior; browser tests use deterministic storage to avoid a Redis account dependency.

## Risks / Trade-offs

- [Session expiry during edits] → Preserve existing dirty state and explicit reauthentication navigation; never auto-save/replay.
- [Cached CSRF belongs to another session] → Generation guards, clear metadata on auth boundaries and explicit recovery after 403.
- [Fixture harness hides auth bugs] → Separate real-dependency suite, with backend HTTP integration/Redis tests as prerequisites.
- [Return URL becomes an open redirect] → Known local route allowlist, strict decoding checks and hostile-input tests.

## Migration Plan

After separate approval and backend gates, add the route/API boundary and focused tests; then integrate CSRF and links, run all frontend checks, then auth browser and maintained editor/history suites. Document exact commands and local login setup in docs/local-development.md. No new public environment variable, migration, package, commit, deployment or Project action is planned. Rollback removes frontend auth controls only after disabling backend local auth; retain report data and owner identities.
