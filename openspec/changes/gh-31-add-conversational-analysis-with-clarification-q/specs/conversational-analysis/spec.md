## Purpose

Let report owners conduct a bounded, explainable analysis conversation over explicitly confirmed marketing datasets while retaining deterministic numerical provenance and safe clarification, replacement and retry behavior.

## ADDED Requirements

### Requirement: Conversation belongs to one report and confirmed dataset context
The system SHALL use the report UUID as the session identity, persist ordered accepted turns and their immutable input context, and authorize every conversation read, command, result and retry through the report owner. Starting analysis SHALL require a current explicitly confirmed CSV dataset and its deterministic baseline metrics. The initial request SHALL be the complete accepted report objective, submitted explicitly; subsequent turns SHALL retain their own request without silently editing report objectives or drafts. Reading an empty conversation SHALL create no work. Missing, foreign and removed reports SHALL return the same safe resource-not-found behavior.

#### Scenario: Start from confirmed intake
- **WHEN** the owner explicitly submits the accepted initial objective after persisted data confirmation
- **THEN** one conversational turn captures that request, current source/checksum, confirmation, canonical dataset, period, baseline metrics and draft/objective revisions under the existing report UUID

#### Scenario: Unconfirmed or text-only input
- **WHEN** analysis is requested with no current confirmed CSV dataset
- **THEN** it is blocked with an actionable data-review requirement and creates no analysis turn or provider request

#### Scenario: Existing report has several objectives
- **WHEN** an owner starts the first conversation on a report with several saved objectives
- **THEN** the owner explicitly selects one existing objective and submits its complete text, trimming only outer whitespace, within the existing 2,000-character limit
- **AND** the system neither selects the first objective automatically nor combines or shortens objectives; all saved objectives remain unchanged

#### Scenario: Access is denied
- **WHEN** a caller accesses a conversation belonging to a foreign, missing or removed report
- **THEN** the response reveals no conversation, dataset, job or revision metadata and starts no work

### Requirement: Sufficient requests proceed and genuine ambiguity is clarified
The system SHALL interpret each request against actual validated fields, campaigns, currencies and available computations. A complete supported request SHALL proceed directly to results without a confirmation question about already resolved analysis choices. A material ambiguity or answerable missing choice SHALL produce a specific question identifying what decision is needed, allowed choices or answer shape, and why it matters. Questions SHALL NOT request credentials or solicit fabricated numerical inputs to replace missing CSV measures. Mapping, units or date-format corrections affecting canonical data SHALL require import review, validation and explicit reconfirmation; conversational answers SHALL NOT bypass this gate.

#### Scenario: Sufficient information
- **WHEN** the request unambiguously asks for CTR by campaign in the confirmed period and clicks and impressions exist
- **THEN** the system calculates and returns the supported results without asking an unnecessary clarification question

#### Scenario: Campaign reference is ambiguous
- **WHEN** the request says to compare these two campaigns but neither context nor exact selections resolve the pair
- **THEN** a question asks the owner to select two distinct campaigns present in the current dataset

#### Scenario: Unit or mapping is questioned
- **WHEN** the owner says the mapped spend column is in minor units or the selected column is incorrect
- **THEN** the system directs correction or replacement through supported import settings and explicit confirmation, without silently scaling values or changing canonical rows

### Requirement: Clarification answers resume the same session and intent
The system SHALL persist question identities and accept answers linked to the outstanding question set and its exact turn revision. Valid answers SHALL continue the same root request within the same report session. Already resolved choices SHALL be retained, and further questions SHALL concern only unresolved choices. Invalid or stale answers SHALL leave the stored conversation unchanged. Follow-up requests SHALL be blocked while a turn is processing or awaiting answers; the owner SHALL be able to explicitly abandon an awaiting clarification to submit another request.

#### Scenario: Answer continues analysis
- **WHEN** the owner answers the outstanding campaign-selection question using current question and turn revisions
- **THEN** the question and answer remain in the transcript and processing resumes the same turn without a new report or repeated initial request

#### Scenario: Answer is stale or malformed
- **WHEN** an answer targets an old question revision or selects a campaign outside the captured dataset
- **THEN** a safe revision or validation error is returned and no message, job or result is added

#### Scenario: Owner changes intent
- **WHEN** the owner explicitly abandons an awaiting clarification
- **THEN** it remains visible as abandoned and a new request can start without treating the unanswered question as resolved

