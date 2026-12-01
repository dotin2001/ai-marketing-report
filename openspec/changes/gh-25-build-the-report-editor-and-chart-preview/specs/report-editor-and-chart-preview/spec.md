## Purpose

Enable report owners to review trustworthy computed KPIs, chart previews and AI analysis, edit report presentation content, and save a mutable draft without losing unsaved work or altering immutable history.

## ADDED Requirements

### Requirement: Editor reads are owner-scoped and explicit about readiness
The editor SHALL be reachable from report analysis and directly by report identity. Opening, reloading or refreshing it MUST only read authorized persisted resources, without starting analysis or creating a draft save, version or export. It SHALL show loading, empty draft, missing confirmed metrics, absent analysis, recoverable read failure, authentication-required and owner-safe not-found states. It MUST reconcile draft, dataset, metric-set and attached analysis identities before presenting related data as current; historical or mismatched results MUST NOT be substituted for current results.

#### Scenario: Open an analyzed report
- **WHEN** the owner opens the editor for an analyzed report
- **THEN** it displays the current draft and matching metric/analysis data with navigation back to analysis and import review, without a mutation

#### Scenario: Report has no structured metrics or analysis
- **WHEN** the owner opens a text-only report or a report without current metrics or analysis
- **THEN** the draft remains reviewable and editable, missing panels explain their absence and guide the owner to the appropriate existing workflow, and no values are inferred

#### Scenario: Authorization is lost
- **WHEN** an editor read or save returns authentication-required or owner-safe not-found
- **THEN** protected report content is removed from the visible editor, further reads and mutations stop until an explicit authorized recovery, and foreign and absent resources have the same not-found presentation

### Requirement: KPI display preserves computed meaning and provenance
The editor SHALL display backend-computed CTR, CPC, CPM and CPL results as read-only values with units, scope/group, reporting period and currency where applicable. It SHALL retain exact decimal strings and provide their exact values, aggregate inputs, calculation version/time and data identity for inspection. Presentation rounding MUST NOT change inputs or persisted metrics. Unavailable results SHALL display their explicit reason and supporting field where supplied, never a substituted zero or invented value. Valid available zero SHALL remain distinguishable from unavailable. Spend currencies MUST remain separate and incompatible periods MUST NOT produce a comparative conclusion.

#### Scenario: Available zero and unavailable result
- **WHEN** metrics include available CTR zero and CPC unavailable for a zero denominator
- **THEN** CTR shows zero with its unit while CPC shows unavailable and the zero-denominator explanation without a numeric substitute

#### Scenario: Exact values and mixed currencies
- **WHEN** current results include exact decimal values, a nonterminating CTR quotient and USD/EUR spend metrics
- **THEN** the editor preserves the received decimals and scope metadata, offers exact-value inspection and displays each spend result with its own currency without summing or converting them

### Requirement: Chart previews use only compatible referenced metrics
The editor SHALL preview ordered draft chart declarations of type bar, line or table using only the declaration's referenced current computed metric IDs. It SHALL support adding, editing, removing and reordering chart declarations with a title, scope, optional axis labels and one to eight unique current metric IDs, up to sixteen charts. Numeric overrides MUST NOT be accepted. Every chart SHALL include an accessible data table with exact values, units and unavailable reasons. Graphical series SHALL require available compatible values with matching metric definition, units, currency, scope, reporting period, canonical identity and calculation version. Incompatible, unavailable, all-zero or unrepresentable graphical series SHALL use an explained table fallback; missing or stale references SHALL be identified and block saving the affected chart until explicitly corrected or removed. A line preview SHALL disclose declaration order and MUST NOT imply an inferred time series or period comparison.

#### Scenario: Preview and save a chart declaration
- **WHEN** the owner selects compatible current metric IDs, labels a bar chart and saves the draft
- **THEN** the preview and reopened chart use those same computed metrics in the declared order and the mutation contains references and presentation fields without numeric values

#### Scenario: Incompatible currencies or units
- **WHEN** a declaration mixes monetary currencies, incompatible units or unavailable metrics
- **THEN** the preview explains the fallback and displays separate table rows with exact units/reasons without a misleading graphical comparison

#### Scenario: Stale metric reference
- **WHEN** the report's current metric set changes and a chart references an old result
- **THEN** the chart is marked unresolved, no old value is presented as current, and the owner must explicitly remap or remove the chart before saving that chart collection

### Requirement: AI analysis remains distinct from editable report content
The editor SHALL show validated summary, findings, anomalies, recommendations and data gaps for the attached current analysis, preserving section order, observation/hypothesis/user-claim labels and public model, prompt-version, request-provenance and creation metadata. Saved narrative, limitations and claims SHALL remain distinguishable from immutable AI output and computed metrics. An explicit use-in-draft action SHALL copy a selected AI item into editable narrative with its section and classification, create an unsaved change and preserve the immutable original. Loading or completing analysis MUST NOT automatically seed, replace or merge draft content. Missing or unreadable analysis SHALL leave the draft usable with an explicit state.

#### Scenario: Review AI and edit a copy
- **WHEN** the owner copies a hypothesis from AI findings into the draft and edits its text
- **THEN** the editable copy remains labeled as a hypothesis, unsaved changes are indicated and the original AI item and provenance remain unchanged

#### Scenario: Analysis completes while editing
- **WHEN** a refreshed analysis result becomes available while the owner has unsaved narrative
- **THEN** the updated analysis appears only as reconciled read-only reference material and does not overwrite or reset local edits

