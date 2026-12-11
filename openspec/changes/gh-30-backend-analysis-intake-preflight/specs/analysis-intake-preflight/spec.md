## Purpose

Provide authenticated, stateless CSV/request preflight with inspectable unconfirmed evidence and safe clarification before the existing persisted report review and confirmation workflow.

## ADDED Requirements

### Requirement: Strict authenticated preflight request
The system SHALL expose `POST /api/v1/analysis-intake/preview` under existing authentication and unsafe-request Origin/CSRF controls. Multipart input SHALL contain exactly one non-empty `file`, exactly one `request` of 1–2,000 Unicode characters containing non-whitespace text, and at most one JSON `options` field. Duplicate and unknown multipart fields and malformed/unknown options SHALL be rejected. Accepted request text SHALL trim only outer whitespace, preserve internal text unchanged and never silently truncate. Options SHALL accept only unique ordinal-to-canonical mappings, an existing supported explicit date format and an optional valid inclusive period. Absent mappings SHALL enable suggestions; explicitly empty mappings SHALL mean no mappings. No idempotency key SHALL be required because preflight performs no durable mutation.

#### Scenario: Valid request is accepted
- **WHEN** an authenticated owner submits one supported CSV and a valid request with valid optional settings
- **THEN** the endpoint returns HTTP 200 with a strict `{data: IntakePreview}` envelope containing unconfirmed review or clarification evidence.

#### Scenario: Invalid envelope is rejected
- **WHEN** a request is missing, blank, oversized, duplicated, or accompanied by missing/multiple files, unknown fields or malformed/invalid options
- **THEN** the endpoint returns a safe field-level error using the existing API envelope and creates no durable resources.

#### Scenario: Authentication or CSRF fails
- **WHEN** authentication is absent/expired or Origin/CSRF verification fails
- **THEN** the existing 401 or 403 response is returned without permitting preflight processing or revealing source content.

### Requirement: Bounded processing leaves no durable input
Preflight SHALL enforce existing CSV media, UTF-8/BOM encoding, byte, record and preview limits. Temporary upload resources SHALL be cleaned on every success or failure path. Preflight SHALL create no persisted file, report, source, configuration, validation, canonical dataset, metric, job or version. Its checksum SHALL describe the exact uploaded bytes and filenames SHALL be safely normalized for display. Parseable header-only files SHALL return blocked `empty_dataset` clarification, never clean evidence.

#### Scenario: Unsupported or malformed data
- **WHEN** bytes exceed limits, quotes are malformed, encoding/media is unsupported, NUL is present, or record limits are exceeded
- **THEN** a useful stable 413, 415 or 422 error is returned according to the existing source error category, all temporary resources are cleaned, and no durable side effects occur.

#### Scenario: Header-only data
- **WHEN** a parseable CSV contains headers and no data records
- **THEN** evidence identifies `empty_dataset`, status is `needs_clarification` and the input cannot become eligible through invented dates or clean counts.

### Requirement: Conservative mapping and complete date derivation
Automatic mappings SHALL recognize only the seven supported canonical field names after header trimming and case normalization, selecting only a uniquely matching ordinal. Duplicate headings, unknown meanings and absent required mappings SHALL yield editable located clarification with candidate ordinals where applicable. Required dimensions SHALL remain date, campaign name and currency, with at least one measure. Owner mappings SHALL override suggestions. Metadata SHALL derive a bounded nonempty name from the request prefix, retain the complete accepted request and derive an inclusive minimum/maximum period from all mapped dates only if every date is valid. Non-ISO dates SHALL require an explicit supported format. No locale, filename, current-date, request-language or first-column guesses SHALL be used.

#### Scenario: Unambiguous full-data derivation
- **WHEN** unique canonical headings and every mapped date are valid
- **THEN** mappings, name and full-record date extent are returned with `request_prefix` and `csv_date_extent` provenance without requiring separate name/period input.

#### Scenario: Ambiguous mappings or dates
- **WHEN** canonical headings are duplicated, dimensions/measures are missing or slash dates lack an explicit format
- **THEN** actionable questions identify the affected field, candidate source ordinals or supported date formats and status cannot be review-ready.

