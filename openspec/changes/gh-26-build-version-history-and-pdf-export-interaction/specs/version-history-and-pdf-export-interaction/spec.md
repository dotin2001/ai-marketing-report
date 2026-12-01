## Purpose

Let report owners save exact draft revisions, inspect immutable report history, track and download version-bound PDFs, and safely continue editing from a saved version.

## ADDED Requirements

### Requirement: Save version freezes an acknowledged saved draft
The interface SHALL expose Save version separately from Save draft and Generate PDF. Version creation SHALL require a clean acknowledged active draft with no pending save, unresolved outcome or conflict. It SHALL submit the captured expected draft ID/revision and an idempotency key, validate the durable creation acknowledgement against that tuple and the returned version/snapshot identity, identify the accepted draft revision and returned version number, and distinguish created from reused snapshots while retaining original immutable source provenance, and leave PDF generation as a separate explicit action. It MUST NOT automatically save local edits, create an export or declare unsaved content part of the version. Backend lifecycle rejection SHALL provide safe guidance to the existing source/analysis/editor workflow without inferring eligibility solely from a stage label.

#### Scenario: Owner saves a clean draft as a version
- **WHEN** the owner activates Save version for an acknowledged current saved draft
- **THEN** the returned immutable version and source revision are identified and linked to history/detail without generating a PDF

#### Scenario: Local edits or unresolved save exist
- **WHEN** the editor is dirty, saving, conflicted or has an unresolved save outcome
- **THEN** Save version is unavailable with guidance to save or resolve the draft first, and no version or export request is sent

#### Scenario: Version revision is stale
- **WHEN** version creation returns a revision conflict or incompatible-input rejection
- **THEN** the interface preserves local content, explains that current saved inputs must be reviewed and does not silently retry against a newer revision

### Requirement: Mutations retain command identity across uncertain outcomes
Each version-create, restore, export-create and export-retry action SHALL freeze its target identities, payload and scoped idempotency key before sending. Repeated clicks while pending SHALL NOT submit independent commands. Network failure, ambiguous server failure or malformed success SHALL remain unresolved until the same command can be explicitly replayed or authoritatively reconciled. Replaying SHALL preserve the original key and payload; it MUST NOT manufacture a fresh version, export or retry attempt. A definitive conflict SHALL require refreshed state and explicit new review before another command. Reopening history or mounting a screen SHALL perform reads only.

#### Scenario: Version response is lost after commit
- **WHEN** version creation commits but the response is lost
- **THEN** the owner can explicitly resend the identical command and recover the same version without incrementing the version count again

#### Scenario: Retry is activated repeatedly
- **WHEN** an export retry is pending and the owner activates it repeatedly or replays after a lost response
- **THEN** all deliveries retain the same captured export/input/attempt and key and resolve to one intended retry attempt

### Requirement: History is paginated and saved detail remains immutable
The interface SHALL provide owner-scoped version history in backend descending version-number order with cursor pagination, loading, empty, additional-page failure, expired-cursor recovery and detail-loading states. Rows SHALL identify version number, creation time, source draft revision, template and available PDF summary. Opening a version SHALL show read-only snapshot report metadata, objectives, source/checksum and confirmation provenance, saved metrics and availability reasons, AI labels/provenance, edited narrative, claims, limitations and schema-supported chart declarations. It MUST use saved data exclusively and preserve exact decimals, scopes, periods and separate currencies. Schema 1 snapshots SHALL remain readable without guessed schema 2 bindings or charts; text-only and absent-analysis snapshots SHALL state what is absent. Unsupported/malformed snapshot data SHALL show an explicit unavailable detail state without substituting the current draft.

#### Scenario: Older version is opened after later edits
- **WHEN** the owner selects an older version after report metadata, source, metrics, analysis or draft content has changed
- **THEN** the page displays the selected saved snapshot and provenance rather than the current report values

#### Scenario: Load more fails or a cursor expires
- **WHEN** an additional history page fails or its cursor is rejected
- **THEN** already loaded entries remain visible, safe retry or restart guidance is offered and pages from another report are never merged

#### Scenario: Legacy or text-only version is viewed
- **WHEN** a schema 1 or text-only snapshot is selected
- **THEN** all supported saved content remains readable and absent bindings, charts, metrics or AI are explained without invented data

### Requirement: PDF generation and status belong to the selected saved version
Generate PDF SHALL target an explicitly selected saved version and its supported template, using an idempotent export command. The interface SHALL use persisted export list/detail responses to display queued, running, succeeded and failed states, attempt ordinals/timestamps and safe failure explanations. It SHALL distinguish no export, loading status and status-read failure from a failed job. Reopening history/detail SHALL recover version-scoped exports without issuing a mutation. A latest-export summary MUST NOT replace a selected older export's identity; completed older exports SHALL remain accessible through version-scoped export history. Polling SHALL preserve selected version and local editor work, ignore stale responses and stop on terminal status, unmount, authorization failure or hidden-page suspension.

#### Scenario: Export transitions through persisted states
- **WHEN** the owner generates a PDF and the persisted export moves from queued through running to succeeded
- **THEN** status reflects those states for the same version/export and a download action becomes available only for a succeeded downloadable file

