## Context

See proposal.md and parent contract `../gh-30-simplify-analysis-entry-upload-csv-and-enter-a-r-90ddbc42/` Decisions 3–4. Backend prerequisite `../gh-30-backend-analysis-intake-preflight/verification.md` records passing API/processing, isolated PostgreSQL handoff and stage checks. Runtime schemas are `backend/app/api/analysis_intake_schemas.py`; user-facing contract is `docs/analysis-intake-api.md`.

Read-only frontend inspection found:

- `app/page.tsx` composes ReportListing; `login/page.tsx` defaults to `/` and `safeReturnTo` allowlists explicit destinations.
- `lib/api-client.ts` centralizes same-origin transport, CSRF injection and normalized errors. `sources-api.ts` owns original File upload; `reports-api.ts` owns creation. `imports-api.ts` validates persisted identities and exposes configuration/save/validate/confirm.
- `ImportReview` already performs current saved configuration reads, exact revision validation, warning acknowledgement, save uncertainty reconciliation, frozen confirmation keys and stale-response suppression. It currently initializes validation to null and reads configuration on mount; merely mounting it after intake will not transfer the already requested saved validation.
- Existing component suites cover manual creation, import review, analysis and history. `playwright.auth.config.ts` selects authentication.spec.ts; default browser coverage includes editor/version/removal. `backend/tests/browser/auth_server.py` uses real authentication and disposable PostgreSQL, but intake storage responses need deterministic fake wiring.

## Goals / Non-Goals

**Goals:** Reduce initial required fields through the stable backend API, retain exact request/File identity through persistence and preserve existing confirmation/retry/freshness semantics.

**Non-Goals:** Backend runtime contract changes, redesign of unrelated pages, provider/AI mapping inference, new session tables, automatic confirmation/jobs, currency/unit conversion, full reload recovery, conversational analysis or session history. Read the installed Next.js docs and applicable frontend skills before writing code.

## Decisions

### 1. Focused authenticated home composition

Keep the page's read-oriented composition server-side, with a focused intake Client Component for File/request, corrections and state. Keep the current report list/manual links reachable as secondary content without moving them to an invented route. Reuse existing auth session inspection and safe sign-in navigation; no writes in effects/render. Preserve the existing created-report query behavior and default login destination.

Use the current site's controls/styles, file size limits and explicit helper text: Analyze previews data; confirmation and AI submission are later actions. Count request characters by Unicode code points rather than UTF-16 length so the 2,000-character client bound matches Python. Do not silently apply textarea truncation. Validate one nonempty CSV and request, retaining original textarea until submission and full accepted request afterward.

Alternative: redirect every login to manual report creation. Rejected because it retains the initial metadata burden and bypasses the requested primary entry.

### 2. Centralized typed preflight and inspectable review

Add `lib/analysis-intake-api.ts` using the shared `request('/analysis-intake/preview', {method:'POST', body})` transport. Encode the multipart body as a native Blob with a random boundary, escaped filename header and original File as a Blob part; let fetch derive the multipart Content-Type from Blob.type. Browser verification found that native FormData rewrites multiline text-field endings to CRLF, violating exact request preservation and creating a different initial objective. Blob parts preserve original request line endings and File bytes without changing the backend request schema. This is a frontend transport correction to meet the approved behavior, not an API or scope change. Parse every envelope field and check status/count/preview consistency, mappings, checksum, nullable metadata/validation and action enums. Reject malformed responses as safe invalid-response errors. Reuse existing bounded public types where their semantics match; do not cast advisory evidence into `ImportValidation` with fabricated UUIDs.

Render original columns/ordinals, editable canonical choices, supported date formats and optional explicit period controls, derived metadata/provenance, located questions and bounded raw/normalized samples. No local normalization, arithmetic, aliases or date guessing. Warnings remain warnings; blocking questions and missing validation block continuation. Changing File/request/mapping/date/period increments a local generation, clears evidence/eligibility, preserves answers and requires explicit re-preflight. An explicitly empty mappings selection is serialized as `[]`, distinct from initial omitted suggestions.

Alternative: reuse browser `suggestions()` as authoritative inference. Rejected because approved inference/full-file derivation now belongs in the backend.

### 3. Ordered persistence and seeded authoritative ImportReview

Capture one prepared intent containing File, complete accepted request, metadata, settings and checksum. On explicit Continue to data review, run existing creation → original upload → save configuration with `expected_revision: 0` → persisted validation in order. Keep report/source/configuration/validation identities and completed steps in memory. Stop on checksum mismatch or invalid response. Never auto-confirm or call analysis/version/PDF APIs.

