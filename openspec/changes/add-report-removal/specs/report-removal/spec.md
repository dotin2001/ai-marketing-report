## Purpose

Allow owners to remove unwanted reports from their workspace and deny further application access while retaining original inputs and immutable history.

## ADDED Requirements

### Requirement: Owners can explicitly remove an idle report
The system SHALL provide authenticated `DELETE /api/v1/reports/{report_id}` with a required `Idempotency-Key` and existing Origin/CSRF protection. The command SHALL soft-remove only the caller's report and return HTTP 200 with `{data:{report_id,removed:true}}`. It SHALL preserve the first removal time and all report contents and private storage objects. Removal SHALL be independent of the report workflow stage. Missing or foreign reports SHALL return the same safe 404; missing authentication SHALL return 401; invalid CSRF or Origin SHALL return 403 without mutation. Invalid request structure/key SHALL use existing validation/error conventions without disclosing foreign-resource metadata.

#### Scenario: Owner removes a report with saved history
- **WHEN** the owner submits a valid removal command for a report without active jobs
- **THEN** the report becomes removed and the API acknowledges its ID and removed status
- **AND** original sources, drafts, datasets, metrics, analysis, versions, PDFs and storage objects remain unchanged

#### Scenario: Unauthorized caller tries removal
- **WHEN** an anonymous caller, foreign owner or caller without valid Origin/CSRF protection submits a removal command
- **THEN** the request is denied with the applicable safe status and no report state changes

### Requirement: Removal denies report and child-resource access
The system SHALL exclude removed reports from all listing pages and created-report highlights. Requests initiated after successful removal SHALL return owner-safe 404 for report detail, source/previews, mapping, confirmation, datasets/metrics, analysis jobs/results, drafts, versions, restoration, exports and PDF downloads. Existing creation/child-command replays SHALL NOT return or revive removed resources. All subsequent mutations and job publication for a removed report SHALL be denied. Responses already delivered or download bytes already streamed before removal cannot be recalled; an in-flight request SHALL recheck report availability at its final authorization or mutation boundary.

#### Scenario: Owner follows an old history or download link
- **WHEN** the owner opens a removed report's saved version or PDF download link
- **THEN** the application returns the same safe not-found behavior as for an unavailable report
- **AND** no snapshot or object metadata is disclosed

#### Scenario: List is paginated after removal
- **WHEN** the owner loads the first or a later report page after removing a report
- **THEN** removed reports are absent and remaining reports retain valid deterministic ordering and pagination

#### Scenario: Prior create command is replayed
- **WHEN** an owner replays an earlier report or child creation command whose result belongs to a removed report
- **THEN** the API returns safe 404 without returning the removed resource or creating a replacement

### Requirement: Removal is retry-safe and serialized with work
Equivalent removal retries SHALL acknowledge the same removed report without additional side effects or changed removal time, including an owner retry with a fresh key. A key reused with incompatible input in the same operation scope SHALL produce the existing idempotency conflict response. Missing or foreign IDs SHALL never become successful removals. A report with any queued/running analysis job or PDF export SHALL reject removal with HTTP 409 `invalid_state` and safe context identifying `report_has_active_jobs`; no state SHALL change. Concurrent removal, writes, job admission and worker transitions SHALL be serialized so no new job or report mutation can commit after removal wins. Worker redelivery for removed reports SHALL NOT call providers, render PDFs or publish results. Retry/reconciliation SHALL NOT create versions, exports or report replacements.

#### Scenario: Response is lost after removal commits
- **WHEN** the owner explicitly resends the removal request
- **THEN** the same report removal is acknowledged and no retained data or timestamps change

#### Scenario: Active work prevents removal
- **WHEN** analysis or PDF work is queued or running for the report
- **THEN** removal returns the declared conflict and the report remains usable
- **AND** a new explicit removal attempt can succeed once all such work is terminal

#### Scenario: Removal races with job admission
- **WHEN** removal and a job-creation command execute concurrently
- **THEN** either the job commits first and removal is blocked, or removal commits first and job creation is denied
- **AND** no report is removed with newly accepted active work

### Requirement: Report listing exposes an accessible confirmation flow
Each report card SHALL have a separate **Remove report** action outside its navigation link. Activation SHALL open an accessible modal naming the report, explaining that it will disappear and become inaccessible while stored data/history are retained, and stating that this release offers no restore action. Cancel and Escape SHALL close an idle dialog without a request and restore focus to the trigger. Initial focus SHALL be on Cancel; keyboard focus SHALL remain within the dialog. Only explicit confirmation SHALL send a removal command; duplicate submissions SHALL be prevented. Pending and error outcomes SHALL be announced. Success SHALL remove the report from loaded and highlighted state, announce success and move focus to the next available report action or list heading. Ordinary failures SHALL retain the card/dialog and offer explicit retry. Active-job conflicts SHALL explain waiting for jobs to finish. Authentication/CSRF failures SHALL retain the existing sign-in/session-review behavior without automatic replay.

#### Scenario: Owner cancels confirmation
- **WHEN** the owner cancels the dialog or presses Escape before submitting
- **THEN** no removal request is sent and focus returns to the report's removal action

#### Scenario: Owner confirms removal
- **WHEN** the owner confirms removal and the server acknowledges success
- **THEN** the dialog closes, the report disappears from every local list/highlight and success is announced
- **AND** an empty list shows the existing empty state

### Requirement: Uncertain outcomes do not trigger automatic mutations
The frontend SHALL retain a removal intent and key only in memory during ambiguous transport/server failures and allow explicit retry of that same intent. It SHALL keep the last-known report visible with an uncertain outcome until an authoritative removal acknowledgement or refreshed list resolves availability. Concurrent list reads that began before successful removal SHALL NOT reinsert that report in the current mounted listing. Reload SHALL read persisted state and SHALL NOT resend a removal request. A not-found response from ordinary detail access SHALL NOT alone claim successful removal.

#### Scenario: Connection fails after confirmation
- **WHEN** a removal response is lost or cannot be validated
- **THEN** the interface announces the uncertain outcome and offers explicit retry using the retained key
- **AND** it neither silently removes the card nor automatically sends another mutation

#### Scenario: Stale list response arrives after success
- **WHEN** a list/highlight response started before removal arrives after removal was acknowledged
- **THEN** the removed report is not reinserted into the current listing
