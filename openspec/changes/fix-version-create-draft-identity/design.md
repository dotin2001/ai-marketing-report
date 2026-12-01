## Context

See proposal.md and the GH-26 `prerequisite-evidence.md`/rollback-only reproduction. Runtime inspection confirms:

- `CreateVersionRequest` accepts only a revision. `VersionServices.create` resolves the active draft or a replay version's source draft before calling the builder.
- `save_current_report_version` already fingerprints an explicit internal draft ID/revision, locks the report and checks that draft is active. The public service currently chooses the ID too late to honor the caller's capture.
- `restore_version_to_draft` locks the same report and creates a new draft at revision 1. Equal revisions therefore do not identify the same draft.
- `create_report_version` validates snapshot identity/current bindings and reuses an existing same-report snapshot before numbering. `uq_report_versions_snapshot_identity` enforces this deduplication. Reused versions retain original `source_draft_id`/revision.
- `IdempotencyRecord` already has `result_snapshot: Text | None`. `finalize_idempotency` atomically sets it only on initial finalization and returns an already finalized record unchanged. Report creation already uses this field for replay data.
- Version create callers include API tests, version service tests and domain fixtures in source, report-management, storage and PDF tests. Existing list/detail/restore and PDF contracts do not need a new acknowledgement.

The relevant active #18 design expressly preserves same-snapshot deduplication. Removing it or rewriting immutable source provenance would conflict with that contract. This proposal instead makes accepted command identity independently observable. No main specs have been populated yet; the new capability is an explicit refinement of the active contract rather than a MODIFIED delta against a nonexistent main spec.

## Goals / Non-Goals

**Goals:** Bind new version intents to the exact requested active draft; retain deduplication; distinguish command acceptance from original version provenance; replay a durable original receipt without consulting today's active draft; unblock an unambiguous GH-26 frontend contract.

**Non-Goals:** Alter snapshot bytes/schema, version IDs/numbers, existing PDFs, restore semantics or authentication; add frontend controls; add a migration or generic receipt framework; backfill guessed identities into old keys. The user authorized preparation of a prerequisite proposal, not implementation.

## Decisions

### 1. Require both draft fields at the public trust boundary

The create request becomes:

```json
{"expected_draft_id": "<uuid>", "expected_draft_revision": 1}
```

Add the required UUID to the strict Pydantic model and pass it through thin routes to the domain service and existing builder. Remove active-draft discovery as a fallback for a new public create intent. Both tuple components enter the fingerprint. Existing lower-level consumers already passing a draft ID remain explicit; adapt their typed outcomes only where needed.

For a new command, resolve ownership first, resolve its scoped idempotency record, then check the supplied active owned draft tuple under the existing report lock before snapshot construction and any same-snapshot reuse. Retain current confirmation/metric/analysis/chart compatibility checks. Competing restore and draft-save paths must use that same transaction boundary; verify their lock order with independent sessions. If create serializes first, it saves the captured draft and a later restore can proceed; if restore/save serializes first, create rejects the stale tuple. A response check after commit is not a substitute for this transaction.

Alternative: another frontend GET, current-ID lookup, or timestamp check. All leave the same cross-request race. Optional IDs would preserve the unsafe path, so revision-only requests deliberately become 422 errors.

### 2. Add a create-only receipt alongside the existing resource

Add strict `VersionCreationAcknowledgement` and a separate `VersionCreateEnvelope`; retain `VersionEnvelope` for GET detail. Create returns HTTP 201 for both new and deduplicated outcomes:

```json
{
  "data": "<existing VersionDetail shape>",
  "creation": {
    "report_id": "<owned report uuid>",
    "draft_id": "<accepted requesting draft uuid>",
    "draft_revision": 1,
    "version_id": "<data.id>",
    "snapshot_identity": "<data.snapshot_identity>",
    "outcome": "created"
  }
}
```

`outcome` is `created` only if this command initially inserted the version, and `reused` if its accepted snapshot resolved to an existing version. Two distinct valid intents for equal content can receive different outcomes but the same version ID. Exact replay retains its original outcome, even though the version now already exists. `Idempotency-Replayed` remains a transport signal for identical key replay, not content reuse with a fresh key.

Never rewrite `data.source_draft_id`, `data.source_draft_revision`, snapshot identity/bytes or created time. A reused receipt can name requesting draft B while the immutable resource names original draft A. Version list/detail and PDF summaries keep their existing shapes; dynamic latest-export summary data is not frozen inside the command receipt.

Alternative: require resource provenance to equal requesting identity, or fabricate a new source tuple on a reused resource. The first makes legitimate deduplication unusable; the second corrupts provenance. Removing deduplication would change a database invariant unnecessarily.

### 3. Persist the outcome at the point reuse versus insertion is decided

Use the existing nullable idempotency `result_snapshot` field to store a bounded versioned JSON payload, for example `{schema_version: 1, kind: "version_creation", creation: ...}`. Public receipt fields are UUIDs, positive revision, SHA-256 identity and an enum only. Do not persist complete mutable resource views, source contents, prompts, provider diagnostics or storage references in this receipt.

