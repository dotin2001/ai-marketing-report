## 1. Typed API and authenticated entry

- [x] 1.1 Add centralized typed preflight access and existing-step orchestration adapters using shared API/error/CSRF handling; verify `tests/analysis-intake-api.test.ts` covers runtime envelopes, safe errors, omitted versus empty mappings, request options and unchanged mutation payload/key retries. Transfers parent task 3.1.
- [x] 1.2 Compose one CSV/request entry as the authenticated home primary action with secondary listing/manual creation and safe login destinations; verify `tests/analysis-intake.test.tsx` covers default post-login home, required single file, bounded nonblank Unicode request, labels/field errors and retained inputs, and that Analyze invokes preflight only. Transfers parent task 3.2.

## 2. Review, persistence and recovery

- [x] 2.1 Render preflight suggestions, derived metadata/provenance, bounded previews/counts and actionable ordinal/date/unit questions with explicit re-preflight after corrections; verify duplicate/unknown headings, absent/blank/zero semantics and stale asynchronous responses never silently set mappings, overwrite edits or enable continuation. Transfers parent task 3.3.
- [x] 2.2 Implement explicit Continue to data review as ordered existing report creation, original CSV upload, mapping save and persisted validation while retaining completed IDs; verify API/component tests prove one report/source, original objective/checksum, correct expected revisions and no automatic confirmation or AI/version/PDF work. Transfers parent task 3.4.
- [x] 2.3 Integrate existing ImportReview with only matching saved configuration/persisted validation evidence; verify exact-revision explicit confirmation, complete warning acknowledgement, edit invalidation, normalized sample identity, returned dataset/metric identities and Continue to analysis navigation with current report/draft/objective identities, while existing import review behavior remains covered. Transfers parent task 3.5.
- [x] 2.4 Implement failed/uncertain-step retry with frozen commands/keys, save reconciliation, in-flight suppression and explicit restart after potentially durable work; verify lost create/upload/confirmation acknowledgements, partial failures, revision/key conflicts, session expiry and late responses preserve local intent without automatic replay on render/reload/sign-in. Transfers parent task 3.6.

## 3. Accessibility, documentation and frontend checks

- [x] 3.1 Verify keyboard error focus/association, live announcements, inert markup/formula-like source text, narrow layouts and reduced motion in component tests; update `project.md` journey/status and `docs/local-development.md` with the new entry, secondary manual path, confirmation boundary, stage commands and Issue 2 handoff. Transfers parent task 3.7.
- [x] 3.2 Run design commands 1–2 and record passing focused tests and frontend lint/typecheck/unit/build before integrated checks; investigate relevant failures without changing unrelated work. Transfers parent task 3.8.

## 4. Integrated acceptance and handoff

- [x] 4.1 Extend `backend/tests/browser/auth_server.py` and authenticated browser tests with deterministic preflight/storage/persistence handling; verify login → CSV/request → review → explicit confirmation → existing analysis controls, invalid CSV and ambiguous mappings on desktop/narrow keyboard paths with no initial AI/version/PDF submission. Transfers parent task 4.1.
- [x] 4.2 Run design commands 3–4 with isolated PostgreSQL configuration and deterministic providers; verify intake and existing editor/version-history/export regressions pass without live providers. Transfers parent task 4.2.
- [x] 4.3 Record evidence against all eight unchanged parent acceptance criteria, including prior PostgreSQL ownership/confirmation and new uncertain-retry checks; run design commands 5–7, list every check not run and update parent tasks/acceptance only from completed evidence. Do not synchronize/archive automatically. Transfers parent task 4.3.
