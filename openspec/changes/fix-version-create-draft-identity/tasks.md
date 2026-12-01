## 1. Confirm the prerequisite contract

- [x] 1.1 Review proposal, design and spec against current routes, repository locking, idempotency finalization and GH-26 reproduction; validate this change with `openspec validate fix-version-create-draft-identity --strict --json` before implementation.

## 2. Implement captured identity and durable acknowledgement

- [x] 2.1 Require `expected_draft_id` and revision, add strict creation acknowledgement/envelope, and pass the captured identity through the public service. Verify schema and route tests reject revision-only, invalid and unknown fields and generated OpenAPI declares the new contract.
- [x] 2.2 Check the captured owned active draft tuple under the report lock before snapshot construction/reuse; persist created/reused acknowledgement atomically at repository finalization in namespace `create-version-v3`. Verify PostgreSQL wrong-draft/same-revision, stale revision, foreign draft, reuse and rollback regressions with unchanged version counts/provenance.
- [x] 2.3 Bind exact replay to the explicit tuple and validate the durable receipt against command/result/snapshot; reject legacy namespace key collisions and sanitize corrupt/missing receipts. Verify replay after save/restore, changed-ID/key conflicts, legacy keys, malformed receipts and owner-safe errors without new work.
- [x] 2.4 Adapt existing typed callers and test fixtures; verify independent-session concurrent identical intents, save/create and restore/create ordering with deterministic barriers and no duplicate versions, sequence gaps or changed historical PDFs.

## 3. Verify and document the backend handoff

- [x] 3.1 Run focused schema/API and PostgreSQL version suites, existing PDF/legacy schema suites, then `npm run backend:check`; record exact commands, outcomes and any unavailable gates without exposing environment values.
- [x] 3.2 Document the required request, creation envelope, replay/cutover behavior and existing test commands in project documentation; deliver a prerequisite verification record including both GH-26 regressions, no migration/configuration change and immutable history/PDF evidence.
- [x] 3.3 Revalidate the completed change and inspect the scoped diff. Verify all tasks and evidence before resuming GH-26; leave synchronization, archive, commit, push and deployment to separate instructions.