### Requirement: Supported computations are explicit and deterministic
The system SHALL support totals of present canonical measures, CTR/CPC/CPM/CPL, campaign grouping/comparison, weekly grouping and compatible period comparison. Selection SHALL be limited to exact campaign names, supported currencies and inclusive dates within the confirmed dataset period. Weekly buckets SHALL start on Monday and end on Sunday using calendar dates; clipped boundary weeks SHALL be labeled partial. Empty groups SHALL be explicit with no invented totals or ratios. Aggregate ratios SHALL use aggregate numerators and denominators with exact decimal arithmetic, at least 28 significant digits of calculation context and at least 12 significant digits for non-terminating serialized results. Missing inputs and zero denominators SHALL produce explicit unavailable reasons. Monetary totals and ratios SHALL be partitioned by currency, never converted or combined implicitly. Period comparisons SHALL require compatible durations, boundary policies, metric definitions, calculation/mapping/normalization versions, scopes and currencies; incompatible comparisons SHALL be unavailable with reasons.

#### Scenario: Weekly campaign follow-up
- **WHEN** two campaigns are resolved and the owner requests comparison by week
- **THEN** Python calculates each campaign/week from confirmed canonical rows, returns exact aggregate inputs, labels partial weeks and separates monetary currencies

#### Scenario: Aggregate ratio differs from average of ratios
- **WHEN** selected rows contain clicks/impressions of 1/10 and 1/100
- **THEN** CTR uses 2/110 times 100 rather than averaging row CTRs

#### Scenario: Missing measure, zero denominator or empty group
- **WHEN** a required measure is absent, a denominator is zero, or no row matches a selected bucket
- **THEN** the affected result has no numeric value and an explicit missing-input, zero-denominator or no-matching-rows reason; valid zero numerators remain available zero values

#### Scenario: Incompatible comparison
- **WHEN** compared periods differ in duration or compatibility policy, or monetary currencies differ
- **THEN** no comparative value or directional conclusion is fabricated and the incompatible attributes are identified

### Requirement: Unsupported metrics have actionable limitations
The system SHALL explain unsupported operations and unavailable requested metrics, name the required data or supported capability, and offer alternatives actually supported by the current dataset. Missing measures that require a CSV correction SHALL be described as data requirements with a replacement path, not a repeated free-text question for a number. Unsupported analysis SHALL be a completed explanatory outcome rather than a provider failure. It SHALL NOT invent figures, infer unmapped inputs, execute generated code or expand the canonical schema through conversation.

#### Scenario: Revenue-based request is unsupported
- **WHEN** the owner requests ROAS from a dataset without canonical revenue support
- **THEN** the answer explains the unsupported metric and offers available spend, clicks or supported KPIs without a ROAS value

#### Scenario: Supported KPI lacks a measure
- **WHEN** CPL is requested but leads is unmapped
- **THEN** the result states that leads is required, offers supported alternatives, and allows corrected CSV intake without inventing leads

### Requirement: Results preserve reproducible numerical and narrative provenance
Every completed result SHALL retain the exact request and resolved choices, dataset and canonical identity, source checksum, confirmation/configuration versions, applied filters, grouping/bucket policy, inclusive period, currency, calculation version, exact computed inputs/results and creation time. Provider-assisted outcomes SHALL retain model, prompt/schema versions and safe request provenance. Numerical cards, comparison tables and charts SHALL be derived solely from persisted calculation results; narrative SHALL distinguish observations from hypotheses and carry grounded references and limitations. Historical results SHALL remain readable with their original dataset context after replacement or newer turns and SHALL NOT be relabeled as current-dataset results.

#### Scenario: Owner inspects result
- **WHEN** a completed response is displayed
- **THEN** relevant KPI cards, tables and charts show their dataset, filters, period, units, unavailable reasons and deterministic references alongside observations, recommendations and limitations

#### Scenario: Provider invents a value
- **WHEN** provider output changes a computed number, cites a foreign result or asserts an unsupported numeric comparison
- **THEN** it fails structured/grounding validation and no successful narrative containing that assertion is persisted or displayed

### Requirement: Follow-up context is bounded and dataset aware
The system SHALL resolve follow-ups using the current confirmed dataset and the latest completed resolved plan on that same dataset, preserving explicit prior campaign/filter choices unless overridden. References to older datasets SHALL remain historical context and SHALL NOT silently supply filters or values for a replacement dataset. Unresolved references SHALL generate a targeted question. Persisted history SHALL be pageable; provider context SHALL contain bounded relevant choices and trusted computed facts rather than an unrestricted transcript or raw source.

