# Local development

This guide runs the local application: PostgreSQL, Redis, SeaweedFS, FastAPI, the Next.js frontend, and the Celery worker. Apply Alembic migrations for product tables and configure local password sign-in before using reports. Live AI analysis also requires an accessible OpenAI API model and available API credits.

## Supported toolchain

- Node.js 22.23.2 and npm 10.9.8 (`.nvmrc` and both npm manifests)
- Python 3.12.2 (`.python-version`)
- uv 0.13.7 (`backend/pyproject.toml`)
- Docker Engine 20.10.8 or newer and Docker Compose v2.0.0-rc.1 or newer

Application dependencies are locked in `frontend/package-lock.json` and `backend/uv.lock`. Container images are pinned in `infra/compose.yaml`: PostgreSQL 17.6 Alpine 3.22, Redis 8.2.1 Alpine 3.22, and SeaweedFS 4.53 by manifest digest. Do not substitute floating `latest` tags.

The frontend and backend run on the host. Docker runs only PostgreSQL, Redis, SeaweedFS, and the one-shot bucket initializer.

## First-time setup

From the repository root, create the ignored local environment files:

```sh
cp infra/.env.example infra/.env
cp backend/.env.example backend/.env
cp frontend/.env.local.example frontend/.env.local
```

Replace every `CHANGE_ME` value in `infra/.env` and `backend/.env`. Use local-only credentials, and use the same database, Redis, and S3 values in both files. The local URLs in `backend/.env` must embed the selected passwords where applicable.

The infrastructure process consumes `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_PORT`, `REDIS_PASSWORD`, `REDIS_PORT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `S3_REGION`, `S3_API_PORT`, and `S3_CONSOLE_PORT`.

The backend consumes `APP_ENV`, `APP_HOST`, `APP_PORT`, `HEALTH_CHECK_TIMEOUT_SECONDS`, `LOG_LEVEL`, `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `DATABASE_URL`, `REDIS_PASSWORD`, `REDIS_URL`, `S3_ENDPOINT_URL`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `S3_USE_SSL`, `SOURCE_CSV_MAX_BYTES`, `SOURCE_TEXT_MAX_BYTES`, `GENERATED_PDF_MAX_BYTES`, and `OBJECT_STORAGE_TIMEOUT_SECONDS`. For local development, `DATABASE_URL` uses `postgresql+psycopg://`, `REDIS_URL` uses `redis://`, `S3_ENDPOINT_URL` is the loopback SeaweedFS S3 URL, and `S3_USE_SSL=false`. The byte settings are strict positive ceilings for accepted sources and generated PDF content; the timeout is a positive, at-most-60-second bound applied to object-storage connect and read operations.

Configure backend-only `OPENAI_API_KEY`, `OPENAI_MODEL`, and `OPENAI_TIMEOUT_SECONDS` for live analysis. `ANALYSIS_PUBLISH_TIMEOUT_SECONDS` bounds queue publication; `ANALYSIS_TASK_TIME_LIMIT_SECONDS` bounds a worker task; and `ANALYSIS_STALE_RUNNING_SECONDS` controls stale-run detection. The stale threshold must exceed the task limit, and the OpenAI timeout must be more than five seconds below that limit. PDF tasks use `PDF_TASK_TIME_LIMIT_SECONDS` and `PDF_STALE_RUNNING_SECONDS`; their stale threshold must also exceed their task limit. Keep the defaults in `backend/.env.example` unless your runtime needs different bounds.

`SOURCE_CSV_MAX_RECORDS` limits parsed records. `SOURCE_PREVIEW_MAX_ROWS`, `SOURCE_PREVIEW_MAX_TEXT_CHARS`, `SOURCE_PREVIEW_MAX_CELL_CHARS`, and `SOURCE_PREVIEW_MAX_RESPONSE_BYTES` bound untrusted previews. Set `REPORT_CURSOR_SIGNING_KEY` to a local random secret of at least 32 bytes for signed report-list cursors. Keep these server settings out of frontend configuration.

Migration commands read the server-only `MIGRATION_DATABASE_URL`. PostgreSQL integration tests read the server-only `TEST_DATABASE_URL`; it must name a separate database ending in `_test`, use an approved local or CI host, differ from `DATABASE_URL`, and be used only with `APP_ENV=test`. Neither variable is loaded by the web-process `Settings` model or exposed to the frontend.

