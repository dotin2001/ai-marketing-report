## Purpose

Let report owners explicitly request analysis, follow its persisted progress, recover status after reloading, and safely retry eligible failures without losing newer work.

## ADDED Requirements

### Requirement: Analysis requires current confirmed input
The frontend SHALL offer an Analyze action for an authorized report with a current confirmed dataset, current metric result set and active draft revision, subject to persisted lifecycle state. It SHALL display loading, no-job, blocked and submission states separately. It MUST NOT start analysis on entry, confirmation, reload or polling, or derive confirmation from a raw preview. Unconfirmed or unsupported pasted input SHALL show review guidance instead of an enabled action.

#### Scenario: Owner explicitly analyzes confirmed data
- **WHEN** an owner selects Analyze for ready current input
- **THEN** the frontend submits that draft revision, dataset and metric identity with an idempotency key and displays the returned persisted job state

#### Scenario: Source is not confirmed
- **WHEN** the report lacks current confirmed dataset or metrics
- **THEN** analysis is blocked with a reason and navigation to source review, and no job is created

#### Scenario: Ready report has no job
- **WHEN** an authorized ready report has no matching persisted analysis job
- **THEN** the page explains that analysis has not started and offers Analyze without submitting it automatically

### Requirement: Persisted jobs have explicit accessible status
The frontend SHALL distinguish `queued`, `running`, `failed` and `succeeded`, labeling `succeeded` as Completed. It SHALL show the logical job's attempt count and safe failure explanation where applicable, and SHALL distinguish a request awaiting acknowledgement from a persisted queued job. A historical outcome MUST NOT be presented as current analysis success. Status alone MUST NOT modify narrative, metrics, versions or PDFs.

#### Scenario: Job advances to completion
- **WHEN** persisted status advances from queued to running to succeeded and its result is current for the report
- **THEN** the page displays Queued, Running and Completed respectively and stops active polling at the terminal outcome

#### Scenario: Job fails
- **WHEN** persisted status is failed
- **THEN** the page shows Failed with a safe reason and policy-appropriate recovery action while preserving prior valid results

#### Scenario: Earlier success no longer represents current work
- **WHEN** a succeeded job's result is not the report's current analysis result
- **THEN** its outcome is labeled as an earlier analysis and does not imply the current input is completed

### Requirement: Reload recovers authoritative current status
On entry, reload and explicit refresh, the frontend SHALL read owner-authorized report and persisted job data to recover the applicable logical job, attempt count and outcome. It SHALL reconcile captured dataset, metric and draft references with current report data, and use the current result reference to establish attached completion. It MUST NOT assume the newest-created job is current, rely on browser storage as status authority, or declare no job while relevant history remains unread.

#### Scenario: Reload in every persisted state
- **WHEN** the owner reloads while the applicable job is queued, running, failed or succeeded
- **THEN** the corresponding persisted status and attempt count are restored without a create or retry mutation, and active polling resumes only for queued or running jobs

#### Scenario: Relevant job is beyond the first history page
- **WHEN** newer historical jobs precede the applicable job in paginated history
- **THEN** recovery follows pagination and reads candidate details until it establishes the applicable job or exhausts history

#### Scenario: Input changed since the previous analysis
- **WHEN** captured references no longer match current input
- **THEN** the previous job is distinguished as historical, retry is unavailable for changed input, and current lifecycle data determines the next permitted action

### Requirement: Only eligible failed attempts can be retried
The frontend SHALL offer Retry analysis only for a failed job whose public failure is retryable, whose visible input references remain current and whose backend retry budget permits another attempt. Retry SHALL submit the observed attempt count and a scoped idempotency key to the same logical job. The backend SHALL remain authoritative for semantic freshness and retry policy. Non-retryable, stale and exhausted failures SHALL have an explanation and SHALL NOT be bypassed by silently creating a new job for unchanged input.

