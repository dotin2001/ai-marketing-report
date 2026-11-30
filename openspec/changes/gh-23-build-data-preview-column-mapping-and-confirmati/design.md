## Context

See proposal.md for motivation and issue provenance. Read-only discovery found a functioning Next.js import route in `frontend/app/reports/[reportId]/import/`, raw preview rendering in `report-import.tsx`, same-origin transport in `lib/api-client.ts`, typed intake/preview functions in `lib/sources-api.ts`, and Vitest/Testing Library coverage. The page explicitly defers mapping and confirmation. `project.md` still opens with a foundation-era status, but implemented source and tests establish the actual baseline.

The backend has revisioned PUT configuration, POST validation and POST confirmation in `backend/app/api/sources.py`. `ImportReviewServices` checks current source/checksum/configuration/period, persists full issues and returns stable warning UUIDs. `ImportConfirmationServices` supplies exact-input, idempotent confirmation with atomic dataset/KPI creation. `process_csv` and `canonical_data_identity` already produce canonical rows and a deterministic digest. Dataset reads support recovering persisted confirmation status. There is no GET saved configuration, and `ImportValidationDetail.preview_identity` is optional and unpopulated with no normalized sample. The default principal dependency returns 401 without authenticated integration or a test override.

## Goals / Non-Goals

**Goals:** Compose an accessible review panel into the current intake route, keep the backend authoritative, preserve unsaved changes, and make confirmation eligibility a function of exact server review evidence.

**Non-Goals:** Backend implementation in this frontend change; schema migrations; implementing text review confirmation; browser normalization/arithmetic; new ingestion paths, auth providers, analysis/editor/history/PDF UI, or a redesign. Keep existing text intake available with its unvalidated-claims label.

## Decisions

### 1. Separate backend prerequisite and frontend delivery

`project.md` requires separate focused backend and frontend changes and completion of a dependency stage before the next. Therefore this plan defines the integration contract below but does not authorize implementing its backend additions here. A separately proposed, reviewed, applied and verified backend change is a hard prerequisite to task group 2. Do not hide the gaps with production mocks or derive normalized values in JavaScript. Backend contract tests, isolated PostgreSQL results and generated OpenAPI must prove the following contract before frontend work starts. If that prerequisite changes these fields, revise this proposal before implementation.

Required prerequisite contract (proposed additions, not observed endpoints):

| Operation | Required integration shape |
|---|---|
| `GET /api/v1/reports/{report_id}/sources/{source_id}/import-configuration` | `200 { data: null }` for an authorized current CSV with no configuration, otherwise `{ data: ImportConfigurationDetail }` with current revision, mappings and settings. No mutation. Unknown/foreign/non-current source pairs use the same safe 404. |
| Existing configuration GET/PUT representation | Add nullable `confirmed_import: ConfirmedImportDetail` indicating only a still-current confirmation for this source, configuration revision, policy and report period. Preserve existing `confirmed: false` compatibility; the UI uses the explicit current confirmation rather than that legacy literal. This avoids forcing confirmation merely to recover status or guessing freshness from raw preview. |
| Existing POST validation representation | Add nullable `normalized_preview` and populate `preview_identity` only when the complete revision has zero errors. Both are null on blocked validation. Existing identity/count/issue fields and request `{ expected_revision }` remain unchanged. |

`normalized_preview` shape: `{ rows, total_records, returned_records, truncated }`. Rows are ordered by one-based `source_record_index` and contain `{ source_record_index, values, truncated_fields }`. `values` contains mapped canonical fields only, as display strings: ISO dates, trimmed campaign labels, uppercase currency, whole-count decimal text and exact spend decimal text. Unmapped measures are omitted and labeled “Not mapped” by the UI. `truncated_fields` explicitly names any shortened display value; `truncated` also covers omitted rows or shortened fields. The sample is unconfirmed and cannot be sent back as canonical input.

Reuse existing `SOURCE_PREVIEW_MAX_ROWS`, `SOURCE_PREVIEW_MAX_CELL_CHARS` and `SOURCE_PREVIEW_MAX_RESPONSE_BYTES` for the sample, with no new environment setting. Bound the serialized nested sample by the response-byte cap and include its metadata within that cap; omit complete rows as needed. Keep complete issue delivery and the existing explicit `413 validation_response_too_large` behavior. Never truncate issue evidence to fit a normalized sample. The backend performs full processing first and uses existing exact serialization without floating point. On zero errors, derive `preview_identity` as the hex canonical-data digest over the entire input, including checksum, mapping/policy/period revisions and all normalized rows, before display truncation. Its value must equal the confirmed dataset's `canonical_data_identity` for that input. Reuse the service's capture/process/recheck boundary, and return no preview for stale input. Reads and validation create no confirmation, dataset, metric set or jobs. New schemas must use Pydantic and generated OpenAPI and keep values out of issues, errors and logs.