Both tool-only URLs may remain in `backend/.env`: web and worker settings exclude
exactly these two dotenv keys while continuing to reject unknown settings. Alembic
needs its URL exported or loaded explicitly, for example
`uv --directory backend run --env-file .env alembic upgrade head` from the repository root.

The frontend consumes `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_SOURCE_CSV_MAX_BYTES`, and `NEXT_PUBLIC_SOURCE_TEXT_MAX_BYTES`. Set the API base to the backend origin (for example, `http://127.0.0.1:8000`), without `/api/v1`. Next.js forwards browser requests under its same-origin `/api/v1/*` path to that origin. Set the public CSV and text byte limits to the backend's effective `SOURCE_CSV_MAX_BYTES` and `SOURCE_TEXT_MAX_BYTES`. Both sides default to 10,485,760 bytes (10 MiB) and 1,048,576 bytes (1 MiB), respectively. The backend remains authoritative if settings drift. Never put a password, access key, database URL, Redis URL, or provider key in a `NEXT_PUBLIC_` variable.

The report listing at `/`, creation page at `/reports/new`, and report import page at `/reports/{report_id}/import` require an authenticated backend session. Enable the local password account as described in the Local password sign-in section, then open `/login`. With authentication disabled or no valid session, the backend returns `401`; the frontend offers Sign in and never creates an anonymous principal. The list, creation, and source requests use browser credentials on the same-origin API path. The import page accepts one CSV file or exact pasted Unicode content, then shows an unvalidated bounded preview; attaching a source does not confirm mapping or start analysis.

Stored source CSVs and generated PDFs are private objects. Their environment-scoped bucket/key identities remain backend-only and PostgreSQL records the owner, report, purpose, byte size, content type, and SHA-256 binding. A completed PDF is downloaded only through the authenticated `/api/v1/reports/{report_id}/versions/{version_id}/pdf-exports/{export_id}/download` boundary, which verifies the complete object before streaming it with private, no-store response headers. There is no public source-file download or object-list endpoint.

Install locked dependencies:

```sh
npm run frontend:install
uv --directory backend sync --locked --all-groups
```

Conversational processing uses pinned `pandas==3.1.2` with object-typed selection
and grouping; exact integer/Decimal totals and the existing `kpi-v1` formulas
remain the numerical source. Development typing uses pinned
`pandas-stubs==3.1.2.261202`. These were added with
`uv --cache-dir backend/.uv-cache --directory backend add --bounds exact pandas`
and the same command with `--dev --bounds exact pandas-stubs`; routine setup
continues to use the locked sync command above. No new environment variables are
needed. Focused processing verification:

```sh
uv --cache-dir backend/.uv-cache --directory backend run pytest tests/unit/processing/test_conversation_analysis.py tests/unit/processing/test_kpi_calculation.py
```

PDF rendering uses the pinned Playwright Python package and a locally bundled Noto Sans
font. Install Playwright's matching Chromium binary on each local or worker runtime:

```sh
uv --directory backend run playwright install chromium
```

Set `PDF_RENDER_TIMEOUT_SECONDS` (default `30`, allowed `0 < value <= 120`) and
`GENERATED_PDF_MAX_BYTES` (default `26214400`) in `backend/.env` to bound rendering.
`PDF_BROWSER_EXECUTABLE_PATH` may name an absolute Chromium or Chrome binary when
the Playwright-managed browser is not used. The renderer loads only its packaged
font and static template; it does not request remote assets or read live report data.

## Start the local application

Start in this order from separate terminals where indicated:

1. Validate and start local dependencies.

   ```sh
   npm run infra:validate
   npm run infra:up
   ```

2. Start FastAPI on the host.

   ```sh
   uv --directory backend run uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8000
   ```

3. Start Next.js on the host in another terminal.

   ```sh
   npm --prefix frontend run dev
   ```

4. Start the Celery worker in another terminal for analysis and PDF jobs.

   ```sh
   uv --directory backend run celery -A app.jobs.worker_entry:celery_app worker --loglevel=info
   ```

   For a single-process local worker (the mode verified on macOS), append `--pool=solo`.

Apply product migrations before signing in or creating reports:

```sh
uv --directory backend run --env-file .env alembic upgrade head
```

Next.js explicitly allows development resources from `127.0.0.1` through `allowedDevOrigins` in `frontend/next.config.ts`. This lets hot reload use the same browser hostname required by the default local authentication origin.

Default local endpoints are:

- Frontend report listing: <http://127.0.0.1:3000/>
- Frontend report creation: <http://127.0.0.1:3000/reports/new>
- Frontend report import: `http://127.0.0.1:3000/reports/{report_id}/import`
- Backend liveness: <http://127.0.0.1:8000/health/live>
- Backend readiness: <http://127.0.0.1:8000/health/ready>
- PostgreSQL: `127.0.0.1:5432`
- Redis: `127.0.0.1:6379`
- SeaweedFS S3 API: `http://127.0.0.1:9000`
- SeaweedFS master UI: <http://127.0.0.1:9001>

Changing a host-port value in `infra/.env` also requires updating the matching backend URL or manual browser URL. A healthy liveness response is `{"status":"ok"}`. Healthy readiness returns `status: "ready"` with `postgresql`, `redis`, and `object_storage` marked ready.

## Database migrations and isolated tests

Alembic is the only product-schema writer. Application startup never calls `create_all`, runs a migration, or changes schema state. Do not manually create, alter, or drop product tables in a shared development, CI, staging, or production database. Review schema changes through a new Alembic revision and verify them against an isolated database.

Set `MIGRATION_DATABASE_URL` to the database being migrated. For ordinary local development it may identify the same local database as `DATABASE_URL`; use a separate migration-role credential where one is configured. These commands do not print the URL:

```sh
uv --directory backend run alembic upgrade head
uv --directory backend run alembic current
uv --directory backend run alembic upgrade head --sql
```

The last command emits offline SQL for review and does not open a database connection. The initial revision's `downgrade base` is intentionally guarded and succeeds only when every reporting product table is empty:

```sh
uv --directory backend run alembic downgrade base
```

If any reporting row exists, the downgrade aborts transactionally and leaves both schema and data at the current revision. Never bypass that guard. Once data exists, rollback requires a separately reviewed forward migration.

PostgreSQL integration tests require a disposable database named with the `_test` suffix. Create it once using your local PostgreSQL administration workflow, grant the test role full control of that database only, then set:

```sh
export APP_ENV=test
export TEST_DATABASE_URL='postgresql+psycopg://TEST_ROLE:TEST_PASSWORD@127.0.0.1:5432/marketing_reports_test'
export MIGRATION_DATABASE_URL="$TEST_DATABASE_URL"
```

`TEST_DATABASE_URL` must differ from `DATABASE_URL`. The test guard also rejects a non-test environment, a database without the `_test` suffix, and an unapproved remote host before any destructive migration or cleanup runs. Keep real values in ignored local environment files or the CI secret store; never commit or paste them into logs.

From a clean checkout, after locked dependency installation and `npm run infra:up`, initialize the disposable schema and run the database checks:

```sh
uv --directory backend run alembic upgrade head
npm run database:test:unit
npm run database:test:integration
npm run database:migrations:verify
npm run database:check
```

The database integration suites require PostgreSQL only. They do not contact Redis, object storage, OpenAI, or a PDF renderer.

## Verification

The backend's stateless CSV/request preflight is documented in
[Analysis intake preflight](analysis-intake-api.md). It adds
`POST /api/v1/analysis-intake/preview`, accepts one CSV and a nonblank request of at
most 2,000 Unicode characters, and creates no durable input or background work.
Existing source limits, session authentication and Origin/CSRF checks apply;
there is no migration, new secret or new environment variable. Persisted data
review and explicit confirmation remain required before metrics/analysis.

The authenticated home now leads with one CSV and an analysis request. Analyze
performs only preflight; inspect the derived report metadata and questions, then
explicitly Continue to data review. The existing persisted review controls require
exact-revision confirmation and every warning acknowledgement. Continue to analysis
then opens the existing controls; a second explicit Analyze starts AI work. Existing
reports and `/reports/new` remain available as secondary/manual paths. Pasted text
on the manual path remains unvalidated claims, not a confirmed CSV dataset.