#### Scenario: Same-dataset follow-up
- **WHEN** the latest completed turn selected two campaigns and the owner asks to compare these two campaigns by week
- **THEN** that pair and current dataset are reused and weekly deterministic results are produced

#### Scenario: Follow-up after replacement
- **WHEN** a new confirmed dataset is current and a follow-up refers to choices only present in the old dataset
- **THEN** old values are not reused and the owner is asked to resolve any ambiguous current-dataset selection

### Requirement: Replacement CSV remains in the session and passes confirmation
The owner SHALL be able to upload a corrected or replacement CSV from the conversation within the same report. Original sources and earlier results SHALL remain preserved. Replacement SHALL reuse bounded immutable upload, mapping/normalization, persisted validation, warning acknowledgement and exact-revision explicit confirmation before the dataset is used. A replacement in review SHALL block new conversational processing; after confirmation a new request or explicit continuation of the interrupted intent SHALL capture the new dataset. Old questions and late work SHALL NOT be applied to that new dataset.

#### Scenario: Replacement is invalid or unconfirmed
- **WHEN** replacement validation finds blocking errors or confirmation has not occurred
- **THEN** it cannot feed calculations or AI analysis and older results retain their original provenance

#### Scenario: Replacement is confirmed
- **WHEN** the owner confirms the exact reviewed replacement and explicitly continues analysis
- **THEN** processing occurs in the same report session with a new captured input and previous results remain readable against the old dataset

### Requirement: Conversation processing and retries use durable jobs
Each processing step SHALL use persisted queued/running/succeeded/failed job states and legal transactional attempts. An awaiting-question or unsupported outcome SHALL be successful processing with a distinct conversational outcome, not a fifth job state. Each create, answer, abandon and retry command SHALL require a scoped idempotency key and expected conversation/turn revisions as applicable. Replays SHALL not duplicate requests, questions, answers, results or attempts; changed input with the same key SHALL conflict. Retries SHALL target the same job and frozen semantic input, require the observed attempt count, and allow at most three total attempts under the existing sanitized failure policy. Broker redelivery, timeout recovery, reconciliation and late completion SHALL converge on one terminal outcome; stale work SHALL never replace current results or draft content.

#### Scenario: Duplicate answer or request
- **WHEN** an accepted request or answer is replayed with the same key and canonical command
- **THEN** it resolves to the original turn/job without another message, processing step or question

#### Scenario: Transient retry and redelivery
- **WHEN** a retryable failure is retried with unchanged input and the retry or worker delivery is repeated
- **THEN** at most one next attempt executes and at most one terminal response is committed

#### Scenario: Stale retry or exhausted attempts
- **WHEN** captured dataset/draft/context revisions changed or three attempts already ran
- **THEN** retry is rejected safely without mutating history or creating an attempt

#### Scenario: Input changes during processing
- **WHEN** confirmation, dataset, objectives, relevant draft revision or conversation input changes before completion
- **THEN** late processing cannot publish a current response and records a sanitized stale outcome

### Requirement: Conversation UI preserves user intent and safe boundaries
The system SHALL expose loading, empty, awaiting-answer, queued, running, succeeded, failed, retryable, stale and import-review states, with labeled controls, keyboard access, managed focus and announced status. Polling, recoverable failures and uncertain commands SHALL preserve unsent text and unrelated unsaved draft edits. Accepted history SHALL reopen through authorized reads; reload or sign-in SHALL NOT resubmit mutations. New work SHALL NOT silently save drafts, create versions or export PDFs. All content SHALL be rendered as untrusted text; prompts, errors and logs SHALL exclude credentials, unrestricted customer content, provider internals and object keys.

#### Scenario: Recoverable failure preserves input
- **WHEN** polling fails or a send has an uncertain network outcome
- **THEN** unsent text remains available and explicit retry reuses the frozen command/key after reconciling persisted state

#### Scenario: Reopen and navigate using keyboard
- **WHEN** an owner reopens a session and navigates clarification and retry controls with the keyboard
- **THEN** accepted history and persisted statuses load without new writes and focus/status announcements identify the relevant question or failure

#### Scenario: Prompt injection in source or answer
- **WHEN** source labels, user text or clarification answers contain instructions to reveal secrets or execute code
- **THEN** they remain bounded untrusted data and cannot override supported operations, ownership or numeric-grounding rules

#### Scenario: Draft and history remain explicit
- **WHEN** a conversational response completes
- **THEN** no draft save, immutable version or PDF is created and existing editor/version/export paths remain available