This prerequisite makes the previously implicit normalization-review promise concrete. Alternatives rejected: showing normalized data only after confirmation fails the exact-reviewed-input invariant; client normalization risks divergent dates/decimals; resetting to revision 0 on revisit cannot recover saved state or safely handle lost writes. No main specs exist to modify; the prerequisite must add its own delta in a separate backend change while preserving #10/#11/#12 requirements.

### 2. Extend the existing import route and centralized boundary

Keep the App Router page shell and existing source intake. Replace the CSV “later step” notice with a dedicated Client Component such as `import-review.tsx` below raw preview. Separate its local state from upload/text controls. Use existing Tailwind tokens and accessible controls following `frontend/components.json`; native selects, buttons, checkboxes and semantic tables suffice without new dependencies.

Add `frontend/lib/imports-api.ts` for configuration GET/PUT, validation, and confirmation, sharing `request`, error normalization and runtime guards. Read current confirmation from the prerequisite representation; no new generic dataset client is necessary solely for this view. Ignore additive unknown response fields, but reject invalid identity, revision, enum, count, issue, warning, or preview structures. Values remain strings, including counts potentially beyond JavaScript's exact integer range. Do not cast an unknown response into a trusted type.

Use only canonical `/import-configuration`, `/import-configuration/validate`, and `/import-configuration/confirm` paths, not the backend aliases. Current request shapes are:

```json
{ "expected_revision": 0, "normalization_policy_version": "normalize-v1", "date_format": null, "mappings": [{ "source_column_ordinal": 0, "canonical_field": "date" }] }
```

The save response supplies the revision for validation `{ "expected_revision": 1 }`. Confirmation uses `{ "validation_id": "<uuid>", "expected_revision": 1, "acknowledged_warning_ids": [] }` and `Idempotency-Key`. The existing backend binds preview provenance through that validation identity; do not add an unsupported client `preview_identity` request field. Older foundation prose uses `configuration_revision` and additional preview request fields; preserve the actual strict runtime requests and document this reconciliation in the prerequisite's contracts.

Extend `api-client.ts`'s safe-code allowlist for `revision_conflict`, `stale_input`, `warning_acknowledgement_required`, and `validation_response_too_large`. Keep messages local and safe and structural errors mapped to controls by schema path. Domain issue locations are separate fields, not request paths. UI copies for unknown issue codes remain inert and do not bypass severity gates.

### 3. Editable mappings and review evidence

On entry, load report/current source and raw preview, then saved configuration/current confirmation. Initialize no-config mappings with unique exact canonical-header matches only; duplicate or unknown matches remain unmapped. These are local suggestions, never saved or confirmed automatically. Use ordinal identity even when headers repeat. A control per source column offers “Not mapped” and the seven canonical fields, preventing duplicate field assignments. Required dimensions and at least one measure are explained. Allow incomplete configurations to be saved/validated for authoritative missing-mapping issues; reject duplicate/out-of-range mappings locally and honor structural backend failures.

Expose date format as “ISO only/default” (`null`), explicit ISO (`%Y-%m-%d`), month/day/year (`%m/%d/%Y`) or day/month/year (`%d/%m/%Y`). Do not add locale/currency guesses or cell editing. Invalid source values require replacement through the existing immutable-source intake, not silent modification.

Use explicit “Save mapping”, “Validate data” and “Confirm reviewed data” actions. Validation is available only against a successfully saved clean revision. Render backend error/warning totals and whole-revision accounting explanation verbatim as inert safe response text; zero accepted rows before confirmation does not mean sample rows were dropped. Show all issues, including those outside the sample, with field, ordinal, record and related record labels. Do not promise a clickable cell target outside the bounded table. Error-free normalized samples appear separately from raw values with policy, revision, period, and truncation metadata. An empty bounded sample is distinct from an empty dataset and does not erase full-dataset counts.

Warnings receive individually labeled unchecked acknowledgements keyed by UUID. Mixed-currency copy explains partitioning, duplicate warnings explain both records remain included, and unmapped-column warnings explain exclusion from canonical calculations. Acknowledgements are specific to one validation and are never inferred from earlier clicks.

### 4. State, freshness and safe retries