After durable intake starts, inputs lock to the captured File/request/settings.
Retry prepared intake keeps completed steps and each unchanged command/key. After
an uncertain mapping save it reads current saved state before another write. A
conflict requires opening the existing report or explicitly starting a new intake;
partial reports are retained. For expired authentication, sign in in another tab,
Check session, then explicitly retry. No write occurs automatically on sign-in,
render, polling or reload. A reload loses in-memory File/key state: reopen the
partial report's import path rather than expecting automatic resumption.

Issue 2 handoff uses the report UUID as session ID and the complete accepted request
as initial objective. Source/checksum, dataset/canonical identity, metrics,
objectives revision, active draft ID/revision and job state come from current
owner-authorized reads. Full cross-reload/session recovery remains Issue 3.

Run its focused processing/API suite before stage verification:

```sh
uv --cache-dir backend/.uv-cache --directory backend run pytest tests/unit/processing/test_analysis_intake.py tests/contract/api/test_analysis_intake_routes.py tests/unit/processing/test_csv_import.py tests/unit/processing/test_normalization.py tests/unit/processing/test_kpi_calculation.py
```

With the isolated PostgreSQL configuration above, also run:

```sh
uv --cache-dir backend/.uv-cache --directory backend run pytest -m postgres tests/integration/db/test_analysis_intake_flow.py tests/integration/db/test_import_review_service.py tests/integration/processing/test_confirmed_import.py
npm run backend:check
```

For the entry UI, run focused checks before the complete frontend stage:

```sh
npm --prefix frontend test -- tests/analysis-intake.test.tsx tests/analysis-intake-api.test.ts tests/import-review.test.tsx tests/report-analysis.test.tsx
npm run frontend:check
```

With the isolated PostgreSQL configuration and migrations above, run both browser
suites. They use deterministic storage/AI adapters; no live provider is needed:

```sh
npm --prefix frontend run test:browser -- --config playwright.auth.config.ts
npm --prefix frontend run test:browser
```

Frontend, environment-contract, and repository workflow checks do not need external accounts:

```sh
npm test
npm run check
npm run environment:test
npm run environment:check
npm run infra:validate
npm run frontend:check
```

`npm run backend:check` runs formatting, linting, type checks, configuration tests, and all tests not marked `postgres`. It needs no PostgreSQL, Redis, object-storage, OpenAI, or PDF service. Run `npm run database:check` separately with the approved isolated PostgreSQL test configuration above.

Focused storage checks are available independently:

```sh
npm run backend:test:storage
npm run database:test:storage
```

The first command is deterministic and uses an in-memory fake plus a mocked boto3 client. The second requires only the guarded `_test` PostgreSQL configuration described above; it does not contact S3.

The live SeaweedFS compatibility suite is deliberately opt-in. Select a visibly test-scoped bucket (its name must contain `test`), use test-only credentials, and export `APP_ENV=test`, `RUN_STORAGE_LIVE=1`, `S3_ENDPOINT_URL`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `DATABASE_URL`, `TEST_DATABASE_URL`, and `MIGRATION_DATABASE_URL`. The database variables must satisfy the isolated `_test` rules above. The command starts the declared local stack with its normal configured bucket before running the suite against the separate test bucket:

```sh
npm run storage:test:live
```

The suite uses UUID identities below `v1/test/`, records the exact objects it creates, and deletes only an exact metadata match for those keys. When the named test bucket is absent, the fixture creates it and deletes that bucket only after all exact-key cleanup succeeds; a pre-existing bucket is never deleted. It never lists objects for cleanup, empties a bucket, or deletes an unresolved prefix. The suite also proves PostgreSQL metadata persistence, anonymous direct GET/list denial, owner-safe denial, and an authorized byte-exact PDF stream. Do not point it at a shared or production bucket.

The stack check starts and stops the fixed `mkt-rp-assistant` Compose project, verifies the private bucket and persistence over two start cycles, and preserves named volumes:

```sh
npm run foundation:stack
```

The full live check starts the same dependency stack and backend, verifies healthy endpoints, stops each dependency in turn to test safe readiness failure and recovery, and performs ordinary shutdown:

```sh
npm run foundation:live
```

Both live checks require `infra/.env` and use only local credentials and services. The full verifier derives an isolated backend configuration in memory from that file; ordinary host startup still uses `backend/.env`.

