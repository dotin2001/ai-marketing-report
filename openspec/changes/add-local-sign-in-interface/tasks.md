## 1. Verify the backend prerequisite

- [x] 1.1 Require completed add-local-password-authentication verification and confirm runtime auth schemas, cookie path, CSRF/header/error behavior and no principal override; record the exact contracts before frontend edits.

## 2. Add login and session-aware transport

- [x] 2.1 Add auth-api.ts with strict login/session/logout parsing and safe errors; verify tests/auth-api.test.ts covers credentials/no-store policy, unknown/malformed responses, 401/403/429/503, coalesced reads, login/logout generation races and no persistent credential storage.
- [x] 2.2 Add `/login` Server/Client components using existing UI patterns; verify tests/login.test.tsx covers labels, autocomplete, keyboard submit, duplicate exclusion, password clearing, pending/error focus, lost-response session check and safe report return routes.
- [x] 2.3 Integrate CSRF preflight into centralized unsafe JSON/FormData requests without auth recursion or header/key changes; verify tests/api-auth.test.ts covers existing create/save/source/analysis/version/export/restore payloads, concurrent token reads, late denial, 403 recovery and zero automatic mutation replay.

## 3. Integrate existing workflow recovery

- [x] 3.1 Add explicit Sign in links in all auth-required views and route editor navigation through its existing guard; verify component tests preserve dirty fields/unresolved commands on stay and never implicitly save or replay after login.
- [x] 3.2 Add listing-only session identity and Sign out with authoritative clearing and ambiguous-logout reconciliation; verify report-listing tests cover success, 401, network failure, denied session metadata and protected cache removal without a dirty-editor exit.
- [x] 3.3 Adapt existing test-only session fixtures for CSRF preflight and retain principal overrides only inside their fixture harness; verify existing transport/component tests still assert their original ownership/unsaved/idempotency behavior.

## 4. Verify the frontend stage and browser journey

- [x] 4.1 Add a guarded real-auth browser harness and frontend/playwright.auth.config.ts on ports 3031/8031 with production auth routes/principal dependency and deterministic session storage; verify unapproved database targets fail before migrations/cleanup.
- [x] 4.2 Add tests/browser/authentication.spec.ts covering valid/invalid login, duplicate submit, create/list/reopen report, foreign-owner denial, logout/cookie replay, hostile return route and narrow keyboard focus; assert no credential values in browser storage or app logs and no fixture-principal override.
- [x] 4.3 Run `npm --prefix frontend test -- tests/auth-api.test.ts tests/api-auth.test.ts tests/login.test.tsx tests/report-listing.test.tsx tests/report-editor.test.tsx`, then `npm run frontend:check`; record all focused/full tests, lint/typecheck/build results and fix scoped regressions.
- [x] 4.4 With guarded isolated PostgreSQL settings, run `npm --prefix frontend run test:browser -- --config playwright.auth.config.ts tests/browser/authentication.spec.ts`, then `npm --prefix frontend run test:browser -- tests/browser/report-editor.spec.ts tests/browser/version-history.spec.ts`; record unavailable/skipped gates without live providers or shared data mutation.
- [x] 4.5 Update docs/local-development.md with exact login setup and browser commands, deliver verification.md, run `openspec validate add-local-sign-in-interface --strict --json` and review scoped diff; preserve previous configuration fixes and unrelated changes, and perform no commit/push/synchronization/deployment.