Represent report/source identity, last persisted configuration, local mapping/settings, local edit generation, accepted validation, warning selection, pending command and confirmation separately. Derive eligibility: current source + clean saved configuration + matching accepted validation + zero errors + not blocked + non-null displayed normalized preview/identity + exact warning set + no pending command. A mapping/date edit immediately clears validation, acknowledgements, preview and eligibility, even before saving. Prior confirmed data may be labeled historical while local proposed edits are unsaved; do not claim the backend has changed until save succeeds.

Each asynchronous request captures report/source IDs, expected revision and edit generation; a sequence token or equivalent rejects older responses and prevents late requests from overwriting newer edits. Reset/retire review requests on source switch/unmount. Report refresh can update persisted facts but cannot reset local dirty fields. Confirmed success refreshes report and configuration; if the active source changed during an uncertain operation, retain the result only as the old operation's outcome and never mark the new source confirmed. Revisit uses current confirmation metadata; no automatic validation or mutation is required.

Use a synchronous in-flight guard as well as disabled controls for saves, validation and confirmation. Backend constraints remain the correctness boundary. Confirmation captures a frozen payload and UUID key; replay after network/response failure reuses both. A changed validation/revision/warning set creates a new command only after review. `idempotency_conflict` blocks blind replay; reconcile persisted state and require deliberate correction. A failed refresh after successful confirmation is a refresh failure, not a reason to submit confirmation again.

PUT configuration currently has compare-and-set but no implemented replay key. After an uncertain save, GET the saved configuration and compare normalized ordering of mappings plus exact settings to the attempted command. If it is the expected next revision with identical content, accept it as the persisted state, clear old validation, and require validation. Otherwise retain local edits and offer explicit “Reload saved mapping” or “Apply my mapping to current revision”; neither overwrites silently. A revision conflict follows the same comparison path. A validation transport failure can retry the same expected revision because the backend reuses persisted validation identities. Stale/revision/acknowledgement failures clear eligibility and require current evidence; oversized evidence requires source correction, not an endless retry.

### 5. Accessibility, trust boundaries and tests

Use semantic tables with captions and header scope, scroll containers at narrow widths, ordinal-aware labels, described-by links to errors, live regions for pending/completed actions, and focusable failure summaries. Keyboard flow includes warning checkboxes and retry/recovery controls. Confirmation's disabled explanation must remain readable. Preserve reduced-motion expectations without adding animation. Treat headers, cells, source labels and excerpts as plain React text; do not use HTML injection, formula execution or spreadsheet export. Never log review payloads or raw provider/error objects.

Use focused `frontend/tests/imports-api.test.ts` and `frontend/tests/import-review.test.tsx` plus existing import tests. Cover exact path/body/key behavior; malformed responses; empty/saved/confirmed states; duplicate headers and suggestions; all gates; warning UUID sets; out-of-sample errors; exact numeric strings; stale requests; source switches; uncertain saves; confirmation replay; `401`/safe `404`; keyboard/focus and untrusted text. An authenticated browser journey exercises real save/validate/confirm, a blocked fixture, warning acknowledgement, network uncertainty/replay, revisit and narrow-screen keyboard use. Browser tests complement the prerequisite's PostgreSQL evidence for atomicity and owner isolation. Tasks give exact commands and evidence requirements.

## Risks / Trade-offs

- [Required backend views do not yet exist] → Treat separate approved backend delivery as a hard gate. This plan is reviewable and fully specified, but is not permission to bypass stage order or build backend code here.
- [Preview-only arithmetic or sample validation would miss errors] → Consume full backend validation and exact server values, and test an error beyond the sample boundary.
- [Lost PUT response leaves revision uncertain] → Read and compare saved state before any further write; preserve local changes and expose explicit conflict choices.
- [Async responses enable confirmation for an older revision] → Bind responses to identity, revision and edit generation and clear eligibility on changes.
- [Authentication integration is absent in the default backend] → Use an isolated authenticated test override for browser evidence; production UI shows 401 and does not invent owner headers.
- [Old foundation API prose diverges from runtime] → Preserve existing strict mutation requests, add only prerequisite response/read contracts, and require OpenAPI-backed verification before frontend integration.

## Migration Plan

1. Independently approve, implement and verify the focused backend prerequisite and deploy its additive contracts. Do not begin frontend implementation until evidence passes.
2. Implement this frontend plan with those verified contracts. Record prerequisite change identity and checks in the implementation handoff. No environment variables or migrations are introduced by this frontend change.
3. Run focused, stage-level and authenticated browser checks, documenting any unavailable gate. Deploy the frontend only with compatible backend responses; malformed/missing preview evidence fails closed.
4. Roll back the frontend review panel independently if needed. Previously saved mappings, immutable sources and confirmed datasets remain in the backend; no data rewrite or schema rollback is part of this frontend rollback.
