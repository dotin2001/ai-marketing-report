# Local sign-in implementation verification

Implemented the approved dependent frontend stage after backend verification:
`/login`, session-aware same-origin JSON and CSV transport, sign-in recovery links,
listing-only sign-out, safe local return paths and editor departure protection.
No schema, migration or dependency was added. Test-only build isolation is documented.

## Browser evidence

Browser plugin not available; used the repository Playwright/Chromium workflow.
The flow under test is login -> create/list/reopen owned report -> sign out -> denied
cookie replay, plus the maintained import/confirmation/analysis/editor/version/PDF flow.

- New auth suite: **2/2 passed**, desktop 1440x1000 and narrow 390x844, reduced motion.
  Actual production auth routes and principal dependency, guarded isolated PostgreSQL,
  deterministic session storage; no principal override. Covers rejected/correct login,
  password clearing, duplicate keyboard submission, foreign-owner 404, login/create/
  reopen/logout, copied-cookie revocation, hostile return path and empty browser storage.
- Maintained editor/history suite: **12/12 passed** in the final isolated run (4.0 min).
  Includes actual fixed-version Playwright PDF render/download, exact snapshot strings,
  same-export retry, command replay, editor conflicts and history/restore accessibility.
- Screenshots `/tmp/mkt-login-desktop.png` and `/tmp/mkt-login-mobile.png` inspected.
  Correct URL/title, meaningful rendered UI, visible controls, no framework error overlay,
  no document-width overflow and no application page errors. Intentional invalid-login
  401 diagnostics and Next NO_COLOR/FORCE_COLOR messages are expected fixtures.
- Initial run alongside the full backend suite exhausted the pre-existing 60-second
  PDF journey timeout after download. The entire workflow suite passed on rerun by
  itself without changing assertions or increasing timeouts. Test locator mistakes
  were corrected; screenshots retain initial caret style to avoid mutating fields
  during hydration. Existing user's port-3000 dev server was left running; test builds
  use separate ignored output directories and loopback ports.

Commands (with documented isolated database settings and AI_LOCAL_DISABLE_DOTENV=1):

```sh
npm --prefix frontend run test:browser -- --config playwright.auth.config.ts tests/browser/authentication.spec.ts
npm --prefix frontend run test:browser -- tests/browser/report-editor.spec.ts tests/browser/version-history.spec.ts
npm --prefix frontend test -- tests/auth-api.test.ts tests/api-auth.test.ts tests/login.test.tsx tests/report-listing.test.tsx tests/report-editor.test.tsx
npm run frontend:check
```

Focused auth/editor tests: **39 passed**. Final `npm run frontend:check` passed
lint, TypeScript, **345 tests in 23 files** and the production webpack build,
including the new dynamic `/login` route. Existing feature transport assertions now
inspect real Headers and retain exact body/idempotency expectations. CSV's separate
XHR path includes the CSRF header and retains upload-progress coverage. Real session
API/state tests cover coalescing, generations, malformed metadata, safe status errors,
logout uncertainty, and zero automatic report mutation replay. Editor regression
proves session-review sign-in navigation uses Stay/Discard and retains dirty fields.

## Local account and limits

A unique generated password was configured for username admin in the ignored backend
local environment; only its scrypt hash is stored there. Real database/Redis login,
owned report listing and logout passed through both ASGI and the running HTTP backend
on port 8000. Running frontend `/login` on port 3000 returned 200. Credentials were
scanned out of all tracked/unignored files and are not recorded in these artifacts.
Local credential files are readable only by their owner. No report was created in
the user's application database by smoke checks; only its requested principal exists.

Production/development identity providers, registration and Firefox/Safari are outside
this single-account local change. Sessions/CSRF metadata stay out of browser persistent
storage; other tabs' unsaved work retains existing limitations. Live AI/storage provider
checks were not run; auth needs PostgreSQL/Redis only. Existing environment:check has
its previously documented stale frontend-upload-limit allowlist failure and was not
expanded into unrelated tooling work. No commit, push, archive, synchronization or
deployment was performed. Prior dotenv correction and unrelated user changes remain.

Both OpenSpec changes pass strict validation with zero issues; git diff --check passes.
The pre-existing Next development type-import paths were preserved after build generation.