#### Scenario: Explicit settings retain meaning
- **WHEN** the owner supplies an empty mapping list, explicit date format or valid explicit period
- **THEN** those settings are honored, owner period provenance is identified, and missing/invalid/out-of-period row dates remain blocking rather than being repaired by metadata.

### Requirement: Full validation and actionable clarification preserve semantics
The response SHALL contain `status`, exact file checksum, safe display filename, full record count, bounded raw preview, mappings, date format, normalization policy, metadata and derivation provenance, questions and nullable validation evidence. Status SHALL be only `needs_clarification` or `ready_for_review`; neither SHALL imply confirmation. Validation SHALL cover all records when its prerequisites permit processing and expose full counts/issues plus bounded normalized samples when available. Missing prerequisites SHALL produce explicit questions and null validation, never fabricated successful counts. Review-ready SHALL require completed full-data validation with zero blocking errors. Questions SHALL include stable code, safe message, nullable canonical field/ordinal/record and an action of `choose_mapping`, `choose_date_format`, `enter_period` or `replace_csv`. Date questions SHALL list supported formats; mapping questions SHALL list candidate ordinals. Question messages SHALL omit original cell values.

#### Scenario: Error beyond visible sample
- **WHEN** a row outside the raw sample contains invalid data
- **THEN** full-data evidence locates the blocking record and prevents review-ready status despite valid visible records.

#### Scenario: Missing values and units
- **WHEN** mapped measures are blank or contain unsupported symbols/units
- **THEN** located blocking questions require correction, correct column selection or replacement CSV without zero filling or implicit conversion.

#### Scenario: Absent measures, zeros and warnings
- **WHEN** an optional measure is unmapped, a mapped value is genuine zero, rows duplicate or currencies differ
- **THEN** absence remains distinguishable from zero, duplicate rows remain included, warning severities remain intact and currencies remain separate without preflight KPI calculation.

### Requirement: Complete response budgets and safe error delivery
The complete serialized response SHALL respect the configured response-byte budget, including the envelope, metadata, questions, issues and both previews. Existing row/cell bounds and truncation labels SHALL remain explicit. Oversized evidence SHALL return the existing safe validation-response-too-large failure instead of omitting issues or returning partial clean evidence. Errors SHALL use existing stable envelopes with 401/403 authentication controls, 413 limits, 415 media/encoding, 422 envelope/options, applicable retryable 503 dependency failure and sanitized 500 otherwise. Neither errors nor logs SHALL disclose customer source values, credentials, object keys or provider internals; bounded preview values SHALL remain inert data.

#### Scenario: Combined representation exceeds budget
- **WHEN** individually bounded previews plus questions/issues exceed the total response budget
- **THEN** the endpoint fails explicitly without truncating blocking evidence or suggesting the input is eligible.

#### Scenario: Unsafe-looking input or internal failure
- **WHEN** cells contain markup/formula text or an internal dependency fails
- **THEN** only allowed bounded source data is serialized, error details remain sanitized and retryability follows the existing error contract.

### Requirement: Existing persistence and confirmation remain authoritative
Preflight SHALL remain advisory and SHALL supply no persisted validation ID, warning acknowledgement token or confirmed-dataset identity. Later continuation SHALL use existing owner-scoped report creation with the full accepted request as initial objective, unchanged-byte source attachment, saved mapping revision, persisted validation and explicit exact-revision confirmation with all warning IDs. Metrics SHALL be committed only by existing confirmation. The report UUID SHALL remain the session identity; current source/checksum, dataset/canonical identity, metrics, objective and draft revisions and job state SHALL be obtained through authorized reads. Missing, foreign and removed resources SHALL remain indistinguishable safe failures. Preflight SHALL never start AI, create versions or generate PDFs.

#### Scenario: Persisted continuation is explicitly confirmed
- **WHEN** a caller creates one report from returned metadata/request, uploads identical bytes and saves and validates the chosen mapping
- **THEN** no metric exists before explicit current-revision confirmation, and successful confirmation returns dataset/metric identities tied to the exact source and request.

#### Scenario: Stale or unauthorized continuation
- **WHEN** mappings/source/revisions change, warning acknowledgements are incomplete, or another owner or a removed report is targeted
- **THEN** existing freshness/ownership checks reject continuation without treating preflight evidence as authorization or current confirmation.
