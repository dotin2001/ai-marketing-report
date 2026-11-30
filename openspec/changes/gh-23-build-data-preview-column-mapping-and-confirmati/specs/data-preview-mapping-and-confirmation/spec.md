## Purpose

Let report owners inspect source samples, correct column mappings, review validation and normalized values, and explicitly confirm only the exact eligible CSV revision.

## ADDED Requirements

### Requirement: Recover owner-scoped review state without mutations
The import interface SHALL load the report's current source, bounded raw preview, saved mapping revision and normalization settings, and current confirmed dataset status through authorized backend contracts. Loading or revisiting MUST NOT save mappings, confirm data, calculate metrics, or start analysis. A raw preview marked unconfirmed MUST NOT override separately persisted confirmation status. Pasted content SHALL remain labeled unvalidated claims and MUST NOT receive CSV mapping or confirmation controls in this change.

#### Scenario: First review and saved review are distinguished
- **WHEN** an owner opens a current CSV with no saved configuration or revisits one with saved configuration
- **THEN** the interface respectively presents an unconfirmed initial mapping or restores the exact saved mappings, date setting, and expected revision
- **AND** it makes no mutation until the owner explicitly acts.

#### Scenario: Confirmed data is reopened
- **WHEN** the current dataset matches the current source and saved configuration revision
- **THEN** the interface identifies that persisted dataset as confirmed and shows its provenance and counts
- **AND** it does not label the report unconfirmed merely because the immutable raw preview is unvalidated.

#### Scenario: Access is unavailable
- **WHEN** a request returns unauthenticated, absent, or foreign-resource status
- **THEN** the interface displays authentication-required or an indistinguishable not-found state, clears inaccessible review details, and prevents mutations.

### Requirement: Display bounded source data and editable ordinal mappings
The interface SHALL display original headers with zero-based column ordinals, one-based source record indexes, total and sampled record counts, and truncation. Owners SHALL be able to map distinct source ordinals to `date`, `campaign_name`, `currency`, `impressions`, `clicks`, `spend`, or `leads`, or leave a column unmapped. Each canonical field and ordinal MUST occur at most once. The interface SHALL identify required dimensions and the requirement for at least one measure. It SHALL offer only the backend-supported explicit date formats and SHALL NOT infer dates from browser locale. Suggested mappings MUST remain editable and unconfirmed.

#### Scenario: Repeated headers are corrected independently
- **WHEN** two source columns share a header and the owner changes their mappings
- **THEN** controls remain distinguished by ordinal and label and serialize each selected ordinal correctly
- **AND** duplicate canonical assignments are prevented or reported before submission.

#### Scenario: Required mappings or records are absent
- **WHEN** required dimensions or all supported measures are unmapped, or the CSV is header-only
- **THEN** the interface explains the missing requirement or `empty_dataset` condition and prevents confirmation
- **AND** it does not substitute zero or silently exclude records.

#### Scenario: Non-ISO date requires a decision
- **WHEN** validation reports an ambiguous date
- **THEN** the owner can select ISO, month/day/year, or day/month/year explicitly, save a new revision, and revalidate
- **AND** the browser does not guess the format.

### Requirement: Review full-dataset validation and server-normalized samples
The interface SHALL save mappings with the expected revision and request validation for the resulting exact revision. It SHALL display stable issue codes, safe messages, severity, applicable canonical field, source ordinal, record index and related duplicate-record index, plus backend total, accepted, rejected, error and warning counts and their explanation. Validation MUST cover the full dataset even when samples are bounded. Normalized samples SHALL come only from the backend for that validation identity and SHALL be labeled as unconfirmed review data. Exact numeric text, ISO dates, trimmed campaigns, uppercase currencies, absent measures, and truncated values SHALL remain distinguishable. The client MUST NOT normalize cells, calculate KPIs, deduplicate records, or combine currency amounts.

#### Scenario: Valid normalized values are inspected
- **WHEN** an error-free validation returns normalized samples and a preview identity
- **THEN** the interface displays those values with record/column provenance, policy, revision, period and sample bounds
- **AND** exact decimal text and genuine zero remain unchanged while unmapped measures are marked absent.

#### Scenario: Error outside the visible sample blocks the revision
- **WHEN** full-dataset validation reports an invalid record beyond the raw preview limit
- **THEN** the interface displays its located blocking issue, whole-revision rejection counts and explanation
- **AND** confirmation remains unavailable even if every visible raw row looks valid.

#### Scenario: Warnings explain fixed data treatment
- **WHEN** validation reports unmapped columns, duplicate rows, or mixed currencies
- **THEN** the interface explains excluded columns, retention of both duplicate records, or separate monetary currency partitions respectively
- **AND** it provides explicit acknowledgement for every warning identity without implying currency conversion or silent deduplication.

