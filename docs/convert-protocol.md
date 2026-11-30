# Convert service protocol v1

The convert service turns one file (a PDF or an Office file) into Markdown, pictures and an import report. It is a private service on the render service's pattern: its own container, no public ingress, reached only by the Atlas web server with a bearer token. Atlas owns this protocol, so the engine behind it can change per deployment.

Status: the protocol, its configuration and the web server's client exist (`server/managed/convert-service-client.mjs`), so does what Atlas does with an answer after any engine (`server/managed/convert-import.mjs`, below), and so does the import in the app (`POST /api/v1/folders/{folderId}/file-imports`, docs/managed-platform-contract.md, "File import"). The owner chose Docling as the engine after the bake-off of DG-388 (docs/findings/2026-11-24-convert-engine-bake-off.md). The service is `services/convert/service.py` (Python standard library around Docling on CPU), its image `services/convert/Dockerfile` (`pnpm image:convert`, checked by `pnpm smoke:convert`, which also imports a 20-page text PDF without any network and compares the draft's headings and tables with the PDF's contents), and a deployment runs it only with `convertService=true` (infra/azure/modules/convert.bicep; docs/deploy-to-azure.md, "The convert service"). No deployment runs it yet, and its planned size (8 vCPU, 16 GiB) is not yet measured on Azure (DG-456). MCP clients import through the same service (`file_import`, docs/managed-mcp.md). The source file is kept with the imported document (decision D2 of RS-34, owner decision 2026-11-24).

The shared examples are in `scripts/tests/fixtures/convert-protocol-v1/`: a one-page `sample.pdf`, the exact request the web server sends for it (`request.json`), a valid answer (`answer.json`), answers the web server refuses (`refused-answers.json`) and the error answers with what each becomes (`errors.json`). A convert service tests its answers against them with the same checker (`checkedConvertAnswer`).

## Configuration

| Setting                       | Value                                                                 |
| ----------------------------- | --------------------------------------------------------------------- |
| `ATLAS_CONVERT_SERVICE_URL`   | The service's `http(s)` origin, no path, query or credentials.        |
| `ATLAS_CONVERT_SERVICE_TOKEN` | The bearer token both sides hold: 32 to 512 visible ASCII characters. |

Both or neither. One of the two alone, or an invalid value, counts as an invalid setting, not as no setting. The composition status reports `convert: "invalid"` or `convert: "configured"`, and says nothing while neither is set. Neither value ever reaches a log or a status.

Without a usable service every import feature answers **503 `convert-unavailable`, not retryable** (no `Retry-After`), with reason `not-configured` ("This deployment has no convert service") or `config-invalid` ("This deployment's convert service settings are not valid"). The web server's readiness never depends on the convert service: `/health/ready` probes identity, policy and store only, and never calls it.

## Health

`GET /healthz`, no credential, answers `{ ok, ready, engine: { name, version } }`. An answer without a convert service's `engine` (the render service's health answer, for one) is `convert-unavailable` with reason `wrong-endpoint`.

## Conversion

`POST /v1/conversions` with `Authorization: Bearer <token>`, `Content-Type: application/json`, and the body:

| Field             | Value                                                                                                       |
| ----------------- | ----------------------------------------------------------------------------------------------------------- |
| `contractVersion` | `1`                                                                                                         |
| `jobId`           | A UUID; the answer repeats it.                                                                              |
| `fileName`        | The file's name, not a path: 1 to 255 characters, no `/`, `\` or control characters, no outer spaces.       |
| `mediaType`       | `application/pdf`, or the Word, PowerPoint or Excel Open XML type (`.docx`, `.pptx`, `.xlsx`).              |
| `sha256`          | The file's SHA-256, lowercase hex; the answer repeats it as `sourceSha256`.                                 |
| `contentBase64`   | The file, base64. At most 32 MiB of file. A PDF starts with `%PDF-`, an Office file with the zip signature. |
| `deadlineMs`      | 1 000 to 300 000 (default 120 000). The web server waits this long plus 15 seconds, then cuts the call.     |

The web server refuses a file outside these rules with `invalid-request` 400 before any call. Redirects are never followed, so the token and the file reach the configured service only.

The web server cuts a connection that stays quiet for 15 seconds. While a browser's file import waits on the service, the web server lets that one connection stay quiet for the default deadline plus 30 seconds (150 seconds), then puts the usual limit back once it has answered; so a conversion longer than 15 seconds still reaches the browser, which does not import the file a second time. The story PDF and thumbnail routes do the same for the render service (60 plus 30 seconds).

A 200 answer is JSON:

| Field             | Value                                                                                                                                                                                                                                                                                   |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contractVersion` | `1`                                                                                                                                                                                                                                                                                     |
| `jobId`           | The request's.                                                                                                                                                                                                                                                                          |
| `sourceSha256`    | The request's `sha256`: proof the answer is for this file.                                                                                                                                                                                                                              |
| `engine`          | `{ name, version }`: `name` lowercase letters, digits, `.` and `-` (at most 64); `version` printable ASCII (at most 64).                                                                                                                                                                |
| `markdown`        | At most 8 MiB. Each picture appears as `![alt](picture:<id>)`.                                                                                                                                                                                                                          |
| `pictures`        | At most 500 `{ id, mediaType, contentBase64, width, height }`: `id` lowercase letters, digits and `-`, unique; `image/png` or `image/jpeg`, bytes matching it; width and height 1 to 16 384. Every picture is referenced by the Markdown, and every reference names a returned picture. |
| `report`          | `{ pages, tables, figures, uncertainPages }`: whole numbers; `pages` 0 for a format without pages; `uncertainPages` ascending, distinct, each between 1 and `pages`.                                                                                                                    |
| `timings`         | An object of named millisecond numbers.                                                                                                                                                                                                                                                 |

The whole answer is at most 128 MiB. Anything else is a defect: `convert-failed` 500, not retryable.

## Errors

The service answers errors as `{ error, code, retryable }`. The web server reads the body only for its `code` and never echoes its text.

| Service answer                        | Import feature answers                                 | Retryable |
| ------------------------------------- | ------------------------------------------------------ | --------- |
| no answer (DNS, refused, reset, TLS)  | 503 `convert-unavailable`, reason `unreachable`        | yes       |
| 401                                   | 503 `convert-unavailable`, reason `token-rejected`     | no        |
| 404, 405 or a redirect                | 503 `convert-unavailable`, reason `wrong-endpoint`     | no        |
| 503                                   | 503 `convert-unavailable`, reason `engine-unavailable` | yes       |
| 504, or the web server's own deadline | 503 `convert-timeout`                                  | yes       |
| 429                                   | 429 `capacity-exceeded`                                | yes       |
| 413                                   | 413 `convert-too-large`                                | no        |
| 415                                   | 415 `convert-unsupported`                              | no        |
| 422 with code `encrypted`             | 422 `convert-encrypted`                                | no        |
| 422 with code `no-content`            | 422 `convert-no-content`                               | no        |
| any other 422                         | 422 `convert-failed`                                   | no        |
| 400, or a malformed answer            | 500 `convert-failed`                                   | no        |
| any other 5xx                         | 500 `convert-failed`                                   | yes       |
| the caller went away                  | 503 `convert-cancelled`, reason `cancelled`            | no        |

## After the engine

What Atlas does with a checked answer, whatever engine wrote it (`importedDocument`). It is pure: the import feature uploads the pictures under the asset ids it chose, creates the Personal draft from the text and shows the report once on it. Fenced code is never changed by the first two steps.

1. **Page furniture.** A paragraph of one line, outside code, that is not a heading, table row, list item, quote, picture or directive line, and is at most 120 characters, is removed when it is a page number (`7`, `Page 7`, `Page 7 of 20`, `7 / 20`, `- 7 -`) in a file of 2 pages or more, or when the same line (spaces collapsed, case ignored, every number read alike) stands alone at least 3 times and on at least half as many lines as the file has pages, in a file of 3 pages or more: a running header or footer. The blank line after it goes too.
2. **Directive lines.** A line the document grammar would read as a directive (`::name`, `:::name`, or `:::` alone, after up to 3 spaces) gets a backslash before its first colon, so it is drawn as the file's text.
3. **Heading levels.** When every heading outside code has the same level, as Docling writes them all at `##`, and at least two of them start with a section number (`3`, `3.1`, `3.1.2`, at most 3 digits per part and 6 parts, a trailing dot allowed, then a space and text), each numbered heading takes the level of its number: one part keeps the level, each further part goes one deeper, at most `######` (`## 3.1 Goals` becomes `### 3.1 Goals`). An unnumbered heading keeps its level. Headings an engine wrote at different levels keep them.
4. **Pictures.** Each `](picture:<id>)` becomes `](asset:<asset id>)`, the draft's own media. Every picture needs its own asset id.
5. **Front matter.** One line in a front matter of its own: `imported-from: { file: "<file name>", sha256: "<hash>", engine: "<name>", version: "<version>" }`.
6. **Heading ids.** Every heading gets the id a save gives it (` {#s-…}`), so the draft's sections can be linked and commented on from its first revision.

The title is the first `# ` heading, else the file name without its extension. The report is the engine's `{ pages, tables, figures, uncertainPages }` plus `engine`, `sourceSha256`, `headings` (how many the text has) and `furniture` `{ removed, lines }` (how many lines went, and up to 20 of the distinct lines) and `headingLevelsRebuilt` (how many headings took the level of their section number). The import feature keeps the source file beside the draft, outside the draft's pictures (decision D2 of RS-34; docs/managed-platform-contract.md, "File import").

## Logging

Each conversion logs `convert-service-call` with the job id, media type, file size, HTTP status, outcome and duration. The token, the file name and the file's content are never logged.

Evidence: `node --test scripts/tests/managed-convert-service-client.test.mjs scripts/tests/managed-convert-import.test.mjs`.