Reuse ImportReview rather than duplicate its confirmation logic. Add minimal optional initial authoritative configuration/validation inputs or an equivalent explicit integration that validates source/checksum, report period, configuration ID/revision and policy before seeding. Preserve its default read-only mount behavior for existing import routes. Reconcile fresh configuration on entry without silently overriding local edits; discard stale seeded evidence. Pass a real report refresh callback and show only current saved evidence after persistence. A config/source mismatch forces current review rather than using preflight as a token. This resolves the observed validation-reset behavior without weakening gates.

After explicit confirmation, show returned dataset/metric identities and Continue to analysis linking the existing report route. The analysis page rereads current report/draft/dataset/metric identities and retains explicit start/retry controls. Issue 2 session identity remains report UUID, full request stays the initial objective, and objective/draft revision rules remain unchanged.

Alternative: redirect immediately after preflight or automatically confirm after saving mapping. Rejected because it would either lose pending File/evidence or bypass owner confirmation.

### 4. Local intent recovery without duplicate resources

Use explicit states for idle, preflighting, clarification, ready, creating, uploading, saving mapping, validating persisted data, awaiting confirmation, confirmed, failure/uncertain. Freeze separate create/upload commands and keys before sending. Reuse each unchanged command/key after response loss; keep earlier completed IDs and resume only the uncertain/failed step. Separate in-flight guards from asynchronous render state to suppress rapid clicks. Reconcile uncertain configuration by reading current saved mapping and comparing its revision/settings, using existing ImportReview recovery behavior when applicable. Validation can be explicitly rerun for the exact saved revision; it creates no new report intent.

After any potentially durable operation starts, lock File/request/settings until explicit restart. Explain that a partial report remains available, link its import route when known and never delete it automatically. A restart generates a new intent/key only after the owner decides. Auth expiry/403 clears stale credentials via shared transport, preserves in-page intent where possible and requires explicit resume after safe sign-in/session refresh; navigation/reload never auto-replays writes. Generations/identity checks ignore late preflight/persistence results. Preserve unsaved edits during read recovery. Complete File/key persistence across reload remains Issue 3.

Alternative: regenerate keys or rerun the whole chain on any failure. Rejected because accepted-but-unacknowledged writes could duplicate reports or sources.

### 5. Deterministic browser acceptance and documentation

Extend the authenticated harness with the real preflight route and deterministic fake storage/persistence responses as appropriate to the existing service architecture; retain real authentication/ownership boundaries and no live provider. Cover login → File/request → preflight → saved review → explicit warning-aware confirmation → analysis controls on desktop and narrow keyboard paths, plus invalid CSV and ambiguous mappings. Assert that initial intake never creates AI jobs, versions or PDFs. Retain existing editor/history/export browser regressions under the default config.

Update `project.md`'s stale foundation-only status and manual-first journey to accurately describe delivered application behavior and this entry. Update local-development docs with the secondary manual path, explicit confirmation boundary, commands and Issue 2 handoff. Record concrete evidence against each of the parent's eight unchanged criteria, including backend PostgreSQL evidence and frontend uncertain retries. Never treat file-existence status as acceptance evidence.

## Risks / Trade-offs

- [Additional home content obscures existing reports] → Primary intake followed by clearly reachable secondary list/manual content; no unrelated redesign.
- [Validation props accidentally bypass fresh review] → Verify full saved identity and make seeding optional; keep all existing review regression tests.
- [Session recovery loses File on navigation] → Preserve in-page state where possible, provide explicit partial-report recovery and document Issue 3 boundary; never replay automatically.
- [Late responses attach to restarted intent] → Generation/identity guards and in-flight suppression at every state transition.
- [Browser harness cleanup touches shared data] → Keep existing fail-closed disposable `_test` configuration and deterministic adapters.

## Migration Plan

No migration. Backend prerequisite is already additive and verified; enable frontend only against that API. Rollback home composition to existing ReportListing while preserving all reports/sources/versions. Test-only harness changes do not modify production services. Parent task 1.2 can be completed only after this concrete frontend change is approved and strictly validated; backend remains a separate delivery.

## Required Verification

From repository root:

1. `npm --prefix frontend test -- tests/analysis-intake.test.tsx tests/analysis-intake-api.test.ts tests/import-review.test.tsx tests/report-analysis.test.tsx`
2. `npm run frontend:check`
3. `npm --prefix frontend run test:browser -- --config playwright.auth.config.ts`
4. `npm --prefix frontend run test:browser`
5. `openspec validate gh-30-frontend-analysis-entry-intake --strict --json`
6. `openspec validate gh-30-backend-analysis-intake-preflight --strict --json`
7. `openspec validate gh-30-simplify-analysis-entry-upload-csv-and-enter-a-r-90ddbc42 --strict --json`

Browser commands require isolated PostgreSQL safety configuration and existing harness migrations; use deterministic storage/AI, no live providers. Run narrow checks before frontend stage checks, then integrated browsers. List failures/unrun checks and retain prior verified backend evidence before handoff. Do not synchronize or archive automatically as part of apply.