### Requirement: Draft editing respects bounded collection replacement
The owner SHALL be able to add, edit, remove and reorder narrative within the five supported sections, limitations, labeled user claims and chart declarations. Labels SHALL remain explicit, and claims SHALL always be user claims. The editor SHALL validate the existing backend bounds and submit only changed permitted collections, each as its complete ordered replacement, with empty lists representing explicit clearing. Omitted collections SHALL remain unchanged. Existing identities SHALL be retained only for unchanged items; changed or new items SHALL be submitted as replacements without an old identity. Source content, computed numbers, ownership, lifecycle state, AI provenance and version/job fields MUST remain outside the editable payload. Objectives and report metadata SHALL be read-only in this editor.

#### Scenario: Change one item and clear another collection
- **WHEN** the owner changes a narrative item and clears limitations while leaving claims and charts untouched
- **THEN** the save contains the complete updated narrative and an empty limitations list, omits claims and charts, and supplies no old identity for the changed narrative item

#### Scenario: Validation prevents an invalid save
- **WHEN** content is blank or exceeds backend bounds, a claim loses its required label, or a chart contains invalid references
- **THEN** the editor gives safe field-level feedback, preserves the entered content and prevents an invalid draft save

### Requirement: Save draft is revision-checked and creates no immutable version
Save draft SHALL submit the expected active draft revision to the existing draft-save operation. Only an acknowledged and validated successful response SHALL establish the new saved baseline and revision. Repeated clicks during one in-flight save MUST NOT create concurrent saves. Saving SHALL neither create nor modify a version, PDF, source, metric result or analysis result. A clean draft SHALL not submit a save. The interface SHALL clearly distinguish unsaved, saving, saved, validation failure, uncertain outcome and revision conflict states.

#### Scenario: Save and reopen
- **WHEN** the owner saves valid dirty content against the current revision and reopens the editor
- **THEN** the updated content and returned revision persist, the indicator is clean and no new immutable version, export or analysis operation exists

#### Scenario: Double click while saving
- **WHEN** the owner activates Save draft repeatedly before a response arrives
- **THEN** only one frozen command is in flight and the saved revision is taken from its successful response

#### Scenario: Type while a save is pending
- **WHEN** the owner edits more content after a save command is captured but before it succeeds
- **THEN** acknowledgement updates the saved baseline for the captured content while later edits remain visible and dirty

### Requirement: Recoverable failures and revision conflicts preserve local work
A failed or conflicting save SHALL preserve the working content and MUST NOT silently overwrite a newer server revision. Revision conflict recovery SHALL expose the current authorized saved draft separately from the local working copy. The owner SHALL explicitly choose to discard local work or review and reapply intended collection replacements against the latest revision; no automatic merge, force-save or silent revision rebasing is permitted. For an uncertain save outcome the editor SHALL reconcile an authorized reread with the captured command and revision before declaring success or permitting a new save. A retry of an unresolved original command MUST retain its original payload and expected revision, so a committed command cannot apply twice.

#### Scenario: Competing editor saves first
- **WHEN** the server rejects a stale expected revision
- **THEN** the local copy remains visible, the newer server content is reviewable separately and another save requires explicit recovery against the current saved baseline

#### Scenario: Response is lost after commit
- **WHEN** a save may have committed but its response is unavailable
- **THEN** the editor keeps the captured command and local copy, rereads current state and marks it saved only when the next revision and normalized submitted collections match; otherwise it shows an unresolved or conflict state without automatic resubmission

#### Scenario: Recoverable read or validation failure
- **WHEN** refresh fails transiently or a draft save returns safe validation errors
- **THEN** local content and dirty indicators remain intact, safe retry/correction actions are offered and no raw provider or server diagnostic is shown

### Requirement: Unsaved changes survive refresh and are guarded on departure
Unsaved-change indicators SHALL reflect differences between the editable working copy and the acknowledged saved baseline, including add/remove/reorder and chart changes. Reverting all changes SHALL clear the dirty indicator. Status polling, focus refreshes and older asynchronous responses MUST NOT replace dirty fields, regress an acknowledged revision or apply data from another report. In-app editor exit actions SHALL warn while dirty or unresolved and permit staying or explicit discard; supported browser unload protection SHALL be enabled only while necessary. The interface MUST NOT promise recovery of unsaved content after a forced reload or browser closure.

#### Scenario: Polling and focus refresh during editing
- **WHEN** background status updates or focus refreshes arrive while the owner is editing
- **THEN** local text, selection and chart changes remain intact and a changed server revision triggers review guidance rather than replacement

#### Scenario: Revert or leave
- **WHEN** the owner reverts all edits or chooses an in-app exit while dirty
- **THEN** reverting restores a clean indicator, while leaving a dirty draft requires explicit discard and choosing stay preserves all edits

### Requirement: The editor is accessible and treats displayed text as untrusted data
All controls SHALL support keyboard use, visible focus, associated labels and accessible validation/status messages. Save errors SHALL focus an error summary without status updates stealing focus. Charts SHALL have meaningful text/table equivalents, responsive overflow and reduced-motion behavior. Source, AI, claim and user text SHALL render as inert text rather than executable markup. The frontend MUST NOT disclose credentials, storage keys, unrestricted source/provider content or log customer draft/analysis content, and MUST NOT persist unsaved report data in browser storage as a recovery shortcut.

#### Scenario: Keyboard-only edit and recovery
- **WHEN** the owner navigates, edits, previews charts and recovers from a save error using the keyboard on a narrow viewport
- **THEN** every action remains reachable with visible focus, errors are associated with fields and chart information is available without hover or color alone

#### Scenario: Markup-like AI or user content
- **WHEN** analysis, claim or draft text contains markup or script-like strings
- **THEN** it is shown as inert labeled text without execution, unsafe HTML insertion or content-bearing logs
