# Backend import review prerequisite

Completed change: `add-import-review-read-and-normalized-preview`. This is the separately implemented backend prerequisite for frontend #23. No application configuration, dependencies, schema migrations, GitHub state or issue trace markers were added.

## Delivered contracts

- `GET /api/v1/reports/{report_id}/sources/{source_id}/import-configuration`: `{ data: null }` for a current owned CSV without configuration, otherwise the current revision/settings and ordinal-ordered mappings. Missing authentication returns 401; absent, foreign, non-current and non-CSV source pairs return the same safe 404. The multi-query read serializes with report writes using the report row lock and fetches no storage content.
- GET/PUT configuration representations add nullable `confirmed_import` of the existing `ConfirmedImportDetail` shape while retaining legacy `confirmed: false`. GET checks current dataset ownership, source/checksum, configuration/revision, normalization policy, period/dates/revision and dataset identity. A successful PUT advances the revision and therefore returns null confirmation for that new revision.
- Validation adds nullable `normalized_preview: { rows, total_records, returned_records, truncated }`; rows contain `{ source_record_index, values, truncated_fields }`. Values are mapped-field display strings: exact counts/decimals, ISO dates, trimmed labels and uppercase currencies. Absent measures are omitted and zero remains explicit. Duplicate records retain distinct source indexes.
- Processing covers the complete input before sampling. Blocking errors return null preview and identity; warning-only results retain their warning UUIDs and review evidence without acknowledgement. The full-input `preview_identity` uses the existing canonical identity function and equals confirmation's canonical digest independently of display limits.
- Samples obey existing row/cell/response-byte settings, including nested sample metadata. Omitted rows and shortened fields are labeled; an empty bounded sample does not imply an empty dataset. Complete issues and existing safe `413 validation_response_too_large` behavior are preserved.
- Strict mutation requests are unchanged: PUT uses `expected_revision`, `normalization_policy_version`, `date_format`, `mappings`; validate uses `expected_revision`; confirm uses `validation_id`, `expected_revision`, `acknowledged_warning_ids` and required `Idempotency-Key`. No client-supplied digest is introduced.

Reads/validation create no confirmation, dataset, metrics, analysis job, version or PDF export. Explicit confirmation remains atomic and same-command/key replay retains the original confirmation, dataset and metric identities. Runtime Pydantic models generate OpenAPI; contract tests verify it.

## Verification repairs

The user explicitly approved repairing the pre-existing typing failures needed for the stage gate. Precise test annotations, nullable narrowing and defining-module imports replace ambiguous fixtures. Read-only protocol properties describe frozen canonical inputs and covariant response clients without changing runtime processing or provider behavior. No checker configuration was weakened; typed monkeypatches replace method-assignment suppressions in review race fixtures.

The real #23 browser journey uncovered an existing dependency on implicit autoflush: dataset commitment assigns the current dataset pointer, but metric authorization queries that pointer through SQL before production sessions flush it. Confirmation now explicitly flushes within the same transaction before metric authorization. Confirmed-import fixtures use production `autoflush=False`; success, concurrent replay and atomic rollback remain covered. This restores the approved confirmation contract without introducing a commit boundary or API behavior.

## Results

| Gate | Final outcome |
| --- | --- |
| Required contract files plus normalized-preview unit tests | 10 passed |
| Required review/confirmed-import PostgreSQL suites | 15 passed |
| Expanded PostgreSQL suites including PDF, analysis service and analysis worker tests | 47 passed |
| `APP_ENV=test AI_LOCAL_DISABLE_DOTENV=1 npm run backend:check` | Passed: formatting, lint, mypy (148 files), tests and import |
| Backend non-live test suite | 315 passed, 2 skipped, 148 deselected |
| Strict OpenSpec validation and diff whitespace check | Passed |

Two existing PDF browser tests skip because the Playwright-managed Chromium binary is absent. The #23 browser journey separately uses the installed Chrome executable. No live OpenAI or real S3 checks are needed or were run. Sandboxed pytest emits a non-fatal third-party `mirakuru` exit-cleanup permission error when enumerating processes; test commands exit successfully. PostgreSQL checks run with local network access.

## Reproduction and isolation

Use existing `APP_ENV=test AI_LOCAL_DISABLE_DOTENV=1` for strict test settings without loading a developer `.env`. Supply the distinct application `DATABASE_URL` and guarded disposable `_test` `TEST_DATABASE_URL`/`MIGRATION_DATABASE_URL` privately. Never print credentials.

```sh
export APP_ENV=test
export AI_LOCAL_DISABLE_DOTENV=1
# Supply DATABASE_URL, TEST_DATABASE_URL and MIGRATION_DATABASE_URL privately.
uv --cache-dir backend/.uv-cache --directory backend run alembic upgrade head
uv --cache-dir backend/.uv-cache --directory backend run pytest tests/contract/api/test_import_review_routes.py tests/contract/api/test_import_confirmation_routes.py tests/contract/api/test_datasets_and_metrics.py tests/unit/processing/test_normalized_preview.py
uv --cache-dir backend/.uv-cache --directory backend run pytest -m postgres tests/integration/db/test_import_review_service.py tests/integration/processing/test_confirmed_import.py
npm run backend:check
```

Dedicated local databases `marketing_reports_import_review_test` and `marketing_reports_import_review_final_test` were created and migrated with existing Alembic revisions. Final integration verification uses the latter; the former retains synthetic browser fixture data. No shared application schema was changed. Transactional fixtures roll back; the concurrent test removes its own UUID-scoped schema. Disposable databases remain available for inspection.

Execution-only `/tmp/import-review-verify.py` and `/tmp/import-review-verify-final.py` load existing local credentials without printing them, substitute these dedicated names, validate isolation and invoke the commands above. They are not repository dependencies.

Contract fixtures use the existing authenticated-principal dependency override, fake review/resource services and the real 401 path when the override is removed. PostgreSQL fixtures use UUID principals, `prepare_import`, `FakeObjectStorage`, `StorageCoordinator` and `AssetServices`. Evidence covers saved/current-confirmation reads, source/revision/period invalidation, processing-time races, full-input failures beyond the sample, exact strings, bounds, no side effects, digest equality and atomic concurrent confirmation replay.

All prerequisite tasks are complete. This change has no separate issue link; do not copy #23's traceability marker or synchronize its Project item under this prerequisite.
