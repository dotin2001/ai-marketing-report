## Purpose

Let authenticated owners begin an analysis with a CSV and request, inspect and clarify detected data, and continue through explicit confirmation into the existing report analysis workflow.

## ADDED Requirements

### Requirement: Primary authenticated CSV and request entry
The authenticated home SHALL present exactly one CSV input, a labeled analysis-request textarea and an Analyze action as its primary start path. Both a non-empty file and a request containing non-whitespace text SHALL be required. The request SHALL contain at most 2,000 Unicode characters without silent truncation; its accepted text SHALL be preserved as the initial objective, with only outer whitespace trimmed in accordance with the existing objective contract. The textarea SHALL retain the entered text until submission and internal whitespace SHALL not be rewritten. The manual report form and owner-scoped report listing SHALL remain reachable as secondary actions. Existing login return-path protections SHALL remain in effect.

#### Scenario: Start after login
- **WHEN** an owner signs in without a specific return destination
- **THEN** the home offers CSV and request intake without requiring a separate name or period form
- **AND** existing reports and manual creation remain reachable.

#### Scenario: Invalid initial inputs
- **WHEN** either input is absent, the request is blank or over its limit, or multiple files are supplied
- **THEN** specific field errors prevent intake, preserve entered values and create no report, source, dataset or job.

### Requirement: Bounded preflight produces inspectable unconfirmed evidence
An authenticated preflight SHALL reuse the accepted CSV format, encoding, byte, record and preview limits and evaluate all records for data validation. It SHALL expose detected headers and ordinals, bounded raw and normalized samples when available, sample truncation, total/error/warning counts, candidate mappings, normalization settings, metadata provenance and actionable questions. Preflight SHALL neither persist source content nor create reports, canonical datasets, metrics, jobs or versions. Its evidence SHALL remain explicitly unconfirmed and SHALL never substitute for persisted source validation.

#### Scenario: Clear supported CSV
- **WHEN** a well-formed CSV has all required dimensions, at least one measure and uniquely recognized canonical headers
- **THEN** preflight returns editable suggestions, derived metadata and full-data validation evidence
- **AND** no metrics or AI work begin before explicit persisted confirmation.

#### Scenario: Malformed or unsupported upload
- **WHEN** the file exceeds a bound, has unsupported media type or encoding, is malformed or contains no data records
- **THEN** intake displays a useful stable error or located blocking question and permits correction or replacement
- **AND** no input is silently repaired, dropped or confirmed.

#### Scenario: Failure beyond the sample
- **WHEN** a blocking error exists outside the displayed preview
- **THEN** full-data validation reports its record location and blocks continuation despite valid visible samples
- **AND** incomplete or oversized evidence never appears as a clean result.

### Requirement: Conservative mapping and metadata derivation
Automatic mapping SHALL select a field only when exactly one source ordinal matches exactly one supported canonical header after trimming and case normalization. Duplicate or unknown meanings SHALL require editable ordinal choices. Non-ISO dates SHALL require an explicit supported date format. The report name SHALL derive from bounded request text; the inclusive period SHALL derive from the minimum and maximum valid dates across all mapped records only when every date is valid. Missing, invalid or ambiguous dates SHALL produce specific questions and SHALL NOT be replaced by today's date, filename guesses or fabricated ranges. Owners SHALL inspect and correct metadata before report creation; an explicit period SHALL not make invalid dates or out-of-period rows eligible.

#### Scenario: Metadata can be derived
- **WHEN** all mapped dates parse under the explicit policy and the request is valid
- **THEN** a bounded name and full-data min/max period are offered without separate mandatory metadata entry
- **AND** the exact accepted request remains the objective rather than the shortened name.

#### Scenario: Duplicate header or ambiguous date
- **WHEN** two columns match the same canonical field or a date uses an unresolved slash format
- **THEN** a question identifies the field and candidate ordinals or supported date formats
- **AND** no first-column or locale guess is applied.

