# File import in the app through a convert service Update Log

## 2026-11-24

* **Fix: an import job's own writes pass the gate as its person** (proof run on fa58d739: the unit check "every managed write transaction site is gated or a reviewed identity exemption" failed on `file-import-jobs.mjs`): the lease renewal and the outcome ran in transactions without `c.authenticate`. Both now authenticate as the person who started the job, as the start does; the gate only rechecks the session, so a background renewal does not keep a session alive. No exemption: the job has that person's credential, and once they lose access it writes nothing more for them (the lease runs out and the job reads interrupted). New test in `managed-file-import-jobs.test.mjs` (a person who lost access mid-import gets no renewal and no outcome); the reviewed site inventory lists the file's four gated sites. Without the fix both checks fail; with it the job tests and the revocation-window test pass (44 of 44, the import UI test 7 of 7).
* **Proof: a 20-page text PDF becomes a draft (seventh milestone, ticked)**:
  * `scripts/tests/helpers/twenty-page-pdf.mjs` prints a 20-page PDF with Chromium from generated generic content, with the traps of the 2026-11-23 import evaluation: a cover with a subtitle, a contents page, a running header and a "Page N" footer on every page, 6 numbered chapters and 17 numbered sections, paragraphs split by page breaks, a 30-row table across two pages with its header row repeated, and three short tables.
  * `pnpm smoke:convert` converts it in the image with `--network none` and the default deadline of 120 s, checks the answer with `checkedConvertAnswer` and makes the draft with `importedDocument` (the import route's own steps). It asserts 20 pages; the numbered headings equal the contents in order, wording and level (chapters one level, sections the next); only the cover's title and "Contents" come before chapter 1; every row of every table is in a Markdown table; neither the running header nor a page number is left.
  * Result: passed in 32 s for the conversion, 23 headings as the contents, 4 tables with every row (the long one as two tables, each with its header).
  * No request leaves: the service converts with no network at all; the web side of a browser import calls only the convert service, the byte store and the database (`server/managed/file-import-services.mjs`; the address download is MCP's `file_import` by address only). Watching the traffic of a live Azure deployment during an import goes to DG-123 (pilot acceptance) with the size measurement, as the sixth milestone's entry records.
  * Fail-without-fix: with the heading-level rebuild of `importedDocument` switched off, the smoke fails on "the top two heading levels are the PDF's contents"; restored, it passes.
* **Second milestone ticked**: the contract is `docs/convert-protocol.md` with the fixtures in `scripts/tests/fixtures/convert-protocol-v1`; the service is private on the render service's pattern (internal ingress, bearer token, `modules/convert.bicep`); both settings or neither, `convert-unavailable` not retryable for every import and readiness independent are tested in `managed-convert-service-client.test.mjs`; the app's entry is unavailable with one sentence (`managed-file-import-ui.test.mjs`) and MCP refuses before any job (fifth milestone). `managed-convert-service-client`, `managed-file-import-ui`, `convert-service-image`: 21/21.
* **Checks**: `pnpm smoke:convert` passed; ESLint and Prettier on the two changed scripts. No `pnpm gate` (owner decision 2026-11-24).

* **Fixed: the infrastructure lint (Key Vault API version)**: `modules/keyvault.bicep` and `modules/secret-access.bicep` use `Microsoft.KeyVault/vaults` and `vaults/secrets` `2026-02-01`, the newest stable version the Bicep type index knows, instead of `2024-11-01`, whose age warning failed `pnpm infra:lint` on main. `docs/managed-deployment.md` names the new version.
* **Checks**: the compiled template differs from the old one only in the three `apiVersion` values and the `reference()` version, with no property warning; `pnpm infra:lint` passes; `node --test scripts/tests/deploy-infra.test.mjs` 13/13. No `pnpm gate` (owner decision 2026-11-24).

* **Built: the Docling service, its image and its deployment (sixth milestone, ticked)**:
  * `convert-service/service.py`: the convert protocol over Python's standard HTTP server around Docling on CPU. Bearer check with `hmac.compare_digest`, exit 2 without a token, `GET /healthz` 200 only once every engine slot has loaded its models, `ATLAS_CONVERT_MAX_JOBS` slots (more answer 429), one JSON log line per conversion without the file name, content or token. Its unit tests are `convert-service/test_service.py`.
  * `convert-service/Dockerfile`: two pinned `python:3.12-slim-bookworm` digests; `requirements.lock` installed with `--require-hashes --no-deps --only-binary :all:` (docling 2.152.0, the CPU builds of torch and torchvision, no CUDA); the models downloaded at build time and the hub switched off at run time; user `convert` (uid 10001); a health check. Its own deny-by-default context `convert-service/Dockerfile.dockerignore`. `pnpm image:convert` builds it locally (about 2.5 GB), `pnpm smoke:convert` checks it.
  * Release task: `convert-context` and `build-convert` after the render image, and the push of `atlas-convert`. `scripts/deploy/convert-release.sh` moves `<app>-convert` to the run's image by digest before the app rolls over, from `azure-release.sh`; a deployment without it is left alone.
  * Infrastructure: `infra/azure/modules/convert.bicep` (internal ingress on 8091, one warm replica, three `/healthz` probes, its own identity `id-<p>-convert` with AcrPull and its token secret only) on the dedicated workload profile `convert` that `modules/environment.bicep` adds only with the service (Consumption stops at 4 vCPU). `main.bicep`: `convertService` (default false: a dedicated node is billed), `convertImage`, `convertProfileType` (`D8`), `convertCpu` (`8.0`), `convertMemory` (`16Gi`), `convertJobs` (2), `convertMaxReplicas` (1); the Key Vault secret `atlas-convert-service-token`; the app's `ATLAS_CONVERT_SERVICE_URL` and token.
  * Docs: `docs/deploy-to-azure.md` "The convert service" (turning it on and off, the price of the node, token replacement, checks, troubleshooting and maintenance rows); `docs/managed-deployment.md` (resources, identity, secret and access tables); `docs/convert-protocol.md` status.
* **Why ticked**: the image is in the release task, the infrastructure module exists, and the deployment guide has its section. The size of 8 vCPU and 16 GiB is a parameter and marked unmeasured; the measurement on Azure is a pilot acceptance step (DG-123). No image was pushed and nothing was deployed (supervisor instruction).
* **Checks**:
  * `pnpm smoke:convert` against the local image, passed: no network, read-only root, all capabilities dropped, 8 CPUs and 16 GiB. It covers the image user and command, a start without a token exiting 2, healthz with the Docling engine, the image's own health check, 401 and 404, three conversions checked by the web server's own `checkedConvertAnswer` (the protocol fixture PDF; a scanned page only OCR can read, "4711" and "ledger" found; a Word file with its heading and table), the service unit tests inside the image (OK, none skipped), and logs without the token or any file name.
  * Unit tests: `convert-service-image` (new), `local-settings`, `deploy-infra` (a new convert test; the secret, access and private-endpoint tables), `deploy-scripts` (convert-release cases and the release order), `render-service-image`, `managed-convert-service-client`: 61/61.
  * `pnpm infra:lint`: actionlint and shellcheck pass; Bicep build and lint report only the existing age warnings of the Key Vault API version `2024-11-01` in `modules/keyvault.bicep` and `modules/secret-access.bicep`, none in a changed file.
  * Fail-without-fix: without `convert-release.sh` and its call from `azure-release.sh`, 5 tests fail; with the profile `convert` created whatever `convertService` says, the convert infra test fails. Restored, all pass.
  * No `pnpm gate` (owner decision 2026-11-24).

* **Built: the MCP file import (fifth milestone, ticked)**:
  * `file_import` (bytes as base64 up to 3 MiB, or a public https address up to 16 MiB; the four file types) starts a job and answers its `jobId` at once; `file_import_status` answers running, done (document, revision, title, report) or failed (`{status, code, message, retryable}`). The import is the app's own (`importFile`): the same convert service, private draft, pictures, kept source file and report.
  * Jobs live in `file_import_jobs` (migration 101, schema version 101): no file bytes, a 90-second lease renewed every 30 seconds, and a job whose lease ended is written failed `interrupted` by the next status read (a restart). Jobs older than seven days are deleted when a new one starts. Grants: select, insert, delete, and update on seven columns; the backup role has none.
  * Refused before any job: the type (415), the size, a refused address (the link-info policy with pinned DNS), a deployment without a convert service (`convert-unavailable`), an unreadable folder (404) and one where the person may not create (403). An `idempotencyKey` replays its job; a different import under it is `conflict`. A fourth running job of the person is `limit-reached` with reason `file-imports-running` over MCP.
  * The address download is the picture downloader built with the import's types (PDF, the three Office types, `application/octet-stream`), its own per-person bucket (5, refilling 5 a minute) and 2 at once.
  * Contract 4.7.0 (154 tools); the planned coverage entry `file-import` is gone. `readImportSource` is excluded as `import-source-bytes` (owner decision 2026-11-24: no MCP download, browser only; the person who imported the file has it). Documented in `docs/managed-mcp.md`, `docs/managed-platform-contract.md`, `docs/managed-storage.md`, `docs/convert-protocol.md`, the skill reference and the document guide. The item's MCP disposition is now `in-item`.
* **Checks**:
  * Unit tests: fifteen files, 642/642 (the new `managed-file-import-jobs` 14/14, `managed-image-fetch` 17/17, `managed-mcp`, `managed-contract`, `managed-db-roles`, the capabilities snapshot regenerated).
  * DB suites `managed-mcp-file-import` 7/7 (new), `managed-file-import` 1/1, `managed-mcp-tool-groups` 1/1.
  * Fail-without-fix, one at a time and restored after each; each turns one unit test red: no limit reason on the cap, no running cap, no convert-unavailable check, no interrupted expiry, no lease renew.
  * No `pnpm gate` (owner decision 2026-11-24).

* **Built: the source file is kept, and heading levels are rebuilt (third milestone, ticked)**:
  * The import keeps the uploaded file next to the draft (RS-34 D2, owner decision 2026-11-24). It is stored as one asset object holding the exact bytes, plus a `document_import_sources` record (file name, type, who imported it). Migration 100 adds the record; schema version 100. The record is immutable, and a commented runtime grant is added in `infra/azure/sql/20-runtime-grants.sql`.
  * The file is none of the draft's pictures: no revision links it, it is not in Media and it is no upload, so the image routes answer 404 for it and copies, proposals and publications do not carry it. A save naming `asset:<its id>` is kept as an invalid draft (`ref-missing`), and no revision links the file.
  * `GET /api/v1/documents/{documentId}/import-source` (`readImportSource`) streams it to anyone who may read the draft (`document.read` on the head revision), with its stored type and length. It goes out as an attachment (`filename` in safe ASCII plus the exact `filename*`), with `nosniff`, a sandboxing CSP and `no-store`.
  * Refusals: no session 401; a query 400; a document that was not imported, an unknown document and one whose draft the caller may not read are the same 404. A reader of a publication only is not a reader of the draft.
  * A file over 16 MiB is 413 `request-too-large` before any read, policy check or conversion.
  * API contract 1.16.0. The MCP exclusion for file import now names `readImportSource` too, until the fifth milestone.
  * No UI shows the source yet (a later item, owner decision), and the nightly backup does not carry it (`docs/managed-storage.md`, "File import sources").
  * Heading levels: when every heading has one level, as Docling writes them, numbered headings take the level of their section number. The report counts them as `headingLevelsRebuilt` (the owner's first condition on Docling).
* **Why ticked**: every part of the milestone is now met. Heading ids, pictures as the draft's Media (fourth milestone's route), page furniture, the front matter line, the report, and the kept source file.
* **Checks**:
  * Twelve unit test files, 214/214, among them the new `managed-import-source.test.mjs` 3/3, `managed-convert-import` 9/9, `managed-contract` and `managed-db-roles`.
  * DB suite `managed-file-import` 1/1.
  * Fail-without-fix, one at a time and restored after each:
    * the source not stored: the DB suite fails;
    * the head-revision read check missing: the owner's download is 404, so the DB suite fails;
    * no 413 check, or no quote and percent escape in the file name: 2 unit tests fail;
    * no heading level rebuild: 1 unit test fails.
  * No `pnpm gate` (owner decision 2026-11-24).

* **Owner decisions (four, asked by the supervisor, about 09:55Z)**:
  * Where the kept source file lives (D2): stored with the draft as one asset row and a `document_import_sources` record (file name, type, hash), readable by anyone who can read the draft through one download route. No UI yet; showing it in the draft's Media is a later item. It does not travel into copies or approvals.
  * MCP import (fifth milestone): built in this item, not left to DG-453, as designed: `file_import` (bytes or an https address, the four types, DG-313's address policy) starts a job and answers its `jobId` within the call budget; `file_import_status` answers running, done (document id and report) or failed (a code). Jobs live in a database table, so a server restart answers failed `interrupted`. Contract 4.7.0, or one above main's when it lands. DG-453's design milestone is recorded there as agreed.
  * The image (sixth milestone) may be built and smoked locally: Docling, its PyPI packages and its Hugging Face models (about 1.7 GB) may be downloaded, kept outside the repository and never committed, and treated as untrusted data.
  * Size: 8 vCPU and 16 GiB by default ("bigger to be safe"), as parameters of the infrastructure module, marked unmeasured in the deployment document. The measurement on the Azure size goes to DG-123 (pilot acceptance).

* **Owner decisions (asked by the supervisor after the bake-off)**: the default engine is Docling, the recommendation of [docs/findings/2026-11-24-convert-engine-bake-off.md](../../../docs/findings/2026-11-24-convert-engine-bake-off.md), on its two conditions: Atlas's after-engine step rebuilds heading levels (Docling writes every heading at `##`), and CPU time and memory are measured on the Azure size before the deployment milestone sizes the service. D2 of RS-34: the uploaded source file is kept next to the draft. First milestone ticked; the third milestone now stores the source file; deployment (sixth) is unblocked.

* **Bake-off run (first milestone, not ticked)**: MarkItDown 0.1.9, OpenDataLoader PDF 2.5.24 and Docling 2.152.0 over ten owner-supplied PDFs, scored by hand 0 to 2 on heading tree, tables and reading order, with times, peak memory, install sizes, licences and an OCR test: [docs/findings/2026-11-24-convert-engine-bake-off.md](../../../docs/findings/2026-11-24-convert-engine-bake-off.md). Docling 50 of 60 (flat `##` headings, about 1.7 GB install, 1.2 to 6.6 GiB per run, the only OCR), OpenDataLoader 42 (small and fast, levels from font size, no OCR), MarkItDown 17 (no headings). The set had no real scanned page; OCR was judged on a synthetic one. Not ticked: the milestone ends with "the owner decides the default engine", which stays open with D2.

* **Deployment (sixth milestone) waits for the engine choice**: the render service's pattern (its own source folder and Dockerfile, an image built by the release task, an infrastructure module, a token secret, a section in docs/deploy-to-azure.md) needs the service's image, and every part of it depends on the engine: the image, the port and health of the wrapper around it, CPU and memory (a model-based engine needs several times the memory of a text extractor) and its start time. Building the module without an image would describe a service no deployment can run, so nothing is built until the owner picks the engine after the bake-off (first milestone). `docs/convert-protocol.md` status updated: the import route and app entry exist; no service or engine yet.

* **Built: "Import a file" in the app (fourth milestone)**: `POST /api/v1/folders/{id}/file-imports` (one multipart file, 16 MiB) sends a PDF, Word, PowerPoint or Excel file to the convert service and makes a private draft in that folder; `GET /api/v1/file-import-service` says whether this Atlas imports files.
  * The draft's text comes from `importedDocument`; each picture is filed in the draft's Media as "Picture N"; the revision kind is `import` and the audit records `document.create`.
  * The source file is not stored (D2 of RS-34 stays open); the answer carries the report, which the app shows once as the import's notice when the draft opens, and does not keep.
  * The Create dialog's Blank document has a last "Start from" option "A file"; a PDF or Office file dropped on a folder row imports into that folder. Without the service the option is disabled with one sentence, "File import is not set up on this Atlas.", and the route answers 503 `convert-unavailable`, not retryable.
  * Refusals: 403 for a reader, 404 for a stranger or an unknown folder, 415 for another type, 422 `validation-failed` for bytes that are not the named type (before any convert call), 429 with Retry-After 30 when the service is busy, 422 `convert-encrypted`. A refusal writes nothing.
  * Upload cap 16 MiB, as the template and Markdown import routes take; the protocol allows 32 MiB, so a larger cap is a later change of this route only.
  * Contract: `FileImport` and `FileImportService` schemas, MCP capabilities 4.4.0. MCP import moved to DG-453: one import call would exceed the 11 s MCP call budget, so it needs the upload pattern with a status read.
  * `pnpm dev` passes `ATLAS_CONVERT_SERVICE_URL` and `_TOKEN` through when set.
* **Checks**: `node --test scripts/tests/managed-file-import-ui.test.mjs` 7/7 (3 fail with the file option always enabled and the drop accepting a row drag); DB suite `managed-file-import` 1/1 against a fake convert service (`scripts/tests/helpers/fake-convert-service.mjs`), red with the route unmounted; walk step `fileImportWalk` green (dialog, folder drop, unavailable sentence).

* **Built: what Atlas does after any engine (third milestone, not ticked)**: `server/managed/convert-import.mjs` `importedDocument` turns a checked convert answer into a draft's text, title, pictures and report. It is pure; nothing calls it yet.
  * Page numbers and running headers and footers are removed, by rules that read only the text and the page count (written in `docs/convert-protocol.md`, "After the engine"). Fenced code, headings, tables, lists, quotes and pictures are never furniture.
  * Lines the document grammar would read as directives get a backslash, so a file's `::` or `:::` lines stay its text.
  * `picture:<id>` references become `asset:<id>`, one asset id per picture, chosen by the caller.
  * One front matter line `imported-from: { file, sha256, engine, version }`.
  * Heading ids as a save gives them (`addMissingHeadingIds`); a later save adds none.
  * The report adds the engine, the hash, the heading count and the removed lines to the engine's pages, tables, figures and uncertain pages.
* **Why not ticked**: "pictures as the document's media" is met as a text transformation only. The pictures are stored as the draft's media by the import route, which is the fourth milestone. D2 (keep the source file) stays open.
* **Checks**: `node --test scripts/tests/managed-convert-import.test.mjs` 7/7. Mutation proof, one at a time and restored after each; every mutation turns tests red:
  * no furniture removal: 2 fail;
  * no running-line rule: 2 fail;
  * no directive escape: 1 fails;
  * no asset references: 2 fail;
  * no heading ids: 3 fail;
  * a shared asset id allowed: 1 fails;
  * page numbers removed in a one-page file: 1 fails;
  * the half-the-pages rule dropped: 1 fails.

* **Started**: Status `active` for the second milestone only (the convert protocol contract with fixtures, its configuration on the render service's pattern, `convert-unavailable` as not retryable, readiness independent). No engine, bake-off, UI or MCP tool in this step; D2 of RS-34 stays open.

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
