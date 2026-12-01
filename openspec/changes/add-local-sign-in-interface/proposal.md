## Why

The local application has no login screen or actionable path from its 401 states. Once `add-local-password-authentication` is implemented and verified, browser users need to sign in and use existing report actions through its session and CSRF contract.

## What Changes

- Add an accessible `/login` screen for the configured local account, with pending, rejected, throttled, disabled/unavailable and retry states.
- Add session-aware CSRF handling to the centralized API transport and explicit sign-in links from existing authentication-required views.
- Add sign-out from the report listing, safe local return navigation and no automatic replay of failed report mutations.
- Maintain a real-auth browser journey for login, create/reopen report, sign-out and rejected post-logout access.

## Capabilities

### New Capabilities

- `local-sign-in-interface`: Browser login/logout, session-aware requests and protected workflow recovery.

### Modified Capabilities

None in main specs. Existing editor/import/analysis/history denial and unsaved-edit protections remain authoritative.

## Impact

Frontend login route/client, a feature auth API module, centralized transport, links in existing auth states, listing sign-out, component/API tests and a dedicated real-auth browser harness. Backend production behavior belongs exclusively to prerequisite `add-local-password-authentication`; no migration, runtime package or new public secret/configuration is planned. Backend verification must finish before this stage starts. This is a targeted addition using existing styling, not a redesign, account registration or external sign-in provider. The user subsequently authorized implementation and local account provisioning.
