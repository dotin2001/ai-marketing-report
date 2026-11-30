## Context

See proposal.md and frontend #23 design decision 1. `source_schemas.py` has non-null configuration envelopes, no current confirmation field and an unpopulated optional validation `preview_identity`. `sources.py` exposes configuration PUT and validation/confirmation POST, but no configuration GET. `ImportReviewServices.validate` captures source/configuration/period, processes outside the transaction, rechecks current input under lock, and reuses persisted validation issues. It currently calls `validate_csv`; confirmation already uses `process_csv` and `canonical_data_identity`. Existing confirmation detail and dataset freshness logic provide relevant provenance checks. No backend prerequisite change currently exists.

## Goals / Non-Goals

**Goals:** Supply exactly #23's required read and normalized evidence contracts using existing authoritative processing, ownership and freshness boundaries.

**Non-Goals:** Frontend implementation, changing mutation requests, text confirmation, authentication integration, new storage policy, schema changes, analysis or version/PDF work. Do not copy the frontend issue's traceability marker.

## Decisions

1. Add a distinct nullable GET envelope and retain the existing non-null PUT envelope. Reuse `ImportConfigurationDetail`, adding optional `confirmed_import: ConfirmedImportDetail`. GET checks owner/report/current CSV before returning null. Read current revision and ordered ordinal mappings in one consistent database boundary. Include confirmation only after checking source/checksum, configuration revision, policy and period against current report/dataset state. Never expose a historical confirmation merely because a pointer exists. A GET avoids fake revision-zero recovery and has no storage or processing side effects.

2. Use `process_csv` for validation so the existing processing layer supplies both issues and canonical rows. Derive full-input identity through the same `canonical_data_identity` and provenance construction used by confirmation. Reuse capture/process/recheck; attach preview only after the captured source/configuration/period is proven current and persisted validation has zero errors. Avoid a second normalization implementation or floating-point conversion. Preserve stored validation and warning UUID reuse, strict request shapes, warning acknowledgement and confirmation replay behavior.

3. Add typed normalized sample row/container Pydantic models. Sample shape is `{ rows, total_records, returned_records, truncated }`; row shape is `{ source_record_index, values, truncated_fields }`. Values are mapped-field display strings with exact count/decimal formatting, ISO dates, trimmed labels and uppercase currency. Keep canonical data identity over all rows before sampling or shortening. Use the existing source preview row/cell/response-byte settings. Bound the serialized nested sample including metadata; trim fields explicitly and omit whole rows as needed. Keep totals meaningful when no rows fit. Do not truncate issues to fit samples; preserve existing safe oversized-validation rejection and never emit stale preview evidence.

4. Keep route handlers thin. Extend existing domain read/projection logic as narrowly as practical; share confirmation projection/freshness code only where these two actual consumers justify it. No ORM hooks or manual schema changes. Existing source/configuration/canonical rows can reproduce the sample, so no migration is expected. Verify schema assumptions before implementation and surface any need for persistence changes.

5. Preserve canonical mutation contracts: PUT uses `expected_revision`, `normalization_policy_version`, `date_format`, ordinal `mappings`; validate uses `expected_revision`; confirm uses `validation_id`, `expected_revision`, `acknowledged_warning_ids` and required `Idempotency-Key`. Do not introduce older prose aliases or client-supplied preview digests. OpenAPI and runtime fixtures are the delivery evidence for frontend #23 task 1.1.

## Risks / Trade-offs

- [Stale confirmation pointers or concurrent processing] → Check full current provenance and retain the locked recheck boundary; test source, revision and period invalidation.
- [Numeric precision lost in JSON/display] → Serialize canonical numbers directly to strings and test large counts/exact decimals.
- [Display bounds hide blocking input] → Validate all rows first; preserve complete issues and 413 behavior independently of sample size.
- [Shared confirmation projection accidentally mutates data] → Keep it read-only and assert table/pointer counts before and after reads/validation.
- [Local runtime needs authentication and storage] → Use existing isolated authenticated-principal overrides and deterministic fake storage, never production keys or unguarded databases.

## Migration Plan

After separate review/approval, implement and run focused contracts and isolated PostgreSQL verification, then `npm run backend:check`. Document exact response shapes, fixture evidence and any unrun checks in this change's handoff. Record this backend change identity in #23 only after verification; frontend work remains gated until then. Deploy the additive backend contracts before the frontend. Rollback removes additive read/response behavior without rewriting source, configuration, validation or confirmed data; existing mutation clients remain compatible.

## Approved verification repair

On 2026-11-30 the user approved fixing the pre-existing backend typing errors needed to pass task 3.3 before resuming #23. Scope includes precise existing test annotations, narrowing nullable values, importing monkeypatch targets from their defining modules, and declaring read-only protocol attributes for frozen canonical rows and covariant response-client implementations. Runtime processing, AI, job and PDF behavior remains unchanged. No type-check suppression or weakened checker configuration is authorized.

Browser verification found that the existing confirmation path depended on implicit autoflush between dataset pointer assignment and SQL-based metric authorization. Preserve the specified atomic confirmation behavior by explicitly flushing the pointer in the same transaction, and run confirmation fixtures with the production `autoflush=False` configuration. No new transaction, persistence policy or API behavior is introduced.