#### Scenario: Validation cannot return complete evidence
- **WHEN** validation fails, returns malformed data, or reports `validation_response_too_large`
- **THEN** the interface presents a safe failure and appropriate correction or retry action
- **AND** it does not interpret missing issues as zero errors or enable confirmation.

### Requirement: Confirm only the current reviewed eligible revision
Confirmation SHALL require an explicit owner action, saved clean mappings/settings, a current successful validation with zero errors and `confirmation_blocked: false`, a displayed normalized preview and its identity, and acknowledgement of exactly all warning UUIDs. The request SHALL use the backend's `validation_id`, `expected_revision`, and `acknowledged_warning_ids`, with a required idempotency key. Any local mapping/date edit or observed source, configuration, policy or period change SHALL invalidate local eligibility and warning acknowledgements immediately. The backend remains authoritative for freshness and eligibility. Success SHALL display the returned dataset identity and counts and refresh persisted report state; it MUST NOT start analysis, save a version, or export a PDF.

#### Scenario: Explicit error-free confirmation succeeds
- **WHEN** the owner confirms the current reviewed validation with every warning acknowledged
- **THEN** the interface sends one exact revision-bound command and displays success only from a valid backend response
- **AND** the returned dataset and metric references belong to that confirmation rather than client-created data.

#### Scenario: Blocking errors or missing acknowledgement remain
- **WHEN** validation has any error, is blocked, has no review preview, or has an unacknowledged warning
- **THEN** confirmation is disabled with an accessible explanation
- **AND** no confirmation request is sent by the interface.

#### Scenario: Server rejects confirmation despite local eligibility
- **WHEN** the backend rejects the command with validation, warning acknowledgement, revision conflict, or stale-input status
- **THEN** the interface removes eligibility, preserves the owner's mapping edits, and requires current review evidence before a new confirmation
- **AND** it never displays a confirmed result or automatically overwrites stored configuration.

### Requirement: Preserve edits and command identity during asynchronous work
The interface SHALL distinguish loading, empty, editing, saving, validating, blocked, eligible, confirming, confirmed, failed, retry and conflict states. Responses SHALL apply only to the report/source, saved revision and local edit generation that requested them. Recoverable failures and refreshes MUST preserve unsaved local mappings/settings and MUST NOT overwrite them silently. Duplicate clicks SHALL be suppressed while a command is in flight. An unchanged confirmation retried after response loss SHALL reuse its exact payload and idempotency key; changed semantic commands SHALL use a new key after fresh review. Configuration-save uncertainty SHALL be reconciled by reading saved state before another expected-revision write.

#### Scenario: Late validation arrives after an edit or source switch
- **WHEN** a previous validation completes after the owner edits mappings or changes current source
- **THEN** the response cannot populate current normalized review data, acknowledgements, or eligibility
- **AND** local edits remain visible and fresh save/validation is required.

#### Scenario: Confirmation response is lost
- **WHEN** a confirmation may have committed but its response was lost
- **THEN** retry sends the same command with the same key, accepts the original replayed result, and creates no duplicate dataset or metric result set
- **AND** a key conflict requires explicit recovery rather than silently generating a replacement key.

#### Scenario: Mapping save response is lost or conflicts
- **WHEN** a mapping save has an uncertain outcome or returns a revision conflict
- **THEN** the interface reads the current saved configuration while preserving local edits, compares settings and mappings, and offers explicit reload or reapplication if they differ
- **AND** it does not blindly resubmit a stale write or enable confirmation using earlier validation.

### Requirement: Keep review accessible and source content inert
Review controls SHALL have labels including ordinal identity; tables SHALL have captions and header associations; errors SHALL be linked to relevant controls or located records where present. Loading and completion SHALL be announced, failure summaries SHALL receive focus, and every mapping, date-format, acknowledgement, validation, confirmation and retry action SHALL be keyboard accessible. Narrow layouts SHALL preserve access to all controls and allow table scrolling. Source headers, cells, filenames, and pasted excerpts MUST render as inert text without HTML or formula evaluation. Errors and logs MUST NOT disclose unrestricted sources, storage keys, credentials, or provider internals.

#### Scenario: Keyboard review at a narrow viewport
- **WHEN** the owner completes mapping, validation, warning acknowledgement and confirmation using the keyboard at a narrow viewport
- **THEN** labels, focus, status announcements and scrollable tables make every action and failure understandable without color-only cues or required animation.

#### Scenario: Source contains markup or spreadsheet formulas
- **WHEN** a header or cell contains HTML, script-like text, or a formula prefix
- **THEN** raw and normalized samples display inert text without executing it or exporting executable spreadsheet content.