## Ordinary shutdown

Stop the frontend, backend, and worker with `Ctrl-C`, then stop containers without removing data:

```sh
npm run infra:down
```

The next `npm run infra:up` reuses the project-scoped volumes.

## Troubleshooting

- A setting-specific startup error means a required key is missing, malformed, or still contains `CHANGE_ME`. Compare the local file with its committed example; do not paste secret values into issue reports.
- A port allocation error means another local process owns the selected loopback port. Change the relevant host port in `infra/.env` and its corresponding backend URL.
- If Docker uses a non-default context, select it before running npm commands, for example `docker context use desktop-linux`, or prefix the command with `DOCKER_CONTEXT=desktop-linux`.
- Restart FastAPI after changing the local username or password hash; settings are loaded at startup. Sign in with the original password used to generate the hash, not the hash itself.
- If live AI analysis fails while dependencies are healthy, verify that `OPENAI_MODEL` is an API model accessible to the configured key and that its API account has available credits. A ChatGPT model label may not be a valid API model identifier. Local login and PDF rendering do not validate OpenAI credits. Keep provider response details and API credentials out of issue reports.
- If readiness names `postgresql`, `redis`, or `object_storage` as unavailable, inspect only that service with `docker compose -p mkt-rp-assistant --env-file infra/.env -f infra/compose.yaml ps` and `docker compose -p mkt-rp-assistant --env-file infra/.env -f infra/compose.yaml logs SERVICE_NAME`. Logs may contain local operational data; do not publish them without review.
- A storage timeout, integrity failure, or live-test error should be reported with only its stable category and correlation ID. Never paste credentials, signed requests, bucket names, internal keys, provider response bodies, original filenames, or customer bytes into logs or issue reports.
- `infra:down` on early Compose v2 releases may require exporting the infra settings into the command environment. The automated live verifiers handle this compatibility case without printing values.

## Updating dependencies

Update one workspace or image deliberately, review release notes, regenerate only its lockfile, and rerun its scoped checks plus `npm run foundation:check`. Keep direct dependency versions and images explicit. For SeaweedFS, update both service image references to the same reviewed tag and multi-architecture manifest digest, then rerun both live checks.

## Destructive local reset

**Data loss:** the command below deletes all local PostgreSQL, Redis, and SeaweedFS data for this project. It removes only the `mkt-rp-assistant` containers and network plus these named volumes:

- `mkt-rp-assistant-postgres-data`
- `mkt-rp-assistant-redis-data`
- `mkt-rp-assistant-object-storage-data`

After confirming that those are the intended resources, run this explicit command from the repository root:

```sh
docker compose -p mkt-rp-assistant --env-file infra/.env -f infra/compose.yaml down --volumes --remove-orphans
```

This reset does not remove source files, host dependency caches, unrelated Docker resources, or any cloud data.

## Report editor, version history and PDF browser verification (GH-25/GH-26)

The editor at `/reports/{reportId}/edit` reads computed KPIs and attached AI output,
then explicitly saves narrative, limitations, claims and chart declarations to the
mutable draft. Save does not create a version or export. Original source data,
computed metric values and AI reference output remain read-only. AI content enters
an editable draft only through **Use in draft**.

Editor-owned exits ask whether to stay or discard when edits or a save outcome are
unresolved. A `beforeunload` handler is attached only while needed. Browser back,
close, forced reload, crashes and operating-system termination are browser-controlled;
warning prompts and recovery are not guaranteed. Unsaved customer text is never
written to localStorage or sessionStorage. Save before leaving.

Maintained Chromium tests use Playwright (development dependency only). Browser
plugin is not available in this environment, so verification uses regular Playwright.
There is no new required runtime environment variable. Use the existing isolated
PostgreSQL settings from the database section: `APP_ENV=test`, `DATABASE_URL`,
`TEST_DATABASE_URL`, `MIGRATION_DATABASE_URL`. The test database must end in `_test`,
use an approved local host and differ from `DATABASE_URL`; for this harness the
migration URL must exactly equal the test URL. Set `AI_LOCAL_DISABLE_DOTENV=1` to
keep local application dotenv settings out of test processes. Do not print secrets.

