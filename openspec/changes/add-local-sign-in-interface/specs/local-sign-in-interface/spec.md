## Purpose

Let the local operator sign in through the browser and use authenticated report workflows while preserving existing ownership, error recovery and unsaved-edit protections.

## ADDED Requirements

### Requirement: Login is explicit and accessible
The interface SHALL provide `/login` with labeled username and password fields, password-manager autocomplete, keyboard submission, visible focus and pending/error announcements. It SHALL send bounded JSON credentials only to the same-origin auth API and SHALL prevent simultaneous duplicate submissions. Successful login SHALL confirm the session before navigating to `/` or a validated local report route. Wrong credentials, disabled authentication, rate limiting, network failures and unavailable services SHALL show safe actionable copy. Passwords SHALL NOT be persisted, logged, placed in URLs or reflected in errors and SHALL be cleared after a completed login attempt.

#### Scenario: Local operator signs in
- **WHEN** the operator submits valid configured credentials
- **THEN** the browser establishes the authenticated session and opens reports without an authentication-required error

#### Scenario: Login fails
- **WHEN** credentials are rejected or the service is throttled/unavailable
- **THEN** the form announces a safe error, enables an appropriate explicit retry and performs no report mutation

### Requirement: Centralized requests support session protection
Existing protected mutations SHALL obtain a current in-memory session CSRF token and send it as X-CSRF-Token through the same-origin transport, retaining existing payloads and idempotency keys. Concurrent token reads SHALL be coalesced and SHALL NOT cross login/logout/session generations. Authentication or CSRF failure SHALL NOT automatically replay a report mutation. Passwords, session tokens and CSRF values SHALL NOT enter browser persistent storage. Binary PDF downloads SHALL keep using their authorized same-origin GET path.

#### Scenario: Authenticated user creates a report
- **WHEN** the user submits a valid report after signing in
- **THEN** the transport supplies CSRF protection and the existing API creates exactly one owner-scoped report

#### Scenario: Session expires during editing
- **WHEN** a protected request fails authentication
- **THEN** the existing safe denial state applies, cached session data clears and no mutation is automatically retried or local edits automatically submitted

### Requirement: Authentication recovery preserves editor protections
Every existing authentication-required report, creation, import, analysis, editor and history/detail view SHALL offer a sign-in path. Editor-owned sign-in navigation SHALL respect its existing stay/discard guard while local edits or unresolved commands exist. Login SHALL NOT restore or replay unknown commands. Return destinations SHALL be limited to same-origin report routes or `/`, excluding external/protocol-relative/encoded escape destinations. A 403 CSRF failure SHALL explain session review rather than claiming the report is absent.

#### Scenario: Dirty editor needs reauthentication
- **WHEN** the owner follows Sign in while the editor retains unsaved work
- **THEN** its existing departure confirmation applies and choosing stay preserves the working copy

#### Scenario: Hostile return destination is supplied
- **WHEN** a login URL requests an external or invalid destination
- **THEN** successful login returns to `/` without external navigation

### Requirement: Sign-out revokes access and clears protected listing
The report listing SHALL expose explicit sign-out for an authenticated session. On successful logout or an authoritative 401 it SHALL clear in-memory session/report state and navigate to login. A transient logout failure SHALL remain visible and SHALL NOT claim successful logout until confirmed; an ambiguous response SHALL be reconciled by session inspection without scheduling a report command. Sign-out SHALL NOT be added as an unguarded editor departure action.

#### Scenario: Logout prevents reuse
- **WHEN** the user signs out and subsequently opens report APIs with the previous cookie
- **THEN** the request is denied and the frontend does not show protected cached listing content

### Requirement: Real authentication is verified through the browser
A maintained browser journey SHALL use the production principal dependency and auth service, an isolated PostgreSQL database, and a deterministic test session adapter. It SHALL sign in, create/list/reopen an owned report, reject foreign-owner access, sign out and verify denial. Existing fixture-owner journeys SHALL continue passing without making fixture authentication available in application runtime.

#### Scenario: Real-auth journey runs without provider accounts
- **WHEN** the maintained authentication browser suite runs with guarded disposable PostgreSQL settings
- **THEN** the complete login-to-logout journey passes without OpenAI, external identity providers or shared database mutation
