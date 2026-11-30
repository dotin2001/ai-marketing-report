# Data preview, mapping and confirmation

## Delivered scope and prerequisite

Backend prerequisite `add-import-review-read-and-normalized-preview` is complete and verified separately; see its handoff for API shapes and PostgreSQL evidence. Backend typing repairs were explicitly approved by the user. Browser acceptance also identified and fixed an existing explicit-flush confirmation boundary within that prerequisite, with production-style regression fixtures.

The existing import route now includes a CSV-only review panel. It restores saved mappings/current confirmation without writes, offers exact unique-header suggestions with ordinal selectors and explicit date formats, validates only clean saved revisions, renders all located issues and bounded backend-normalized values, requires every warning UUID and confirms only the reviewed eligible revision. Pasted content retains its unvalidated-claims path. Raw preview labels no longer override persisted confirmation status.

No client normalization, KPI arithmetic, currency conversion, analysis, editor, immutable version or PDF controls are introduced. Existing native controls and Tailwind tokens are reused without dependencies, configuration or authentication-provider changes. This remains a frontend change; backend code belongs to the separate prerequisite.

## Contracts and recovery

`frontend/lib/imports-api.ts` uses centralized same-origin transport, credentials and runtime parsing. It accepts additive fields but rejects invalid UUIDs, revisions, enums, digests, issue/count inconsistencies, duplicate warning/mapping identities, non-string normalized values and malformed or mismatched provenance. Exact decimals/large counts remain strings. Nullable configuration and current confirmation are explicit.

Canonical paths and payloads:

- GET `/api/v1/reports/{report_id}/sources/{source_id}/import-configuration`: null or saved configuration, including nullable `confirmed_import`.
- PUT the same path: `{ expected_revision, normalization_policy_version, date_format, mappings }`, where mappings contain `source_column_ordinal` and `canonical_field`.
- POST `/import-configuration/validate`: `{ expected_revision }`. Successful full-input evidence has `preview_identity` and `normalized_preview`; blocked evidence has neither. Samples include full-input totals, bounds, row indexes and shortened-field labels.
- POST `/import-configuration/confirm`: `{ validation_id, expected_revision, acknowledged_warning_ids }`, plus required `Idempotency-Key`. No preview digest is submitted. Older foundation prose aliases are not sent.

Save/validate/confirm use synchronous in-flight guards. Input identity, request sequence and edit generation retire late responses. Edits immediately clear validation/acknowledgement eligibility while preserving fields. Source/report/period changes cannot attach old results to new input. Structural error paths are linked to mapping/date controls and error summaries receive focus.

Uncertain PUTs and revision conflicts require reading persisted configuration before any further write. Exact next-revision/settings/mapping agreement recovers the save; otherwise the owner chooses reload or reapply against the current revision without losing local edits. Confirmation response loss retains a frozen command and key; replay cannot silently replace either. A new command/key follows fresh review. Idempotency conflicts require recovery. Refresh failure after accepted confirmation is shown separately and retries only the read. Oversized validation evidence requires correction before another validation attempt.

## Automated verification

- Focused API/component/intake suite: **77 passed** across `imports-api.test.ts`, `import-review.test.tsx`, `report-import.test.tsx` and `sources-api.test.ts`.
- Frontend stage suite: **107 passed** across nine files. ESLint, TypeScript and webpack production build passed through `npm run frontend:check`.
- Backend stage gate: formatting, lint, mypy, 315 tests and import passed; two pre-existing PDF browser tests skip for missing Playwright-managed Chromium.
- PostgreSQL: required review/confirmation suite **15 passed**; expanded typing-repair/worker/PDF suite **47 passed**. Final fixtures use explicit flushing and no production storage/provider.
- Both changes pass strict OpenSpec validation. Proposal parsing through `scripts/ai-local/traceability.mjs` proves exactly one v1 marker with every original issue/Project/branch/base-commit field unchanged.

```sh
npm --prefix frontend test -- tests/imports-api.test.ts tests/import-review.test.tsx tests/report-import.test.tsx tests/sources-api.test.ts
npm run frontend:check
APP_ENV=test AI_LOCAL_DISABLE_DOTENV=1 npm run backend:check
openspec validate gh-23-build-data-preview-column-mapping-and-confirmati --strict --json
```

