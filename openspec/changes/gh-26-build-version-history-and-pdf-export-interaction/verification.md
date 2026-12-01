# GH-26 implementation verification

GH-26 implements all five issue clauses: explicit immutable version saving, persisted
PDF feedback/retry, authorized download, immutable history, and confirmed creation of
a new active draft. The separately authorized backend prerequisite is documented in
`../fix-version-create-draft-identity/verification.md`; this frontend stage adds no
further production backend behavior, migration, dependency or runtime variable.

## Acceptance and specification mapping

| Issue clause / specification | Implementation | Named evidence |
| --- | --- | --- |
| Save versions from an acknowledged exact draft | Editor Save version, fresh active-draft/reference preflight, explicit draft tuple and durable created/reused receipt | `report-editor.test.tsx`: `requires a clean acknowledged baseline and does not create PDF or PATCH`, `keeps edits typed during versioning dirty and replays the identical lost command`, `preflights active identity and preserves local fields on lifecycle/revision rejection`; `versions-api.test.ts`: `freezes command fields, checks receipt rather than reused source provenance`, malformed receipt/parent/schema cases; prerequisite PostgreSQL identity/reuse/CAS tests |
| Frozen mutation identity and uncertain recovery | In-memory frozen operation/parents/payload/key; synchronous exclusion; unresolved replay; definitive conflicts require explicit refreshed review | `version-actions.test.ts`: `excludes synchronous repeated clicks and freezes target/payload/key`, `retains lost-response commands for explicit identical replay`, `rejects changed-command identity and never submits merely on construction`, `requires a new reviewed command after a definitive conflict`; browser `lost version/export/retry responses retain commands and historical retry adds one attempt` and `lost restore replay returns original identity and does not replace a newer active draft` |
| Track PDF jobs and retry the same historical export | Version-scoped paginated history/selection, detail readiness, visible-tab two-second single-flight polling, nonregression and stale-read recovery, captured input/attempt retry | `versions-api.test.ts`: four persisted states, advanced acknowledgements, timestamps/attempt/file/parent/input guards, export-to-snapshot SHA-256/template verification; `version-detail.test.tsx`: `polls through terminal without focus movement and stops on read error/hidden/unmount`, `retains selected older export when history refreshes and uses detail for download readiness`, `retries the same historical export and replays a committed lost response`, `waits for an old in-flight read before reading a newly selected export`, load-more failure/nonretryable cases; browser historical retry and stale-attempt cases |
| Download authorized completed PDFs | Same-origin no-store authorized stream, metadata/type/length/signature/size validation, bounded incremental reads/cancellation, safe filename and Blob URL cleanup | `versions-api.test.ts`: `checks bytes, uses safe attachment and releases object URL even after click failure`, invalid delivery cases, `cancels before buffering oversized streams and parses safe JSON download failures`, `handles fragmented PDF signatures, safe fallback filename and aborted delivery without object URLs`; `version-detail.test.tsx`: not-ready refresh and authorization loss; browser complete journey/download and same-export retry/download |
| View previous versions | Cursor history, read-only snapshot panels, exact decimal/aggregate/currency/availability presentation, schema 1/2, saved AI/provenance, edited narrative, claims/limitations, chart declaration order and explained exact-table fallback | `version-history.test.tsx`: first/middle/final pages, retained pages, duplicate/cursor restart, empty/denied/report-switch cases; `versions-api.test.ts`: `retains exact aggregate strings, currencies, public AI provenance and saved chart order`, schema/absent-AI/text-only cases; `version-detail.test.tsx`: immutable saved text, exact values and missing/incompatible chart references, malformed detail; browser complete journey, legacy schema/text-only and keyboard pagination |
| Create drafts from saved versions | Fresh active tuple, explicit native-dialog confirmation, new intent after conflict, identical restore replay and post-acknowledgement active-ID reconciliation | `version-detail.test.tsx`: `confirms a fresh tuple, supports cancel/focus return and navigates to the current restored draft`, `replays exact restore and refuses to open a now-inactive restored draft`, `requires fresh confirmation after restore conflict and blocks nonretryable failures`; browser complete journey and competing/lost restore |
| Owner-safe access and inert content | Allowlisted local errors/field paths, 401/404 clearing, generation/mounted guards, no browser persistence or provider/source logging | API safe-error matrix 400/401/404/409/422/429/503 and malformed/network cases; history/detail denial/recovery cases; `ignores delayed saved reads after export authorization loss`; browser two owners/anonymous checks on version/history/export/detail/download; markup rendered as text |
| Accessible navigation, focus and layout | Guarded editor history links, polite statuses, focused action errors, restore initial focus/Tab wrapping/Escape/cancel return, visible controls and horizontally scrollable exact tables | Existing editor stay/discard/beforeunload tests; `version-detail.test.tsx`: `traps keyboard focus in restore confirmation and returns it on cancel`; browser narrow restore/cancel/confirm, editor keyboard flow and history pagination at 390×844 with reduced motion and no document overflow |

`snapshot-panels.tsx` renders only the selected snapshot. It never requests live KPI,
AI or source content. Historical charts use explained exact-value tables because
group/canonical compatibility metadata is absent; no binding is invented for legacy
snapshots. Current report reads are limited to version-save/restore concurrency checks.

## Reproducible environment and commands

The flow under test is create report → import CSV → confirm → analyze → edit/save
draft → explicitly save version → generate/download that version's PDF → reopen
history → confirm a new active draft. Node 22.23.2, repository-pinned packages and
PostgreSQL 18.6 were used. The browser plugin/skill is unavailable, so the maintained
regular Playwright workflow runs Chromium at `http://127.0.0.1:3025`, with its test
backend at `http://127.0.0.1:8025`. Desktop is 1440×1000; narrow is 390×844.

