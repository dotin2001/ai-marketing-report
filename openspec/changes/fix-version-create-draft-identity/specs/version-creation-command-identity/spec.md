## Purpose

Ensure version creation accepts the owner's exact captured draft and returns a durable acknowledgement that remains meaningful when identical immutable content reuses an older saved version.

## ADDED Requirements

### Requirement: Version creation requires an explicit captured draft identity
`POST /api/v1/reports/{report_id}/versions` SHALL require an authenticated owner, an idempotency key, `expected_draft_id` as a UUID and `expected_draft_revision` as a positive integer. Missing or malformed identity/revision and undeclared request fields SHALL produce safe `422 validation_failed` responses without creating work. Revision-only requests MUST NOT infer a draft ID from current server state. Existing backend eligibility and compatible-input gates SHALL remain enforced.

#### Scenario: Owner submits a complete version command
- **WHEN** the owner supplies the current draft identity/revision, valid key and compatible saved inputs
- **THEN** the command is eligible for atomic snapshot creation or reuse and returns the version-create acknowledgement defined below

#### Scenario: Revision-only client submits the former contract
- **WHEN** a request omits `expected_draft_id`, supplies a nonpositive revision or contains an unknown field
- **THEN** the API returns `422 validation_failed` and creates no version, export or successful command result

### Requirement: Captured draft identity and revision are checked atomically
For a new command, the system SHALL atomically authorize and compare the supplied draft ID/revision with the report's active owned draft before constructing or reusing a snapshot. The check and immutable outcome SHALL share the concurrency boundary used by competing draft saves and restores. A stale ID, revision or required input binding SHALL return `409 revision_conflict` without changing drafts, versions, PDF exports, successful receipts or committed version numbering. It MUST NOT replace the supplied ID with the current active ID even when revisions are equal.

#### Scenario: Restore occurs after frontend preflight
- **WHEN** a preflight captured draft B at revision 1 and a restore installs different draft C at revision 1 before the version command executes
- **THEN** the B/1 command returns `409 revision_conflict` without creating or reusing a version as a successful result for C

#### Scenario: Same draft advances after preflight
- **WHEN** a save advances the captured draft revision before version acceptance
- **THEN** version creation rejects the stale command and leaves the winning save and all prior history unchanged

#### Scenario: A foreign draft identity is supplied
- **WHEN** an owner supplies a draft belonging to another report or principal to an otherwise owned report route
- **THEN** the command fails as a safe revision conflict without exposing foreign draft data or creating a result

### Requirement: Creation acknowledgement is separate from immutable provenance
A successful create SHALL return HTTP `201` with `{data: VersionDetail, creation: VersionCreationAcknowledgement}`. `creation` SHALL contain `report_id`, `draft_id`, `draft_revision`, `version_id`, `snapshot_identity` and `outcome`, where outcome is `created` or `reused`. It SHALL acknowledge the accepted request tuple, target the exact returned version and snapshot, and describe the original execution of that command. Immutable `data.source_draft_id` and `data.source_draft_revision` SHALL retain the version's original provenance and MUST NOT be rewritten to match a later requesting draft. Detail/list responses SHALL retain their existing resource contracts without a fabricated command receipt.

#### Scenario: New snapshot produces a version
- **WHEN** a valid captured draft has a snapshot not already saved for that report
- **THEN** `creation.outcome` is `created`, the receipt names the captured draft and new version, and the immutable source tuple matches that draft

#### Scenario: Restored content reuses an older snapshot
- **WHEN** the owner versions a new active draft with the same snapshot content as an existing version
- **THEN** `creation.outcome` is `reused`, the receipt names the requesting draft, `data` names the existing version with unchanged original source provenance, and no version number or PDF operation is added

#### Scenario: Concurrent valid intents contain identical snapshots
- **WHEN** distinct valid keys submit the same active draft snapshot concurrently
- **THEN** one saved version exists with one created outcome and reused outcomes for the other successful new commands, each with its own accepted-draft receipt and no numbering gap

### Requirement: Exact replay preserves the original accepted command and receipt
Idempotency SHALL bind the owner/report/operation/key to the explicit draft ID/revision and existing semantic command fields. The accepted version identity and receipt SHALL become durable atomically. Exact replay SHALL return the same version/snapshot identity and original receipt with `Idempotency-Replayed: true`, even after a later edit or restore makes that draft inactive. Replay MUST NOT revalidate the original command against today's active draft, generate a fresh receipt or change the original created/reused outcome. Reusing the key with another draft ID, revision or report-local command SHALL fail with safe `409 idempotency_conflict` within that key's scope.

#### Scenario: Committed response is lost and the active draft changes
- **WHEN** the client repeats the identical accepted command/key after an intervening save or restore
- **THEN** it receives the original version and receipt without another version, attempt or draft mutation

#### Scenario: Key is reused for another same-numbered draft
- **WHEN** the same scoped key is sent with a different draft UUID but the same revision number
- **THEN** the API returns `409 idempotency_conflict` without accepting the replacement draft

#### Scenario: Receipt persistence fails
- **WHEN** the version outcome and creation receipt cannot both become durable
- **THEN** the entire transaction rolls back and no partially successful version command or sequence consumption remains

### Requirement: Legacy keys and invalid receipts fail closed
Pre-upgrade version-create records SHALL remain stored and their saved versions SHALL remain readable. A new-contract request reusing a pre-upgrade version-create key SHALL return safe `409 idempotency_conflict` with guidance to review history; it MUST NOT infer the previously accepted draft from deduplicated version provenance or treat that key as a new intent. A finalized new-contract record with an absent, malformed or mismatched receipt SHALL produce safe `500 internal_error` without a new mutation or invented acknowledgement. No error SHALL expose serialized receipt contents, credentials or storage keys.

#### Scenario: Legacy content reuse has no recoverable requesting identity
- **WHEN** a new-contract request uses a legacy key whose version was deduplicated and has no creation receipt
- **THEN** it is rejected as an idempotency conflict while the original version and record remain unchanged and accessible through normal history

#### Scenario: Persisted receipt disagrees with its scoped result
- **WHEN** replay finds a receipt with the wrong report, requested draft tuple, returned version or snapshot identity
- **THEN** it returns a sanitized internal error and creates no replacement record or version

### Requirement: Owner access and immutable history remain unchanged
Missing and foreign report routes SHALL retain indistinguishable `404 resource_not_found` responses, including create/replay requests. Ownership SHALL be verified before exposing command or history data. Same-snapshot uniqueness, immutable historical source provenance, schema 1/2 readability, version numbering, restore CAS and all existing PDF identities/attempts SHALL remain intact. Creating or replaying a version SHALL NOT create or retry a PDF export.

#### Scenario: Another principal attempts to replay a command
- **WHEN** a nonowner submits a known report/key/draft tuple to the create route
- **THEN** it receives the same not-found presentation as an absent report and receives neither version nor receipt data

#### Scenario: Historical snapshot and PDF exist before the fix
- **WHEN** a compatible new command creates or reuses content after the contract upgrade
- **THEN** earlier version snapshots, original source provenance, export identities, attempt counts and PDF bytes remain unchanged