### Requirement: Clarifications preserve data meaning
Blocking questions SHALL identify a stable reason, affected canonical field, column ordinal and record index where applicable, and a correction action: choose mapping, choose date format, enter period, or replace CSV. Unsupported units SHALL require a correctly formatted replacement CSV rather than an implicit conversion. Mapped blanks SHALL remain validation errors; unmapped measures SHALL remain absent. Genuine zero, unavailable metrics, duplicate rows and currency partitions SHALL retain existing calculation semantics. Unknown columns and mixed currencies SHALL retain existing warning acknowledgements.

#### Scenario: Missing mapped value or ambiguous units
- **WHEN** a mapped numeric cell is blank, a spend value includes a currency symbol, or a percentage column is offered as a count
- **THEN** located questions request correction or replacement and block affected calculations
- **AND** the system neither fills zero nor invents a unit or conversion.

#### Scenario: Unmapped optional measure
- **WHEN** a valid dataset lacks an optional measure
- **THEN** confirmation remains governed by existing required fields and at least one measure
- **AND** any resulting unsupported KPI is explicitly unavailable rather than misleadingly zero.

### Requirement: Existing report identity and confirmation gates govern continuation
Once metadata is resolved, intake SHALL create one owner-scoped report and initial objective, attach the unchanged CSV through the existing source contract, save the chosen mapping/settings and validate that persisted input. The report UUID SHALL be the session identity linking request, source, dataset and analysis jobs. Owners SHALL explicitly confirm the exact current persisted validation and acknowledge all warning identities before deterministic metrics are committed. Preflight success and the initial Analyze action SHALL NOT imply confirmation or start AI analysis. After confirmation, the owner SHALL be able to continue to existing analysis controls using current dataset, metric and draft identities.

#### Scenario: Successful end-to-end intake
- **WHEN** an owner submits a valid clear CSV and request, inspects the persisted review and confirms all required evidence
- **THEN** one report, unchanged source and validated confirmed dataset with metric references are available
- **AND** Continue to analysis opens existing controls without creating a job automatically.

#### Scenario: Input changes invalidate review
- **WHEN** the file, mapping, date format, period, source or relevant revision changes
- **THEN** earlier evidence and acknowledgements cannot authorize confirmation
- **AND** the existing freshness checks require validation of the new exact input.

### Requirement: Recoverable requests preserve intent and ownership
Intake SHALL distinguish loading, clarification, review, submitting, blocked, succeeded, failed, uncertain and retry states. It SHALL preserve local file/request/answers during recoverable failures, suppress concurrent submissions, and reuse each existing mutation's payload and idempotency key on an unchanged uncertain retry. A successful earlier step SHALL not be repeated as a new intent after a later failure. Editing input after any durable mutation SHALL require an explicit restart decision without silently duplicating or overwriting reports. Page reads, reload and sign-in SHALL never automatically replay mutations. Every operation SHALL enforce authentication and applicable Origin/CSRF controls; foreign, missing and removed report access SHALL remain indistinguishable safe failures.

#### Scenario: Upload response lost after creation
- **WHEN** report creation succeeded and upload may have committed before its response was lost
- **THEN** explicit retry targets the same report and upload command/key without creating another report or source
- **AND** local input remains available while the page stays open.

#### Scenario: Stale response or expired session
- **WHEN** a previous preflight response arrives after an edit, or authentication expires during intake
- **THEN** the response cannot replace newer edits or authorize mutations
- **AND** sign-in recovery preserves safe local intent where possible but requires explicit resumption.

### Requirement: Accessible inert review and explicit analysis handoff
All input, clarification, review and retry controls SHALL be keyboard accessible, labeled, usable on narrow screens and compatible with reduced motion. Failures SHALL receive meaningful focus and state changes SHALL be announced. Source values SHALL display as inert text without execution; errors/logs SHALL exclude source values, credentials and storage/provider internals. The downstream handoff SHALL identify report/session, source, confirmed dataset, canonical identity, metrics, objectives revision and active draft revision through authorized existing reads; it SHALL not depend on browser-only tokens or introduce conversational/history behavior.

#### Scenario: Inspect and continue safely
- **WHEN** a keyboard user reviews a CSV containing markup or spreadsheet formula text on a narrow screen
- **THEN** preview content is inert, controls and errors remain operable, and confirmation permits an authorized handoff to current analysis controls.