#### Scenario: Status read fails while an export runs
- **WHEN** a status request fails transiently
- **THEN** the last known state is labeled as stale with explicit refresh guidance, no failed-job state is invented and no automatic new export is created

#### Scenario: Owner switches versions during polling
- **WHEN** a delayed response for the previous version arrives after selecting another version
- **THEN** it cannot replace the selected version, its export status or any editor content

### Requirement: PDF retry preserves the historical version
A retry action SHALL be available only for a retryable failed export after current detail is read. It SHALL capture that export's input identity and current attempt count, and submit the existing retry operation. Acknowledgement SHALL retain the same report/version/export/input/template and show the new persisted attempt. Nonretryable failures and stale/conflicting retry commands SHALL explain the restriction and offer status review rather than a fresh export or version. Later active-draft edits MUST NOT retarget a historical export retry.

#### Scenario: Older version export fails and is retried
- **WHEN** an owner retries a retryable failed PDF for an older saved version after editing the current draft
- **THEN** one new attempt targets the same historical version and immutable input while version count and draft content remain unchanged

#### Scenario: Attempt changed or failure is not retryable
- **WHEN** the attempt has advanced concurrently or the failure is nonretryable
- **THEN** retry is rejected or unavailable, current status can be reviewed and no replacement version/export is silently created

### Requirement: Completed PDFs download through owner-authorized delivery
Download SHALL be offered only after export detail reports succeeded with downloadable PDF metadata. The action SHALL request the backend-authorized download for the exact report/version/export and use safe file naming. It MUST NOT derive an object-store URL or treat resource identifiers as authorization. Authentication, not-found, export-not-ready, temporary storage and invalid/non-PDF responses SHALL provide safe feedback and permit appropriate explicit recovery without creating a job or version. Temporary browser download resources SHALL be released, and neither PDF bytes nor signed links SHALL be retained in persistent browser storage or logs.

#### Scenario: Owner downloads a completed PDF
- **WHEN** the owner selects Download for a succeeded downloadable export
- **THEN** authorized PDF bytes for that exact saved version are delivered with a safe filename without changing versions, attempts or draft content

#### Scenario: Download becomes unavailable
- **WHEN** the backend returns not-ready or a temporary storage failure instead of PDF bytes
- **THEN** the interface presents safe refresh/retry guidance without downloading an error document or scheduling another export

### Requirement: Create draft from version is explicit and concurrency checked
The interface SHALL offer Create draft from this version from read-only detail. Before submitting it SHALL read the current active draft identity/revision and request explicit confirmation that a new active draft will replace the current editing context while saved history remains unchanged. It SHALL send that captured identity/revision with the selected version and idempotency key. It MUST NOT silently discard unsaved editor work or replace a competing newer draft. After acknowledgement it SHALL re-read the active draft before opening the editor, since a replay result can name a draft that is no longer active. It SHALL explain that this copies saved editable content under existing compatibility rules rather than rolling back current sources, metrics or historical PDFs.

#### Scenario: Owner creates a draft from an older version
- **WHEN** the owner confirms restoration against the current active draft identity and revision
- **THEN** a new active draft with compatible saved editable content opens in the editor while all versions and historical exports remain unchanged

#### Scenario: Restore races with another save or restore
- **WHEN** the captured active draft identity or revision is no longer current
- **THEN** the interface preserves the winning draft, presents conflict review and requires fresh confirmation before a new command

#### Scenario: Lost restore response is replayed after a later draft change
- **WHEN** replay returns the original restored draft but a fresh report read identifies another active draft
- **THEN** the interface explains the changed editing context and does not install the stale replay result as current or create another draft automatically

### Requirement: Access recovery and interactions protect report data
History, detail, export and restore controls SHALL show loading, empty, authentication-required and owner-safe not-found states with safe error messages. Authorization loss SHALL clear protected visible data and cancel polling and actions. All content SHALL render as inert text; no credentials, storage keys, unrestricted sources or provider diagnostics SHALL appear in UI or logs. Controls SHALL support keyboard operation, visible focus, labeled status/error regions, accessible confirmation focus/cancel behavior, responsive layouts and reduced motion. Status refresh SHALL NOT steal focus. Editor-owned history navigation SHALL use existing unsaved-edit departure protection, and background version/export updates MUST NOT reset dirty fields or acknowledge unrelated draft edits.

#### Scenario: Foreign resources or authorization loss
- **WHEN** history/detail/status/download/restore targets an inaccessible resource or the session loses authorization
- **THEN** foreign and absent resources have indistinguishable not-found presentation, protected content clears and no further background mutation or polling occurs

#### Scenario: Keyboard-only navigation and confirmation
- **WHEN** the owner opens history, browses detail, generates/retries/downloads a PDF and confirms or cancels restoration using the keyboard on a narrow viewport
- **THEN** every action remains reachable, confirmation receives and restores focus, and updates are announced without focus theft or overflow hiding actions

#### Scenario: History navigation begins with dirty editor content
- **WHEN** the owner follows an editor-owned history link with unsaved or unresolved edits
- **THEN** the existing stay/discard protection applies and choosing stay preserves the working copy without a version or restore request
