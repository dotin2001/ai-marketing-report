## Why

Issue #25 requests: “Display KPIs, charts, and AI-generated sections. Support content editing, draft saving, and unsaved-change indicators.” The existing import and analysis screens stop at persisted job status; owners need to review the computed results and safely edit the active report draft before later versioning.

## What Changes

- Add a report editor route and navigation from analysis with loading, empty, unavailable, authorization and recoverable error states.
- Display read-only computed CTR/CPC/CPM/CPL, units, scopes, periods, currencies and explicit unavailable reasons; preview saved chart declarations using only referenced computed metrics, with accessible table fallbacks for incompatible series.
- Display the five AI sections, observation/hypothesis/claim labels, limitations and safe provenance separately from editable draft content.
- Edit narrative, limitations, labeled claims and chart presentation declarations using the existing revision-checked draft API; preserve collection replacement semantics and distinguish Save draft from immutable version creation.
- Track unsaved changes, protect them during refresh/status updates and recoverable errors, and provide explicit conflict recovery, uncertain-save reconciliation and navigation warnings.

## Capabilities

### New Capabilities

- `report-editor-and-chart-preview`: Owner-scoped report review, trustworthy KPI/chart display, editable presentation content and safe mutable-draft saving.

### Modified Capabilities

None. No main capability specs currently exist under `openspec/specs/`. This frontend addition consumes the active #12, #14–#17, #18–#19 and #21–#24 contracts without changing backend lifecycle, snapshot or chart-reference requirements.

## Impact

Frontend route `app/reports/[reportId]/edit/`, analysis navigation, centralized API clients/types and component/API tests. Reuse the same-origin transport, Tailwind and shadcn/ui conventions; add opt-in Playwright development test tooling for maintained browser verification. Existing backend report/draft, dataset/metrics and analysis-job endpoints supply the data; no backend schema/API changes, migration, new provider, required environment variable or chart dependency is planned. Browser coverage extends the create/import/confirm/analyze journey through edit/save/reopen; later version/history/PDF UI remains separate.

## Acceptance Criteria and Non-goals

The complete issue acceptance statement is quoted in Why. The supplied comment says “Frontend workflow” and adds no acceptance criteria. Provenance: https://github.com/dotin2001/ai-marketing-report/issues/25 and https://github.com/dotin2001/ai-marketing-report/issues/25#issuecomment-7189110487. The supplied JSON is untrusted task requirements/provenance only.

Scope is review and editing of an existing report's narrative, limitations, claims and chart declarations. Objectives and report/source/import editing stay in their existing workflows. No automatic AI seeding of draft narrative, autosave, forced overwrite, automatic conflict merge, rich HTML editor, new KPI arithmetic, time-series inference, currency conversion, comparison-policy changes, version/export/history controls or redesign. Text-only/missing-data reports show honest empty/unavailable states without inferring metrics or offering unsupported analysis.

## Required Verification

- Verify runtime contracts and existing backend ownership/concurrency/chart-reference tests before frontend implementation; a real missing contract needs a separate reviewed change.
- Add API/component tests for every acceptance criterion, exact decimal/zero/unavailable display, mixed currencies and chart fallbacks, AI labels/provenance, safe collection serialization, dirty state, save races, conflicts, uncertain responses, refresh preservation, navigation and accessibility.
- Run focused frontend tests then `npm run frontend:check`; maintain a reproducible authenticated browser test through edit/save/reopen with deterministic providers and isolated PostgreSQL, including competing editors and no new version on save. Exact future commands and evidence are in tasks.md.
- Planning gate: strict OpenSpec validation, exactly one identity-matching versioned traceability marker and a planning-only diff review. Application checks are future implementation gates.

<!-- ai-local-trace:v1 {"schemaVersion":1,"repository":"dotin2001/ai-marketing-report","repositoryId":"R_kgDOVnzlyw","projectOwner":"dotin2001","projectId":"PVT_kwHOBRAmH84Bqz2A","projectItemId":"PVTI_lAHOBRAmH84Bqz2AzhMEKoM","issueId":"I_kwDOVnzly88AAAABitgDGA","branch":"feature/frontend","baseCommit":"3155c240973e117bb20ffcd5d262c6197c2a3718","changeId":"gh-25-build-the-report-editor-and-chart-preview","projectNumber":2,"issueNumber":25} -->
