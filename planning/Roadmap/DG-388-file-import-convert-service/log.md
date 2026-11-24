# File import in the app through a convert service Update Log

## 2026-11-24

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
