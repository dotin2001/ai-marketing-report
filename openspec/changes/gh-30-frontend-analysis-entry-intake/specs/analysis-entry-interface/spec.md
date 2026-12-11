## Purpose

Let authenticated owners start with a CSV and request, resolve backend clarifications, and explicitly confirm persisted data before entering existing analysis controls without losing local intent.

## ADDED Requirements

### Requirement: Primary authenticated CSV and request entry
The authenticated home SHALL present exactly one labeled CSV file input, a labeled analysis-request textarea and Analyze as the primary start path. A nonempty single file and nonblank request of at most 2,000 Unicode characters SHALL be required without silent truncation. Entered text SHALL remain locally intact until submission; accepted text SHALL trim only outer whitespace in accordance with the backend contract. Report listing and manual creation SHALL remain secondary reachable paths. Login SHALL retain existing safe explicit destinations and default to home. Analyze SHALL start only stateless intake, never confirmation, metrics, AI, versions or PDF work.

#### Scenario: Start after login
- **WHEN** an owner signs in without an explicit destination
- **THEN** CSV/request intake is immediately available without a separate metadata form and existing report/manual paths remain accessible.

#### Scenario: Invalid or repeated submission
- **WHEN** file/request input is missing, blank, oversized, multiple files are supplied or an operation is in flight
- **THEN** the interface presents associated field errors or suppresses duplicate submissions, preserving entered values and creating no durable resources.

### Requirement: Inspectable unconfirmed preflight and corrections
The interface SHALL consume the strict backend preflight response through centralized authenticated API access. It SHALL display editable ordinal mappings, supported date formats, derived name/period and provenance, full counts and bounded raw/normalized samples with truncation. It SHALL present stable located clarification codes and actions rather than guessing missing mappings, dates or units. Missing validation SHALL remain distinct from clean validation. Blocking errors SHALL prevent continuation. Owner corrections SHALL invalidate prior evidence and require an explicit fresh preflight; a late response SHALL never overwrite newer input. Warnings, real zero, absent measures, exact numeric text, duplicate retention and currency partitions SHALL remain distinguishable and unconfirmed.

#### Scenario: Derived metadata is available
- **WHEN** valid backend evidence supplies a name and full-record period
- **THEN** the owner can inspect and proceed without separately entering them while the complete accepted request remains the objective.

#### Scenario: Ambiguous or invalid data
- **WHEN** duplicate/unknown headings, missing fields, ambiguous dates, unsupported units or blocking rows are returned
- **THEN** located questions offer supported choices or replacement CSV and no preview-only success enables continuation.

### Requirement: Ordered durable continuation preserves one intent
Only an explicit Continue to data review action on current eligible evidence SHALL create the report, upload the original File, save selected mappings/settings with the expected revision and obtain persisted validation through existing contracts. Each successful step identity SHALL be retained and reused. The upload checksum SHALL match preflight before its evidence is accepted. The report UUID SHALL be the session identity and the full accepted request SHALL be its initial objective. Durable writes SHALL not occur on render, reload, sign-in, status polling or preflight alone.

#### Scenario: Continue into persisted review
- **WHEN** the owner explicitly continues from current review-ready evidence
- **THEN** one owner report and unchanged source are prepared with exact objective/configuration identities and saved validation replaces advisory evidence without confirmation or AI submission.

#### Scenario: Later step fails
- **WHEN** upload, mapping or validation fails after report creation
- **THEN** the same report and completed step identities remain available and retry resumes the failed step without starting another report intent.

### Requirement: Existing explicit confirmation gates analysis
Persisted review SHALL reuse existing exact-source/configuration/period/revision validation, normalized samples and complete warning UUID acknowledgements. Only an explicit confirmation SHALL commit the dataset and metrics. Local or observed input changes SHALL invalidate eligibility and acknowledgements. After success, Continue to analysis SHALL navigate to existing analysis controls using authorized current identities and SHALL not automatically start a job. Missing/foreign/removed access SHALL remain indistinguishable safe failures.

#### Scenario: Exact reviewed data is confirmed
- **WHEN** the owner reviews persisted evidence and explicitly confirms the current revision with all warnings acknowledged
- **THEN** returned dataset/metric identities are shown and continuation opens existing analysis controls without creating a job.

#### Scenario: Review becomes stale
- **WHEN** source, mappings, policy, period or relevant revision changes, or acknowledgement is incomplete
- **THEN** confirmation remains disabled or is safely rejected until the current exact input is reviewed again.

### Requirement: Safe retries and explicit restart preserve local work
The interface SHALL distinguish idle, preflight, clarification, ready, each persistence step, review, confirmed, blocked, failed and uncertain states. Recoverable failures SHALL retain local File/request/answers and frozen mutation payload/key pairs. Repeating an unchanged uncertain create/upload/confirmation SHALL reuse the original command/key. Uncertain mapping saves SHALL reconcile saved state before another expected-revision write. Definitive conflicts SHALL require explicit recovery instead of a fresh silent key. After durable work starts, input controls SHALL lock; starting new input SHALL require explicit restart and explain that the partial report remains accessible. Reload/sign-in SHALL never replay writes automatically; complete cross-reload File/key recovery is outside this increment.

#### Scenario: Acknowledgement is lost
- **WHEN** creation/upload/confirmation may have committed but its response is lost
- **THEN** explicit recovery resends or reconciles the unchanged command under the same identity/key without duplicate durable resources.

#### Scenario: Session expires or input changes
- **WHEN** authentication expires, a stale asynchronous response arrives, or the owner chooses new input after durable work
- **THEN** safe local intent is preserved where possible, stale results cannot enable mutations, and explicit reauthentication/resumption or restart is required.

### Requirement: Accessible inert UI and authorized handoff
All input, clarification, confirmation and retry controls SHALL have labels, keyboard access, meaningful error focus/association, live status announcements, narrow-layout access and reduced-motion compatibility. Source content SHALL render as inert text; errors/logs SHALL expose no unrestricted source, credentials, object keys or provider internals. Issue 2 handoff SHALL use authorized report/session, request objective, source/checksum, confirmed dataset/canonical identity, metrics, objectives revision, active draft revision and job reads without browser-only authorization tokens or conversational/history behavior.

#### Scenario: Narrow keyboard flow with untrusted content
- **WHEN** a keyboard user imports CSV containing markup/formula-like text on a narrow screen
- **THEN** previews remain inert, all actions/errors remain usable and the completed confirmation permits only the authorized current analysis handoff.