#### Scenario: Eligible failure is retried
- **WHEN** the owner selects Retry analysis for a current retryable failure
- **THEN** the same job is submitted with the observed count and displays the returned queued or later persisted state without duplicating the logical operation

#### Scenario: Retry is ineligible
- **WHEN** the job is non-retryable, input is visibly stale, or the attempt budget is exhausted
- **THEN** Retry analysis is unavailable with an explanation, and no mutation is sent

#### Scenario: Server rejects stale or concurrent retry
- **WHEN** retry returns revision conflict or job-not-retryable
- **THEN** the frontend explains the conflict, refreshes authoritative status and preserves local content without automatically submitting another command

### Requirement: Repeated clicks and uncertain responses retain command identity
The frontend SHALL guard in-flight mutations and freeze each create or retry payload with its idempotency key. After response loss it SHALL offer reconciliation and explicit resubmission of the identical command/key, rather than silently allocating another key or reporting failure of the underlying job. A new key SHALL be used only for a distinct explicit command. Request recovery and Retry analysis SHALL be clearly distinct actions.

#### Scenario: Rapid repeated click
- **WHEN** Analyze or Retry analysis is selected repeatedly before acknowledgement
- **THEN** one frontend submission proceeds and duplicate logical work is prevented by the backend idempotency contract

#### Scenario: Accepted mutation response is lost
- **WHEN** a create or retry request fails at the transport boundary after possible acceptance
- **THEN** the page marks submission outcome uncertain, reads persisted status and permits only identical-command/key resubmission for that unresolved command

#### Scenario: Idempotency key conflicts
- **WHEN** the backend returns idempotency conflict
- **THEN** the page presents safe recovery guidance without silently replacing the key or replaying changed input

### Requirement: Status refresh preserves local work and rejects stale responses
Polling and recovery SHALL update only analysis status and read-only current-reference data, preserving unsaved local content. Polling SHALL be bounded, non-overlapping and stoppable on terminal state, route change or unmount. Responses for an older report, job, attempt or recovery generation MUST NOT replace newer state. Read failures SHALL be distinct from persisted job failures and SHALL offer read recovery without automatically retrying analysis.

#### Scenario: Status read fails while work is running
- **WHEN** a status request encounters a recoverable read error
- **THEN** the last known persisted status remains labeled as not refreshed, local edits remain intact and an explicit status-refresh action is available

#### Scenario: Late response follows navigation or retry
- **WHEN** an older response arrives after a report switch, newer attempt or newer recovery
- **THEN** it is ignored and cannot regress the displayed attempt or status

#### Scenario: Polling receives terminal status while local edits exist
- **WHEN** polling observes completion or failure
- **THEN** polling stops and updates feedback without replacing unsaved local input or importing result text into an editor

### Requirement: Feedback is accessible and ownership safe
Actions SHALL be keyboard accessible, have visible focus and disabled-state explanations, and communicate status through text and a polite live region. Action errors SHALL have a focusable summary without moving focus on every poll. Unauthenticated and missing/foreign resources SHALL have distinct safe page states; authentication loss SHALL clear protected status and stop polling. Errors and displayed data MUST NOT reveal provider payloads, prompts, credentials, storage keys or unrestricted source data, and untrusted text MUST remain inert.

#### Scenario: Keyboard user follows analysis progress
- **WHEN** the owner operates Analyze, status refresh and eligible Retry analysis using the keyboard
- **THEN** controls have accessible names and focus indicators, transitions are announced without focus theft and reduced-motion use does not obscure status

#### Scenario: Authorization fails during status recovery
- **WHEN** a read returns unauthenticated or owner-safe resource-not-found
- **THEN** the page stops polling and shows the appropriate safe state without exposing protected job metadata or automatically mutating anything

#### Scenario: Unexpected failure content is returned
- **WHEN** failure data contains an unknown code, provider detail or markup-like text
- **THEN** only approved safe feedback is displayed as inert text and raw response content is neither rendered nor logged
