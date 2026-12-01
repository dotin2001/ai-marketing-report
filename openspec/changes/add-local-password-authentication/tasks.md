## 1. Configure local credentials

- [x] 1.1 Add disabled-by-default local authentication settings and safe validators; test enabled/disabled, missing values, non-local rejection, exact origin and credential redaction in tests/test_config.py.
- [x] 1.2 Implement bounded scrypt hash creation/verification and interactive getpass helper; verify correct/incorrect passwords, malformed hashes, fixed parameters and no plaintext echo in tests/unit/auth/test_passwords.py.

## 2. Implement session and login services

- [x] 2.1 Add the Redis session adapter with hashed token keys, atomic idle/absolute expiry, credential invalidation, revoke and admission throttling; verify deterministic clock/store tests and isolated Redis adapter smoke tests, with no secrets in failure output.
- [x] 2.2 Add the auth domain service and transactional principal upsert; verify wrong credentials create no principal/session, repeated/concurrent valid logins reuse identity, and store failures cannot issue authenticated cookies.
- [x] 2.3 Add strict login/session/logout API models and thin routes, standard safe errors and no-store cookies; test all declared statuses, media types, unknown fields, generic 401, 429/Retry-After, 503 and generated OpenAPI in tests/contract/api/test_auth_routes.py.
- [x] 2.4 Wire the real principal dependency and unsafe-method Origin/CSRF gates; verify missing/tampered/expired/revoked sessions, spoofed headers, cross-site login, missing/wrong CSRF, protected source/job/version/export writes and disabled-mode 401 without weakening ownership.

## 3. Verify backend stage and document handoff

- [x] 3.1 Add guarded PostgreSQL tests in tests/integration/db/test_authentication.py exercising actual login and report routes without principal overrides; verify persistent identity, concurrent uniqueness, create/list/reopen, absent/foreign owner-safe 404 and no migration-head change.
- [x] 3.2 Run `uv --cache-dir backend/.uv-cache --directory backend run pytest -q tests/test_config.py tests/unit/auth tests/contract/api/test_auth_routes.py`, the guarded `uv --cache-dir backend/.uv-cache --directory backend run pytest -q -m postgres tests/integration/db/test_authentication.py`, isolated Redis smoke tests and `npm run backend:check`; record exact outcomes and unavailable gates.
- [x] 3.3 Document all four auth settings, the getpass helper, login/session/logout envelopes, CSRF header, local-only restriction, persistent owner identity and local startup in backend/.env.example, project.md and docs/local-development.md; verify no credential appears in frontend configuration or tracked local files.
- [x] 3.4 Deliver backend verification.md and revalidate this change with `openspec validate add-local-password-authentication --strict --json`; inspect scoped diff and leave the dependent frontend stage unimplemented until backend gates pass. Preserve existing unrelated changes and perform no commit, push, synchronization or deployment.
