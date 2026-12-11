# Analysis intake preflight

`POST /api/v1/analysis-intake/preview` is an authenticated, stateless CSV/request
preflight. It uses the existing session cookie, exact allowed `Origin`, and
session-bound `X-CSRF-Token`. It needs no `Idempotency-Key` because it creates no
report, source, saved validation, dataset, metric, job, version or stored file.
Temporary uploads close on success and failure. Successful responses use
`Cache-Control: no-store`.

## Request

Send multipart fields exactly once: `file` (one nonempty CSV), `request` (nonblank,
1–2,000 Unicode characters, checked before trimming), and optional `options` (JSON
text). Duplicate/unknown fields and duplicate JSON keys are rejected. Only outer
request whitespace is trimmed; internal whitespace remains intact. The whole
accepted request is returned as `data.request` for the later report objective.

`options` accepts only:

| Field | Values |
| --- | --- |
| `mappings` | Up to seven `{source_column_ordinal, canonical_field}` objects; integer ordinals >= 0, unique ordinals and canonical fields. Absent means suggest mappings; `[]` means map nothing. |
| `date_format` | `null`, `%Y-%m-%d`, `%m/%d/%Y`, `%d/%m/%Y`. Slash dates require explicit choice. |
| `period` | Optional `{start_date, end_date}` with inclusive ISO dates and end >= start. Invalid or out-of-period source dates remain errors. |

Canonical fields are `date`, `campaign_name`, `currency`, `impressions`, `clicks`,
`spend`, `leads`. The first three dimensions and at least one measure are required.
Automatic suggestions recognize only unique canonical headers after trimming and
case folding. Unknown aliases and duplicated headers require explicit choices.

The endpoint reuses configured CSV byte/record limits and UTF-8/BOM, comma-delimited
CSV checks. Supported media types are `text/csv` and `application/csv`. Multipart
transport is bounded to the configured CSV byte ceiling plus 32,768 bytes;
individual text parts are bounded to 16,384 bytes. No new environment settings or
secrets are required. See [Local development](local-development.md) for existing
source limits and authentication setup.

Example using credentials already held in the caller's local cookie jar and CSRF
variable (never put their values in shared logs):

```sh
curl --cookie "$INTAKE_COOKIE_JAR" \
  -H "Origin: $INTAKE_ORIGIN" \
  -H "X-CSRF-Token: $INTAKE_CSRF" \
  -F 'file=@campaigns.csv;type=text/csv' \
  -F 'request=Explain acquisition performance' \
  -F 'options={"date_format":"%Y-%m-%d"}' \
  http://127.0.0.1:8000/api/v1/analysis-intake/preview
```

These shell variable names are example client inputs, not application environment
configuration. Runtime `/openapi.json` describes the multipart fields and strict
successful response models.

## Response and clarification

HTTP 200 is `{data: IntakePreview}` for parseable data, including blocked data:

| Field | Meaning |
| --- | --- |
| `status`, `confirmed` | `ready_for_review` or `needs_clarification`; `confirmed` is always false. |
| `request` | Complete accepted objective text, never the shortened display name. |
| `file_checksum_sha256`, `display_filename` | SHA-256 of exact original bytes; safely normalized filename. |
| `total_records`, `raw_preview` | Full count, original headers with zero-based ordinals and bounded rows with one-based record indexes; truncation is explicit. |
| `mappings`, `date_format`, `normalization_policy_version` | Editable, unconfirmed choices and existing `normalize-v1` policy. |
| `metadata` | Bounded request-prefix `name`, nullable `period`, `name_provenance: request_prefix`, and nullable `period_provenance: csv_date_extent` or `owner_period`. |
| `questions` | Stable `code`, safe `message`, error/warning `severity`, nullable field/ordinal/record/related-record, correction `action`, candidate ordinals and supported date formats. |
| `validation` | Null when prerequisites block full processing; otherwise full counts/issues, whole-revision explanation, blocking status and nullable normalized sample. It has no persisted validation UUID. |

Questions use `choose_mapping`, `choose_date_format`, `enter_period` or `replace_csv`.
Dates derive from all records only when every mapped date is valid. No filename,
locale, current-date or natural-language date inference is performed. A header-only
file returns `empty_dataset` clarification. Errors outside preview samples still
block review-ready status. No row is silently dropped or filled with zero. Unknown
columns, duplicates and mixed currencies retain existing warning semantics;
monetary currencies are never combined. Optional unmapped measures remain absent.

Validation `accepted_row_count` is zero: nothing is committed. Any blocking errors
reject the whole revision; otherwise all rows await explicit confirmation. Exact
decimal text, real zero and absent measures remain distinguishable in the bounded
normalized sample. No KPI is calculated during preflight.

The complete JSON envelope, including metadata, questions, issues and both samples,
must fit `SOURCE_PREVIEW_MAX_RESPONSE_BYTES`. Overflow returns an explicit error;
blocking issues are never silently omitted to fit.

## Errors

All errors use the existing `{error: {code, message, request_id, retryable,
details, context}}` envelope. Values from cells or submitted options are not echoed
in errors. Authentication dependency outages retain existing retry headers.

| HTTP | Meaning |
| --- | --- |
| 401 / 403 | Authentication required / Origin or CSRF rejected. |
| 413 | `payload_too_large` for input bounds; `validation_response_too_large` for complete review overflow. |
| 415 | `unsupported_media_type` or `unsupported_encoding`. |
| 422 | `validation_failed` for malformed CSV/envelope/options and field validation. |
| 503 | Existing retryable authentication/dependency failure; follow `Retry-After`. |
| 500 | Sanitized `internal_error`; no provider, storage or source internals. |

## Persisted handoff

The dependent frontend must explicitly create one report with derived metadata and
`objectives: [data.request]`, attach the same original CSV through existing source
upload, compare its checksum, save the selected mapping with expected revision 0,
then request persisted validation. Preflight evidence cannot authorize confirmation.
The owner must inspect that saved evidence and explicitly confirm the current
validation/revision with every warning UUID acknowledged. Only this existing
confirmation commits the dataset and deterministic metrics. Opening existing
analysis controls after confirmation still requires an explicit Analyze action.

For Issue 2, `session_id` is the report UUID, and the request is its initial draft
objective. Consumers must reread authorized report/source/dataset/job state for
source/checksum, dataset/canonical identity, metric set, objectives revision and
active draft ID/revision. No browser token or preflight status grants access. The
same owner, removed-resource, freshness and idempotency rules apply to each durable
step. No conversational or session-history API is introduced.