```sh
npm --prefix frontend ci
npm --prefix frontend exec -- playwright install chromium
uv --cache-dir backend/.uv-cache --directory backend run python -m playwright install chromium
# Export the existing isolated database settings described above first.
npm --prefix frontend run test:browser -- tests/browser/report-editor.spec.ts tests/browser/version-history.spec.ts
```

Use the repository Node/npm engine versions. The database must be dedicated to this
suite: startup applies existing Alembic migrations and truncates product tables only
after test-target validation. Never run this harness against a shared database or
concurrently with another database suite. The PostgreSQL server is supplied by the
caller; Playwright starts/stops the fixture backend on `127.0.0.1:8025` and Next.js on
`127.0.0.1:3025`, and refuses to reuse existing servers. Ports must be free. No Redis,
object storage service, OpenAI key or live provider is needed. Test-only backend
settings and provider/storage adapters are deterministic and do not contact these
services.

Install each matching Chromium binary only when missing. The existing optional
`PDF_BROWSER_EXECUTABLE_PATH` can select an installed absolute executable path for
backend rendering. The browser tests and Python renderer may use different pinned
Playwright browser versions; check both runtimes. No live provider is used by default.

`backend/tests/browser/editor_server.py` uses real report/import/confirmation/metric,
draft, analysis, version and PDF services, actual worker execution and ownership paths.
At least one successful PDF uses the actual `report-v1` Playwright renderer and bundled
font. Storage stays private through the deterministic fake adapter. The harness alone
recognizes a report name starting with `[fail-first-pdf]` to fail PDF attempt 1 safely;
retry runs the real renderer for the same immutable version and logical export.
Its principal dependency override is
confined to that test process, with two fixed fixture principals selected by a
fixture cookie. It adds no application routes and no production authentication
bypass. The suite creates reports and sources through the real HTTP API (and tests
the main create/import/confirm/analyze UI journey), then verifies edits, reopen,
conflicts, uncertain saves, authorization and stale/mixed-currency chart fallbacks.
The internal `--counts <report-id>` CLI reads version/export/source/analysis/draft/attempt
counts from the validated test database for before/after assertions. The test-only
`--seed-legacy-text` CLI seeds confirmed text schema 1/2 versions using existing domain
and repository paths, after the same fail-closed target validation. Neither control
is an HTTP route or a production feature.

The extended journey explicitly saves a version separately from Save draft, generates
and downloads a version-bound PDF, changes the current draft and verifies downloaded
PDF text still contains saved markers and exact saved KPI presentation. History opens
without mutation. Restore requires fresh current-draft identity/revision and confirmation;
replay navigates only after confirming the restored draft is still active. Tests cover
lost committed responses and repeated clicks, same-export retry, owner/anonymous access,
stale commands, legacy/text-only snapshots and narrow keyboard focus behavior.

Commands and unsaved edits remain in memory only. Refresh/reload reads persisted history
and never resends a mutation automatically. Reload loses an unresolved command's key;
review history before choosing an explicit new intent. Other tabs' unsaved text cannot
be recovered or merged automatically. Hidden tabs pause selected-export polling; read
failure stops it with last-known/stale status and explicit Refresh. PDF downloads use
the authorized stream, a bounded reader and temporary Blob URL cleanup, without storing
bytes or links in browser storage.

For focused frontend verification, run:

```sh
npm --prefix frontend test -- tests/versions-api.test.ts tests/version-actions.test.ts tests/version-history.test.tsx tests/version-detail.test.tsx tests/report-editor.test.tsx tests/editor-state.test.ts tests/editor-api.test.ts
npm run frontend:check
```

Screenshots, downloaded fixture PDFs and test failure artifacts go under `/tmp/mkt-gh25-*`
and `/tmp/mkt-gh26-*`, outside source
control. Browser specs are excluded from Vitest. The fixture database remains after
the suite for investigation; stop your temporary PostgreSQL server when finished.
A subsequent browser suite resets that dedicated database after validation.

## Local password sign-in

Local password authentication is opt-in and supports one configured operator, without
registration. It is available only with `APP_ENV=local`; it cannot be enabled in
staging or production. In `backend/.env`, set `AUTH_MODE=local-password`,
`LOCAL_AUTH_USERNAME` (letters, digits, dot, underscore or hyphen), and
`AUTH_ALLOWED_ORIGIN=http://127.0.0.1:3000`. Use that exact browser origin consistently.
Generate a password hash interactively (the password is never echoed):