Determine `created`/`reused` in the repository's insertion/deduplication branch, and supply the complete serialized receipt on that branch's first `finalize_idempotency` call. Keep snapshot row, result identity, success status and receipt in one transaction. Do not attempt a second finalization to append the receipt: the current helper intentionally does nothing to an already finalized result. Carry the typed outcome to the public service without a process-local cache. Internal consumers without a public creation record do not need invented receipts or a new global abstraction.

On replay, validate the stored receipt's format, owner/report scope, command draft tuple, record result ID and immutable version/snapshot identity before returning it. Resolve the version through owner-authorized predicates. A replay does not require the captured draft to remain active and does not recompute outcome from current rows. Missing/corrupt new-format receipt data yields sanitized 500 `internal_error`, with no fallback mutation. This design needs no schema change or migration because the column and transactional finalizer already exist.

Alternative: infer `created` from current resource provenance or latest history. Neither distinguishes first insertion from later same-content intents reliably, and neither preserves the original command result after reload.

### 4. Introduce a guarded idempotency namespace cutover

Use an explicit new version-create operation namespace (`create-version-v3`) for the new fingerprint/receipt format. Keep original `create-version-v2` records and all immutable resources unchanged. After ownership resolution and before accepting a new-format intent, check whether the same owner/report/key digest exists in the old namespace. Reject any such collision as safe 409 `idempotency_conflict`; do not guess the requesting draft from a deduplicated old version, migrate the old record, or accept the key as new. Key scopes for other operations remain independent.

Exact new-format replay validates the explicit request fingerprint before returning the stored receipt; a changed ID at revision 1 is still a conflict. New keys can safely reuse legacy saved versions through content deduplication and receive fresh `reused` receipts. Pre-upgrade revision-only requests fail strict validation; there is no unsafe backwards-compatible fallback. A legacy key conflict should guide the client to inspect history before choosing an explicit new intent, not encourage automatic key rotation.

Alternative: treat every old key as a new key in a new namespace, or backfill from historical source provenance. Both can silently reinterpret a command whose original requesting identity is unrecoverable. Keeping the old operation name while changing fingerprints would make compatibility ambiguous.

### 5. Reconcile the GH-26 integration contract through planning artifacts

This prerequisite's implementation updates the public contract documentation and a backend handoff. Before GH-26 apply resumes, revise its proposal/spec/design/tasks using the update-change workflow: send both expected fields; validate `creation` against the frozen command and `data` against receipt version/snapshot identity; show existing-version reuse and original provenance honestly; retain the receipt on identical replay. Replace the old requirement that resource source provenance must always equal the requesting draft. Save version still requires a clean acknowledged draft and never saves or versions later local edits automatically.

Do not implement GH-26 frontend routes or controls in this backend change, mark its frontend tasks complete, copy its GitHub traceability marker, or run its Project synchronization. The separate prerequisite has no assigned GitHub issue.

## Risks / Trade-offs

- [Required ID breaks old clients] → Explicit coordinated API/client cutover; document 422 behavior and update backend callers/tests. There is no implemented frontend version-create client yet.
- [Mixed old/new servers can write incompatible key formats] → Drain/disable old version-create writers before enabling new ones; do not claim mixed-writer compatibility. A check for legacy keys is not a rolling-deployment synchronization mechanism.
- [Receipt saved after result finalization could be absent] → Create it at the existing insert/reuse finalization point and rollback the entire transaction on failure; fault-injection tests cover this.
- [A reused version looks like the requesting draft's original provenance] → Separate receipt and immutable source tuple; require tests where IDs and revisions differ.
- [Lock-order or idempotency changes cause deadlocks/duplicates] → Preserve existing database uniqueness and lock order; exercise independent sessions and deterministic barriers rather than sleeps.
- [Corrupt/legacy receipt handling could leak data or create work] → Distinguish safe legacy conflict from new-format internal failure; no inference, raw JSON echo or fallback create.

## Migration Plan

1. After separate apply authorization, implement the request/receipt transaction and tests with no migration. Verify schema metadata/migration head remains unchanged and no runtime variable is introduced.
2. Run focused contract/schema/PostgreSQL tests, then backend stage checks. Demonstrate the retained GH-26 failure cases as passing regressions with wrong-draft rejection and explicit reuse acknowledgement. Preserve legacy schema 1/2 and PDF tests.
3. Update `project.md` API request, envelope, concurrency and replay documentation, plus the prerequisite handoff. Revise GH-26 planning artifacts before resuming its apply; do not deploy as part of either planning workflow.
4. Any future rollout must stop/drain old version-create traffic, release the identity-aware endpoint, and enable only clients sending both fields and checking receipts. Version reads, restore and PDF operations retain their contracts.
5. For rollback, preserve versions and idempotency records; never downgrade data or rewrite provenance. Disable version-create writes rather than silently re-enable the old unsafe contract for new clients. Historical reads/PDFs remain available. Reintroducing legacy write compatibility requires separate review.