Coverage includes null/saved/confirmed revisit, duplicate headers and mappings, incomplete/header-only input, explicit dates, full-input errors outside samples, warning treatment/acknowledgement, exact strings/zeros/absent measures, malformed/oversized responses, safe 401/404/conflicts, edits during requests, out-of-order/source-switched results, uncertain saves, frozen replay, refreshed state and inert markup/formula-like text.

## Authenticated browser acceptance

Browser plugin was not available. The frontend-testing-debugging skill's permitted fallback used Python Playwright with installed `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`, headless, at **1440×1000** and **390×844**, with reduced motion requested. URLs were `http://127.0.0.1:3019` (frontend) and `http://127.0.0.1:8019` (test backend).

Temporary `/tmp/import-review-browser-server.py` uses real application routes/services and isolated PostgreSQL, with existing `get_authenticated_principal` dependency override and deterministic `FakeObjectStorage`. UUID test principals are created in the disposable database. A test-only cookie selects the owner, a foreign principal or the real unauthenticated dependency; no production authentication bypass or app route is added. `/tmp/import-review-browser-journey.py` drives the UI. No new environment setting is required: the ordinary frontend command is started with the already documented `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8019` and `--hostname 127.0.0.1 --port 3019`.

Observed journey:

1. Create a report through the browser form, attach `out-of-sample.csv`, correct the unmapped campaign column, save and validate. With a one-row preview bound, record 2 still reports blocking count errors; ambiguous dates are explicit. Confirmation remains disabled.
2. Select day/month/year, save revision 2, revalidate and observe the remaining invalid count. Replace the immutable source through intake with `corrected.csv`; the old review disappears.
3. Validate the new saved mapping after one deliberately aborted request. Failure is safe, focused and recoverable. Display the bounded normalized sample and all unmapped-column, duplicate-record and mixed-currency warnings. HTML-like and formula-like labels remain inert; duplicate source indexes remain distinct.
4. Acknowledge warnings using keyboard Space. Intercept confirmation, let the real backend commit, then abort the response. Retry with the keyboard and prove the exact key/payload is reused and dataset/metric identities are unchanged. Revisit restores persisted confirmation without a mutation.
5. At 390px, use native select typeahead (the supported headless macOS Chrome keyboard path), Tab, Enter and Space for date settings, save, validation, acknowledgements and confirmation. Tables scroll within their regions and the document has no horizontal overflow. Screenshots were inspected; a conflicting confirm-button background class found during inspection was corrected and verified.
6. Replace the source after confirmation and observe no saved configuration/current confirmation or confirmation eligibility. Foreign-owner and absent resources share safe 404; selecting the real unauthenticated dependency returns 401 and renders authentication-required state.

Page identity/content, absence of framework overlays, page errors, console health, semantic table captions, focus and responsive screenshot evidence were checked. Expected console messages include the pre-existing missing favicon (404), deliberately aborted validation/confirmation requests, and the explicit 401 exercise; there are no unhandled page errors.

Final synthetic fixture: report `1033e137-fa36-4a22-9242-becc69700ccc`, replayed dataset `64043e48-cab4-4bb0-9389-922667e28862`, metric set `e2f2351b-2883-4e8c-8aa1-fa0bba45ce4d`, canonical identity `94acfda684fa4b4391120c3f3cd0517168acf214a3e35acb359337dfa817b627`. Replay reused the same command/key; page-error list was empty. The complete final browser result is recorded in `/tmp/import-review-browser-result.json`; screenshots are `/tmp/import-review-desktop.png` and `/tmp/import-review-mobile.png`. Temporary scripts and screenshots remain outside the repository. Later stages still own analyze/edit/version/export/history browser coverage. Live OpenAI/S3 tests and additional browsers/viewports were not run.

## Planning and handoff boundary

The proposal-only review/stop clause in task 6.2 belongs to the original planning handoff. The user's explicit apply requests authorize this implementation and supersede that planning stop. The original proposal/spec/design and traceability identity remain unchanged. Backend and frontend stages were kept sequential and their evidence is recorded separately. No Project/issue synchronization, branch change, commit, push, merge, archive or deployment was performed.

Before archive, synchronize the active issue-linked frontend change separately:

```sh
npm run ai:local -- --sync-task --change gh-23-build-data-preview-column-mapping-and-confirmati
```