```sh
uv --directory backend run python -m app.core.passwords
```

Save the resulting hash as a quoted `LOCAL_AUTH_PASSWORD_HASH` in the ignored
`backend/.env`, then restart FastAPI. No default password is shipped. Never put these
settings in frontend configuration. Changing username creates a different owner;
changing password hash invalidates all existing sessions. Existing fixture-owned
reports are not reassigned. PostgreSQL migrations must already be applied and Redis
must be running before login. Disabled mode preserves unauthenticated 401 responses.

The backend provides JSON `POST /api/v1/auth/login` with username/password,
`GET /api/v1/auth/session`, and `POST /api/v1/auth/logout`. Login and session inspection
return `{data:{principal_id,username,expires_at,csrf_token}}`; the actual session token
is confined to a host-only HttpOnly SameSite=Strict cookie at `/api/v1`. Authentication
responses use `Cache-Control: no-store`. The session expires after 30 minutes idle or
eight hours absolute time, and logout revokes it in Redis. Redis loss fails closed.
Unsafe cookie-authenticated requests require the configured Origin and the returned
session-bound `X-CSRF-Token`; browser transport supplies it. A 403 requires explicit
session review, not automatic replay of report commands. Login attempts are limited
to ten per direct peer per minute and fifty globally per minute.

Focused auth checks and opt-in Redis smoke verification:

```sh
uv --cache-dir backend/.uv-cache --directory backend run pytest -q tests/test_config.py tests/unit/auth tests/contract/api/test_auth_routes.py
# Export the existing guarded isolated PostgreSQL test settings first.
uv --cache-dir backend/.uv-cache --directory backend run pytest -q -m postgres tests/integration/db/test_authentication.py
# Uses a fresh UUID namespace and removes only its own exact Redis keys; never flushes Redis.
uv --cache-dir backend/.uv-cache --directory backend run python -m tests.unit.auth.redis_smoke
npm run backend:check
```

Open <http://127.0.0.1:3000/login> and sign in with your configured local account.
The reports page offers Sign out. Authentication-required screens offer Sign in;
failed report commands are never replayed automatically after login. Sign-in links
in an editor with retained unsaved edits use its existing stay/discard confirmation.
The browser holds CSRF metadata only in memory, including for CSV upload requests.

Real-auth browser verification (export the same isolated PostgreSQL settings used
for the maintained workflow harness first):

```sh
npm --prefix frontend run test:browser -- --config playwright.auth.config.ts tests/browser/authentication.spec.ts
npm --prefix frontend run test:browser -- tests/browser/report-editor.spec.ts tests/browser/version-history.spec.ts
```

The auth harness uses ports 3031/8031 and the real auth routes and principal dependency,
with deterministic test session storage. It does not override the principal. Its
login credentials belong only to tests and are not application defaults. Maintained
workflow tests retain their fixture principal and a test-only session-metadata adapter.
Both suites use validated disposable PostgreSQL and never run together on one test
database. Their configs set the test-only `MRA_BROWSER_TEST_OUTPUT_DIR` selector to
`auth` or `workflow`, yielding ignored `.next-auth-test` or `.next-workflow-test`
output so an existing user dev server can keep running. Ordinary startup needs no
new frontend environment variable. Screenshots are saved outside the repository
under `/tmp/mkt-login-*`.


## Remove report

On the workspace report list, choose **Remove report** and review the dialog naming
the report. Cancel or Escape sends no command. Explicit confirmation hides the
report and makes its report, source, editor, analysis, history and PDF routes
unavailable. Sources, drafts, datasets, metrics, saved versions and private objects
remain stored. There is no trash listing, restore action or permanent erasure in
this release.

Queued/running analysis or PDF jobs block removal with 409 `invalid_state` and
`reason=report_has_active_jobs`. Wait for completion/failure and explicitly retry;
removal never cancels work or bypasses existing job recovery. Historical-version
exports also count as active work.

