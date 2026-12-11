# Frontend intake verification

## Scope and approval

The user explicitly applied `gh-30-frontend-analysis-entry-intake` after its concrete
proposal/spec/design/tasks were presented and after backend verification. This is
the separately approved frontend delivery required by the parent Issue #30 contract
`../gh-30-simplify-analysis-entry-upload-csv-and-enter-a-r-90ddbc42/`.

Delivered: authenticated CSV/request home entry, inspectable unconfirmed preflight,
editable ordinal/date/period corrections, explicit ordered report/source/configuration/
validation preparation, seeded exact-identity ImportReview, existing explicit
warning-aware confirmation, analysis navigation, frozen command/key recovery and
explicit restart. Manual creation/report listing and existing editor/history/PDF
paths remain available. Product status/journey and local-development docs are current.

Backend runtime contracts were not changed by this frontend delivery. The only new
backend edit in this stage wires deterministic storage in the browser auth harness.
No migration, new credential/environment setting or live provider was introduced.

## Required checks

| Command / check | Result |
| --- | --- |
| `npm --prefix frontend test -- tests/analysis-intake.test.tsx tests/analysis-intake-api.test.ts tests/import-review.test.tsx tests/report-analysis.test.tsx` | 98 passed, including new API/state/component tests and existing import/analysis regressions. |
| `npm run frontend:check` | Lint, TypeScript, 384 tests across 26 files and optimized production build passed. Repeated after browser-found fixes with the same passing results. |
| `npm --prefix frontend run test:browser -- --config playwright.auth.config.ts` | 4 passed: real auth/manual path, narrow login, CSV/request/lost-upload/confirmation/handoff, narrow malformed/ambiguous input. |
| `npm --prefix frontend run test:browser` | 16 passed: editor/concurrency/recovery/ownership/currencies/accessibility, report removal, immutable version/PDF/history/restore/retry, legacy snapshots and narrow history pagination. |
| Strict OpenSpec validation for frontend, backend and exact parent change IDs | Passed, no issues. |
| Backend browser-harness Ruff format/lint and mypy | Passed. |
| `git diff --check` | Passed. |

Browser tests used the existing fail-closed `_test` PostgreSQL configuration on the
dedicated loopback cluster at port 55440. Both harnesses migrate and reset only this
isolated database. Storage/auth/AI delivery are deterministic test adapters; the
workflow suite still renders and downloads actual PDFs from immutable saved data.

## Rendered QA

Browser plugin not available; repository Playwright was used. Chromium targeted
`http://127.0.0.1:3031` for real authentication/intake and
`http://127.0.0.1:3025` for existing workflows. Viewports: 1440×1000 and 390×844,
with reduced-motion preference enabled.

| Check | Evidence |
| --- | --- |
| Page identity | Correct title, default home destination, intake heading and explicit report analysis URL. |
| Meaningful content | File/request form, derived metadata, questions, original/normalized samples and saved-review controls visible. |
| Framework overlay | No runtime overlay in inspected screenshots; explicit overlay assertion in authenticated intake. |
| Console/runtime health | No uncaught page errors; expected aborted-upload and malformed-file network diagnostics are distinguished from app errors. |
| Screenshot / contrast | Desktop and full narrow review screenshots inspected; primary-button color conflict found and fixed. |
| Interaction proof | Initial Analyze creates zero reports/jobs; explicit continuation creates one report, lost upload retries the same key/source, warning acknowledgement gates dataset/metrics, and navigation starts no AI job. |
| Responsive / keyboard | Global width remains within narrow viewport; tables scroll in bounded regions; keyboard error focus, ordinal/date selection, acknowledgement, confirmation and navigation exercised. |

Screenshots are outside the repository:
`/tmp/mra-intake-desktop.png` and `/tmp/mra-intake-mobile-review.png`.

## Browser-found defects resolved

- Native FormData normalized request text line endings to CRLF. The first real
  multiline browser submission failed the exact-request check. The frontend now
  encodes multipart as a Blob containing original request text and File bytes;
  fetch derives Content-Type from Blob.type. Random boundaries and escaped filename
  headers preserve envelope safety. Backend schema/behavior are unchanged. Unit
  wire-body assertions and the real browser objective equality check pass.
- Labels wrapping a textarea/select were unreliable for exact label lookup after
  editing or when option text was included. Explicit separate label/control IDs
  fix this; the narrow keyboard flow passes.
- Base control `bg-white` conflicted with primary accent styling, producing white
  text on white buttons. Removed the conflicting base fill, inspected the corrected
  screenshot and added a browser primary-background assertion.
- Restart initially focused a still-disabled input before React committed the
  unlocked state. Focus now moves after that commit; the component regression passes.
- Duplicate-click testing now retains the same button element across its state/name
  change, exercising actual in-flight suppression rather than locating a retired label.

## Eight unchanged parent acceptance criteria

| Criterion | Evidence |
| --- | --- |
| After login, users can start with one CSV and one request. | Real authenticated browser login/default home and component required-input tests. |
| Users can proceed without separately entering a report name or date range when those can be derived. | Full-file backend extent/name tests plus browser derived metadata and continuation with no manual metadata form. |
| A valid CSV with clear column meanings produces a validated dataset. | Backend 16-test PostgreSQL handoff suite and real browser explicit persisted confirmation; dataset and metric references absent before confirmation and present afterwards. |
| Ambiguous mappings or blocking errors produce actionable questions before affected metrics are calculated. | Duplicate/unknown header and slash-date unit/component cases and real narrow browser correction/confirmation; no initial job submission. |
| Missing values are not silently converted into misleading results. | Prior backend mapped-blank/absent/zero/currency tests, exact numeric/absent UI samples and existing browser unavailable-metric/currency regressions. |
| Unsupported or malformed files produce useful errors. | Prior backend media/encoding/byte/record/response limits, malformed quote/NUL/empty cases; focused API error retention and real malformed-CSV error focus. |
| Existing authentication and ownership checks remain enforced. | Prior backend preflight auth/CSRF and PostgreSQL foreign/removed checks; real auth cookie/CSRF/logout/foreign cases and editor/version/PDF ownership regressions. |
| Relevant checks cover successful intake, invalid CSV and ambiguous mapping. | 98 focused tests, 384-test frontend stage, 4 authenticated browser and 16 workflow browser tests. |

Backend evidence is retained in
`../gh-30-backend-analysis-intake-preflight/verification.md`: 86 narrow tests,
16 PostgreSQL tests and the 390-test backend stage passed before this frontend work.

## Limits and checks not run

- Live OpenAI/object-storage providers are intentionally not tested; deterministic
  adapters are the required default. No live customer data was used.
- Browser coverage is Chromium at the two named viewports; Firefox/Safari and other
  viewport/device combinations were not run.
- Full backend and PostgreSQL stage suites were not repeated in this frontend
  stage; prior passing backend evidence is linked above. The changed test harness
  passed static checks and both real authenticated/browser flows.
- Repository `ai:local` workflow tooling tests/synchronization were not run; no
  workflow tool code changed. No commit, push, archive or GitHub Project update was
  performed.
- Complete cross-reload File/key/session recovery remains the approved Issue 3
  non-goal. In-page intent and exact retries are supported; reload never replays
  mutations, and owners can reopen retained partial reports through the import path.
