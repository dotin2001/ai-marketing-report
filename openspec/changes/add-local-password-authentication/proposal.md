## Why

The documented local startup succeeds, but every report API returns 401 because the principal dependency always rejects requests. Local users need an explicit authenticated identity to create and reopen their own reports.

## What Changes

- Add opt-in single-account password authentication for local development with login, session inspection and logout under `/api/v1/auth`.
- Verify a configured password hash; create/reuse a PostgreSQL principal only after successful authentication. Preserve every existing owner filter.
- Issue opaque, expiring HttpOnly session cookies backed by Redis, revoke sessions on logout, protect cookie-authenticated writes against CSRF and throttle failed login attempts.
- Keep unconfigured deployments unauthenticated and reject this local-only mode outside `APP_ENV=local`.
- Document password-hash setup and test the real principal dependency without fixture identity overrides.

## Capabilities

### New Capabilities

- `local-password-authentication`: Configured local login, revocable sessions, CSRF protection and owner-scoped identity resolution.

### Modified Capabilities

None. No main specs exist under `openspec/specs/`. This fills the provider integration intentionally omitted by active report-management specs; their authorization requirements remain unchanged.

## Impact

Backend configuration, auth API/schema/domain modules, Redis adapter, application wiring, principal dependency, deterministic auth tests and isolated PostgreSQL integration tests. Reuses the existing principals table, unique identity constraint and Redis service; no migration or new runtime package is planned. New backend-only auth settings and a password-hash helper require documentation. No source/report/version mutation, ownership reassignment, default identity, registration, external provider, deployment or production-auth claim. Frontend login is a separate dependent change, `add-local-sign-in-interface`, implemented only after this backend stage passes.

Assumption for review: the immediate request concerns one local account, not a multi-user registration service. The user subsequently authorized implementation and local account provisioning.