If the response is lost or invalid, the card remains visible with an uncertain
outcome. **Retry removal** resends the same in-memory intent/key. A normal 404 is
not a removal acknowledgement. Authentication/CSRF errors require session review;
signing in or reloading never automatically repeats removal. Reload only reads the
persisted workspace. Successful removal returns
`{data:{report_id,removed:true}}`; an owner retry with the same or a fresh valid
`Idempotency-Key` preserves the original removal time.

Apply the additive `d23e4f5a6b70` migration using the existing migration workflow.
Existing rows have a null `removed_at` and remain active. Downgrade is safe only
while no report has been removed; it locks the table and aborts transactionally
once removal has been used. Do not roll application code back to a revision that
ignores removal, because it would re-expose retained data. Keep availability
enforcement or use a forward fix. No new configuration or storage deletion API is
introduced.

With the guarded disposable PostgreSQL settings from the isolated-test section
(`APP_ENV=test`, distinct `DATABASE_URL` and `_test` `TEST_DATABASE_URL`, and matching
`MIGRATION_DATABASE_URL`), run:

```sh
uv --cache-dir backend/.uv-cache --directory backend run pytest -q tests/integration/db/test_report_removal.py tests/integration/db/test_report_removal_migration.py tests/contract/api/test_report_removal.py
npm run backend:check
npm run database:check
npm --prefix frontend test -- tests/report-removal.test.tsx tests/reports-api.test.ts tests/page.test.tsx
npm run frontend:check
npm --prefix frontend run test:browser -- report-removal.spec.ts
npm --prefix frontend run test:browser -- report-editor.spec.ts version-history.spec.ts
openspec validate add-report-removal --strict --json
git diff --check
```

Set `AI_LOCAL_DISABLE_DOTENV=1` when supplying isolated test settings directly.
The maintained browser harness starts loopback services on ports 8025 and 3025,
uses deterministic analysis and private fake storage, and invokes the actual local
PDF renderer without live AI/storage providers. Its `[hold-analysis]` name prefix
is a test-process-only fixture for queued work. The `--retained <report-id>` CLI
hashes stored child rows to verify preservation without printing source content.
Screenshots go to `/tmp/report-removal-desktop.png` and
`/tmp/report-removal-mobile.png`, outside the repository.

## Conversational analysis (#31)

See [the API/UI contract](conversational-analysis-api.md) for objective selection,
clarification, supported calculations, replacement and explicit retry behavior.
No new environment variables are required: the worker uses the existing
`OPENAI_API_KEY`, `OPENAI_MODEL`, timeout, PostgreSQL, broker and storage settings.
The browser never receives model credentials. Deterministic tests do not call a
live provider.

Deploy the additive migration `e31a1b2c3d40` with the existing migration command
before enabling conversation requests. Drain older worker processes before
accepting `execution_kind=conversation` jobs, then run the updated worker/API.
The default for older jobs remains `report_analysis`. For rollback, stop accepting
conversation commands and drain jobs; retain the schema/history after any use.
The migration refuses downgrade once conversation records exist; downgrade before
use is verified and lossless. Never manually remove shared tables to bypass it.

Use a disposable PostgreSQL database for checks. Set `APP_ENV=test`,
`AI_LOCAL_DISABLE_DOTENV=1`, `TEST_DATABASE_URL`, `MIGRATION_DATABASE_URL` and a
**different** `DATABASE_URL` before running commands below. Test/migration URLs
point at the isolated test database; the application URL must not identify it.
Browser harnesses truncate that test database, so run database and browser suites
sequentially. No production/shared database is suitable.

```sh
npm run backend:check
npm run database:check
npm run frontend:check
npm --prefix frontend run test:browser -- tests/browser/conversational-analysis.spec.ts tests/browser/report-editor.spec.ts tests/browser/version-history.spec.ts tests/browser/report-removal.spec.ts
npm --prefix frontend run test:browser -- --config playwright.auth.config.ts
openspec validate gh-31-add-conversational-analysis-with-clarification-q --strict
```

The two Playwright configurations start isolated FastAPI/Next servers on
8025/3025 and 8031/3031 respectively, with PostgreSQL and deterministic
intent/narrative/object-storage adapters. They require local Chromium; install
it using the frontend's existing Playwright setup if absent. Real-auth tests
exercise the actual login, session, Origin/CSRF and principal dependencies with
a test session store. Live OpenAI/storage checks remain opt-in.
