## Purpose

Allow owners to recover current saved CSV review state and inspect exact, bounded normalized evidence before confirming a complete dataset.

## ADDED Requirements

### Requirement: Read current saved configuration without mutation
The API SHALL expose `GET /api/v1/reports/{report_id}/sources/{source_id}/import-configuration`, returning `200 { data: null }` for an authorized current CSV without saved configuration, otherwise `{ data: ImportConfigurationDetail }` with the saved current revision, ordered ordinal mappings and normalization settings. The response SHALL include nullable `confirmed_import` using the existing `ConfirmedImportDetail` shape while retaining legacy `confirmed: false`. PUT configuration responses SHALL expose the same nullable confirmation field. Confirmation metadata MUST identify only confirmation still matching current source/checksum, configuration revision, normalization policy and report period/revision. Unknown, foreign, non-current and non-CSV source pairs SHALL receive indistinguishable safe 404 responses; missing authentication SHALL return 401.

#### Scenario: Initial and saved review
- **WHEN** an authenticated owner reads the current CSV before or after saving configuration
- **THEN** the API returns null or the exact saved revision/settings/mappings respectively
- **AND** it creates no configuration, validation, confirmation, dataset, metrics or job.

#### Scenario: Confirmation freshness
- **WHEN** a matching confirmed import exists, or source, configuration, policy or period no longer matches it
- **THEN** the configuration representation returns the matching confirmation or null respectively
- **AND** it does not expose historical confirmation as current or recalculate metrics.

#### Scenario: Owner-safe denial
- **WHEN** a caller requests an absent, foreign, non-current or text source, or lacks authentication
- **THEN** the API returns the safe 404 or 401 boundary without exposing source values or internal storage identities.

### Requirement: Return full-input normalized review evidence
Existing POST validation SHALL preserve strict `{ expected_revision }` requests and complete full-dataset issue/count delivery. It SHALL add nullable `normalized_preview` and populate nullable `preview_identity` only after zero-error validation. Blocked validation SHALL return null for both. Successful identity SHALL be the hexadecimal canonical-data digest over the entire processed input and provenance, including checksum, mappings, policy, period and all normalized rows; it MUST equal confirmation's `canonical_data_identity` for the same input. Warning-bearing zero-error validation SHALL still return review evidence without acknowledging any warning.

#### Scenario: Exact values and warnings
- **WHEN** full validation succeeds with or without warnings
- **THEN** the response includes the full-input digest and normalized sample without floats, guessed values, currency conversion or deduplication
- **AND** warning identities and acknowledgement requirements remain unchanged.

#### Scenario: Out-of-sample failure
- **WHEN** a blocking error occurs beyond the sample bound
- **THEN** all issues and whole-revision counts remain authoritative and both preview fields are null.

#### Scenario: Stale processing
- **WHEN** source/checksum, configuration or period changes during validation
- **THEN** the request fails through the existing safe concurrency boundary and returns no stale normalized evidence.

### Requirement: Bound normalized display without losing precision or issues
`normalized_preview` SHALL contain `{ rows, total_records, returned_records, truncated }`. Each row SHALL contain `{ source_record_index, values, truncated_fields }`, ordered by one-based source record identity. `values` SHALL contain mapped canonical fields only, serialized as display strings: ISO dates, trimmed campaign labels, uppercase currency, whole-count decimal text and exact spend decimal text. Absent measures SHALL be omitted; genuine zero SHALL remain an explicit string. Duplicate rows SHALL remain distinct by record identity. Samples SHALL remain unconfirmed display data.

The sample SHALL obey `SOURCE_PREVIEW_MAX_ROWS`, `SOURCE_PREVIEW_MAX_CELL_CHARS` and `SOURCE_PREVIEW_MAX_RESPONSE_BYTES`, including nested sample metadata in the byte bound. Shortened fields SHALL be named in `truncated_fields`; omitted rows or shortened fields SHALL set `truncated`. Whole rows SHALL be omitted as needed to meet the byte bound. An empty sample SHALL preserve full-dataset totals. Complete issues MUST NOT be truncated to accommodate the sample; oversized issue evidence SHALL preserve explicit `413 validation_response_too_large` failure.

#### Scenario: Precision and omitted measures
- **WHEN** mapped values contain large integers, exact decimals, zero, missing mappings or duplicate records
- **THEN** normalized display preserves exact text, omits unmapped fields and retains duplicate source record identities.

#### Scenario: Row, cell and byte limits
- **WHEN** normalized display exceeds any configured sample limit
- **THEN** the bounded response labels every shortened field and omitted-row state and retains full-dataset identity/counts
- **AND** zero fitting rows do not imply an empty dataset.

#### Scenario: Oversized issue evidence
- **WHEN** complete issue delivery exceeds the existing safe response ceiling
- **THEN** the API returns the explicit safe 413 rather than hiding any issue or reporting successful validation.

### Requirement: Preserve review and confirmation boundaries
GET SHALL be read-only; validation SHALL create or reuse only its existing revision-bound validation/issue records, without creating confirmation, dataset, metric set, version, export or analysis jobs. Confirmation SHALL preserve existing strict request fields, exact warning acknowledgement, idempotency-key replay, atomic dataset/metric commitment and owner authorization. All added contracts SHALL be described by runtime Pydantic schemas and generated OpenAPI. Errors/logs SHALL exclude cell values, credentials, internal object keys and provider details.

#### Scenario: Validate then confirm and replay
- **WHEN** an owner reads and validates, then explicitly confirms and retries the same command/key
- **THEN** no confirmation side effects precede the explicit command, the confirmed digest equals the validated digest, and replay returns unchanged confirmation/dataset/metric identities.
