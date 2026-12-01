## Purpose

Allow an explicitly configured local developer to authenticate and use owner-scoped report APIs without test-only identity overrides or anonymous access.

## ADDED Requirements

### Requirement: Local authentication is explicitly configured
Authentication SHALL default to disabled. Enabling local password authentication SHALL require `APP_ENV=local`, a nonblank username, a supported password hash and an exact allowed browser origin. Invalid or incomplete enabled configuration SHALL fail startup without exposing values. Disabled mode SHALL retain 401 for protected requests. No default credentials or client-supplied principal identity SHALL authenticate a caller.

#### Scenario: Local configuration is absent
- **WHEN** the application starts without enabling local authentication
- **THEN** existing protected APIs continue to return 401 without creating principals or sessions

#### Scenario: Local mode is enabled outside local environment
- **WHEN** local password authentication is enabled in test, development, staging or production runtime configuration
- **THEN** startup rejects that configuration with a safe setting-specific error

### Requirement: Login verifies credentials before establishing identity
`POST /api/v1/auth/login` SHALL accept only bounded username and password fields as JSON. Correct credentials SHALL create or reuse one persistent principal in a dedicated local identity namespace and issue a fresh session. Wrong username/password SHALL return the same 401 unauthenticated envelope without creating a principal or exposing credential details. Login attempts SHALL be bounded across processes: at most ten per direct peer address per minute and fifty globally per minute; excess attempts SHALL return 429 with Retry-After. Required storage failures SHALL return sanitized retryable 503 and SHALL NOT issue an authenticated cookie.

#### Scenario: Correct local credentials are submitted repeatedly
- **WHEN** the configured user logs in successfully more than once
- **THEN** each login uses the same persisted principal and a fresh unpredictable session, preserving the owner's prior reports

#### Scenario: Invalid credentials or excessive attempts
- **WHEN** credentials are wrong or login is throttled
- **THEN** no authenticated session is issued and the response is respectively generic 401 or safe 429 with retry guidance

### Requirement: Sessions expire and can be revoked
Login SHALL set a host-only HttpOnly SameSite=Strict cookie containing an opaque session token with at least 256 random bits, scoped to `/api/v1`. Session inspection at `GET /api/v1/auth/session` SHALL return only the authenticated principal ID, username, absolute expiry and a session-bound CSRF token in the data envelope, never the session token. Sessions SHALL expire after thirty minutes idle or eight hours absolute time. Logout at `POST /api/v1/auth/logout` SHALL revoke the current session and clear its cookie, returning a safe acknowledgement. Revoked, malformed, expired or unknown sessions SHALL fail authentication. Redis loss SHALL fail closed. Changing configured username/password hash SHALL invalidate existing sessions. Auth responses SHALL use Cache-Control: no-store.

#### Scenario: Session is reused after process restart
- **WHEN** the application restarts with unchanged configuration and an unexpired persisted session
- **THEN** the session resolves to the same principal without a new login or duplicate principal

#### Scenario: Logout or expiry invalidates a copied cookie
- **WHEN** a logged-out, expired or credential-invalidated session token is submitted again
- **THEN** protected requests return 401 and do not reveal report data

### Requirement: Cookie-authenticated writes require CSRF protection
Login SHALL validate an exact configured Origin and JSON media type. All cookie-authenticated unsafe methods, including logout and existing report/source/job/version/export writes, SHALL require the exact configured browser Origin and a session-bound X-CSRF-Token. Invalid or missing protection SHALL return 403 forbidden before domain mutation. GET/HEAD/OPTIONS SHALL never mutate report resources. Origin matching SHALL reject null, lookalike hosts and cross-site origins; forwarding headers SHALL NOT supply a trusted identity or origin.

#### Scenario: Cross-site or missing-token mutation
- **WHEN** a valid cookie is sent with a foreign Origin or missing/wrong CSRF header on a protected write
- **THEN** the request returns 403 without creating or changing report-domain resources

### Requirement: Authentication preserves ownership and redaction
The principal dependency SHALL resolve the authenticated session to an existing persistent principal and retain all existing owner-scoped domain checks. Client UUIDs, arbitrary cookies and headers SHALL NOT choose an owner. Foreign resources SHALL remain indistinguishable from absent resources. Credentials, hashes, cookies, session tokens, CSRF tokens and provider/storage internals SHALL NOT appear in logs, errors, browser storage, OpenAPI examples or public configuration. The raw session token SHALL NOT be persisted server-side.

#### Scenario: Authenticated owner requests another owner's report
- **WHEN** a legitimate local session accesses a report belonging to another principal
- **THEN** existing owner-safe 404 behavior remains in force