All database-bearing commands used `APP_ENV=test AI_LOCAL_DISABLE_DOTENV=1`, distinct
existing `DATABASE_URL`/`TEST_DATABASE_URL` values and `MIGRATION_DATABASE_URL` equal
to the isolated test target. Values are omitted. The fresh temporary local database
ends in `_test`; existing migrations upgraded it to `c17d4a0f8b21`. Harness startup
validates before migrations/truncation, starts local servers and tears them down.
Both required Chromium installations were present; no installation was necessary.
The setup and exact commands are documented in `docs/local-development.md`.

```sh
npm --prefix frontend test -- tests/versions-api.test.ts tests/version-actions.test.ts tests/version-history.test.tsx tests/version-detail.test.tsx tests/report-editor.test.tsx tests/editor-state.test.ts tests/editor-api.test.ts
npm run frontend:check
npm --prefix frontend run test:browser -- tests/browser/report-editor.spec.ts tests/browser/version-history.spec.ts
```

Focused frontend tests: **132 passed**. Full frontend checks: **330 passed** across
19 files, lint, TypeScript and production build. The maintained browser suite passed **12/12 tests** in its final complete run
(2.7 minutes), with no skips. The backend prerequisite record contains
**48 focused PostgreSQL tests** and **318 service-free backend tests** plus formatting,
Ruff, mypy and import checks. After harness extension, mypy and
`uv --cache-dir backend/.uv-cache --directory backend run pytest -q tests/browser/test_editor_harness.py`
passed; the fail-closed harness test passed without a running shared database.

Strict OpenSpec validation passes for both changes with zero issues and all four
planning artifacts. `parseTraceabilityMarker` was run against the original supplied
task JSON recovered from the planning command's recorded output: every supplied
identity field is unchanged, and only proposal.md contains the marker. The original
issue body and sole “Frontend workflow” comment were also read from GitHub; they
agree with all five acceptance clauses above. No Project/issue mutation was run.

## Fixed-version and count evidence

The browser complete journey compares the original snapshot identity and entire
snapshot before and after later draft edits and PDF creation. Saving produces one
version and no export. Generating/downloading/reopening leaves one version, one
logical export and one attempt. Restore changes active draft identity and increases
draft count from one to two, while those history/export counts remain unchanged.

An actual Playwright-rendered `report-v1` download is parsed with Python `pypdf`:
`IMMUTABLE_SAVED_MARKER` is present, `LATER_EDIT_MUST_NOT_ENTER_PDF` is absent, the
report-scope CTR exact string from the saved snapshot is present after whitespace
normalization, and CPC `0.15` is present. The renderer intentionally preserves exact
decimal strings; it does not round CTR to six places. The historical retry case
edits the current draft, forces the first attempt to fail, then succeeds with the
same export/input/version and exactly two attempts. Its PDF excludes the later draft
marker. Repeated clicks/lost responses reuse identical keys, keeping one version and
one export. Lost restore replay after a competing restore leaves the newer active
draft untouched and produces no fourth draft.

## QA observations and limitations

Meaningful history/detail/editor content and correct route identity were checked.
The normal complete journey asserts no page/console errors and no framework overlay.
Intentional aborted-response and authorization tests can produce expected browser
network errors; these are deliberate fixtures, not claimed as zero-network-error runs.
Playwright/Next emit benign terminal NO_COLOR/FORCE_COLOR warnings. Desktop/narrow
screenshots are outside the repository under `/tmp/mkt-gh26-version-*`; exact tables
scroll within their container and page width stays within the viewport.

During verification, readiness/URL waits and a mistaken rounded-PDF expectation were
corrected in tests. Real focus issues were fixed: capture the restore trigger before
disabling it, wrap Tab/Shift+Tab inside confirmation, and retain focusable status
controls while background reads run. React/TypeScript checks also caught and corrected
memoization/ref usage and a redundant narrowed-state condition. An existing import
focus assertion was made asynchronous with `waitFor`, retaining the same required
focus outcome while allowing its existing React effect to complete under full-suite load. The resulting behavior
has component and actual keyboard/browser regression coverage.

Commands and unsaved edits remain memory-only. Reload loses an unresolved command's
key; reads recover persisted history but never guess or automatically replay unknown
mutations. Other tabs' unsaved edits are not recoverable here; stale draft checks and
explicit confirmation protect later writes. Full Redis/Celery deployment delivery,
live OpenAI/storage, other browsers and additional viewport sizes are outside this
focused deterministic harness. Remaining read-race/error permutations use deterministic
API/state/component tests rather than duplicating every permutation in a browser.
No runtime environment variable, migration, dependency, commit, push, synchronization,
archive or deployment was introduced/performed. Backend production edits are confined
to the approved prerequisite and its documented breaking API cutover.

## Continuation verification (2026-12-01)

OpenSpec apply reports all 28 tasks complete. A fresh focused run reproduced an
editor validation-error focus assertion racing the React focus effect. The test now
waits for the specific error-summary alert to receive focus, preserving the same
accessibility requirement without changing application code. The focused command
above then passed all 132 tests; `npm run frontend:check` passed lint, TypeScript,
all 330 tests in 19 files and the production build. `git diff --check` and strict
OpenSpec validation for both GH-26 and its backend prerequisite passed. Browser
and PostgreSQL suites were not rerun for this test-only correction; their prior
evidence above remains historical. No synchronization, archive, commit or push ran.
