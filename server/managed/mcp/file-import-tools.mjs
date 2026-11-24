import { randomUUID } from "node:crypto";
import { ImageFetchError } from "../image-fetch.mjs";
import {
  FILE_FETCH_LIMITS,
  FILE_FETCH_TYPES,
  FILE_IMPORT_JOB_LIMITS,
} from "../file-import-jobs.mjs";
import { MAX_LINK_URL_LENGTH } from "../link-info.mjs";
import { fileImportError } from "../routes/file-imports.mjs";
import { domainError } from "../routes/domain.mjs";
import { ToolArgumentError } from "./errors.mjs";
import { uuid } from "./schemas.mjs";

/**
 * DG-388 milestone 5 (DG-453's design, owner decision 2026-11-24): `file_import` and
 * `file_import_status`, the MCP twin of the web app's file import
 * (`POST /api/v1/folders/{folderId}/file-imports`). `file_import` starts an import job over the
 * file import services' `start` (file-import-jobs.mjs) and answers its `jobId` at once;
 * `file_import_status` reads the job. The import is the web import: the same convert service,
 * the same draft (Personal, private, the source file kept), the same refusals.
 */

/** Largest file sent as `data`, decoded: what fits the MCP body limit (3 MiB). */
export const FILE_DATA_MAX_BYTES = 3 * 1024 * 1024;
/** Base64 characters of the largest `data` (padded). */
export const FILE_DATA_MAX_CHARS = 4 * Math.ceil(FILE_DATA_MAX_BYTES / 3);
/** The other arguments, JSON-encoded at their worst, rounded up. */
const FIELDS_BYTES = 16 * 1024;
export const FILE_IMPORT_BODY_BYTES = FILE_DATA_MAX_CHARS + FIELDS_BYTES;

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
// eslint-disable-next-line no-control-regex
const NAME_REFUSED = /[/\\\u0000-\u001f\u007f]/;
const TYPES_TEXT =
  "PDF (.pdf), Word (.docx), PowerPoint (.pptx) or Excel (.xlsx)";

function decodedLength(text) {
  const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  return (text.length / 4) * 3 - padding;
}

/** The last segment of the address's path, decoded, when it can name a file. */
function nameFromUrl(text) {
  try {
    const segment = new URL(text).pathname.split("/").pop() ?? "";
    const name = decodeURIComponent(segment).trim();
    return name && name.length <= 255 && !NAME_REFUSED.test(name)
      ? name
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The file of the arguments: `{ fileName, source }` with exactly one of `data` (with
 * `fileName`) or `url` (`fileName` optional: the address's last path segment). Every refusal
 * is a value-free argument issue.
 */
export function fileSource(args) {
  const hasData = Object.hasOwn(args, "data");
  const hasUrl = Object.hasOwn(args, "url");
  if (hasData === hasUrl)
    throw new ToolArgumentError([
      hasData
        ? "Pass either data (with fileName) or url, not both."
        : "Pass the file as data (base64, with fileName) or as url (a public https address).",
    ]);
  let fileName = args.fileName;
  let source;
  if (hasUrl) {
    fileName ??= nameFromUrl(args.url);
    if (fileName === undefined)
      throw new ToolArgumentError([
        "fileName: required when the address does not end in the file's name.",
      ]);
    source = { kind: "url", url: args.url };
  } else {
    if (fileName === undefined)
      throw new ToolArgumentError(["fileName: required with data."]);
    const text = args.data;
    if (/^data:/i.test(text))
      throw new ToolArgumentError([
        "data: plain base64 of the file, without a data: URL prefix.",
      ]);
    if (!BASE64.test(text) || text.length % 4 !== 0)
      throw new ToolArgumentError([
        "data: must be standard base64 (A-Z, a-z, 0-9, + and /, padded with = to a multiple of 4 characters, no line breaks).",
      ]);
    if (decodedLength(text) > FILE_DATA_MAX_BYTES)
      throw new ToolArgumentError([
        `data: at most ${FILE_DATA_MAX_BYTES} bytes decoded; send a larger file as url.`,
      ]);
    const bytes = Buffer.from(text, "base64");
    if (bytes.length === 0)
      throw new ToolArgumentError(["data: the file is empty."]);
    source = {
      kind: "data",
      bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length),
    };
  }
  if (
    fileName !== fileName.trim() ||
    !fileName.length ||
    NAME_REFUSED.test(fileName)
  )
    throw new ToolArgumentError([
      "fileName: the file's name, not a path: no / or \\, no control characters, no outer spaces.",
    ]);
  return { fileName, source };
}

/** The job as answered: the stored outcome, with advice on what to do next. */
function answer(job) {
  const next =
    job.state === "running"
      ? "Call file_import_status with jobId in a few seconds; a large file takes up to a few minutes."
      : job.state === "done"
        ? "Read the draft with document_read (documentId); it is private to you until you share or publish it. The report counts pages, tables, figures, headings and lines removed as page furniture; uncertainPages lists pages worth checking."
        : job.error?.retryable
          ? "Start the import again with file_import and a new idempotencyKey."
          : "The file cannot be imported as it is (see error).";
  return { ...job, next };
}

/**
 * - `fileImports`: the file import services (file-import-services.mjs) with `start` and
 *   `status`.
 * - `envelope(bytes)`: the request bound of tools.mjs.
 */
export function fileImportTools({ tool, envelope, fileImports }) {
  return [
    tool({
      name: "file_import",
      whenNot: "Markdown text you already have; use document_create.",
      errors: [
        "invalid-request",
        "forbidden",
        "not-found",
        "request-too-large",
        "image-download-limited",
        "limit-reached",
        "convert-unavailable",
        "convert-failed",
        "convert-unsupported",
        "convert-encrypted",
        "convert-too-large",
        "convert-timeout",
        "convert-no-content",
      ],
      result:
        '`FileImportJob` (`{jobId, state: "running", folderId, fileName, startedAt}`) with `next` and `idempotencyKey`',
      operation:
        "`importFile` (`POST /api/v1/folders/{folderId}/file-imports`), started as a job of the file import service",
      arguments:
        "**`folderId`**, `data` or `url` (exactly one), `fileName` (required with data, and with an address whose last path segment names no file), `idempotencyKey`",
      example: {
        folderId: "00000000-0000-4000-8000-000000000001",
        data: "JVBERi0xLjcK",
        fileName: "report.pdf",
      },
      title: "Import a file",
      description: `Import a ${TYPES_TEXT} file as a new private Markdown document (kind "doc") in folderId, as the web app's import does: the text, tables and pictures become your draft, and the file itself is kept with it (downloadable by anyone who may read the draft). The import runs as a job: this answers {jobId, state:"running"} at once; call file_import_status with jobId until state is done (documentId, revisionId, title, report) or failed (error {status, code, message, retryable}). Send the file as data (standard base64, no data: prefix, at most ${FILE_DATA_MAX_BYTES.toLocaleString("en-US")} bytes decoded) with fileName, or as url: a public https address of the file on the default port, without user name or password, which Atlas downloads (at most ${FILE_FETCH_LIMITS.maxBytes.toLocaleString("en-US")} bytes, ${FILE_FETCH_LIMITS.maxRedirects} redirects and ${FILE_FETCH_LIMITS.timeoutMs / 1000} seconds; private, local and internal addresses are refused, and downloads per person are limited). fileName's extension (.pdf, .docx, .pptx, .xlsx) decides the type; with url it defaults to the address's last path segment. At most ${FILE_IMPORT_JOB_LIMITS.maxRunning} of your imports run at once. idempotencyKey (a UUID) makes a retry safe: the same key and arguments answer the same job; when omitted one is generated and returned, also with errors. A deployment that does not import files refuses with convert-unavailable before any job starts.`,
      kind: "write",
      maxBodyBytes: envelope(FILE_IMPORT_BODY_BYTES),
      mapError: fileImportError,
      limits: Object.freeze({
        dataBytes: FILE_DATA_MAX_BYTES,
        urlBytes: FILE_FETCH_LIMITS.maxBytes,
        urlTimeoutMs: FILE_FETCH_LIMITS.timeoutMs,
        urlRedirects: FILE_FETCH_LIMITS.maxRedirects,
        urlContentTypes: FILE_FETCH_TYPES,
        runningPerPerson: FILE_IMPORT_JOB_LIMITS.maxRunning,
      }),
      properties: {
        folderId: uuid(
          "The folder the new document goes in; one where you may create documents (your Personal folder, or a folder you write in).",
        ),
        fileName: {
          type: "string",
          minLength: 1,
          maxLength: 255,
          description:
            "The file's name with its extension (.pdf, .docx, .pptx or .xlsx), not a path. Required with data.",
        },
        data: {
          type: "string",
          minLength: 4,
          maxLength: FILE_DATA_MAX_CHARS,
          description:
            "The file as standard base64 (no data: prefix, no line breaks). With fileName; not with url.",
        },
        url: {
          type: "string",
          minLength: 1,
          maxLength: MAX_LINK_URL_LENGTH,
          description:
            "A public https address of the file for Atlas to download. Not with data.",
        },
        idempotencyKey: uuid(
          "A UUID that makes a retry safe; reuse the one returned with an error.",
        ),
      },
      required: ["folderId"],
      errorExtra: (state) =>
        state.idempotencyKey ? { idempotencyKey: state.idempotencyKey } : {},
      run: async ({ actor, args, state }) => {
        const idempotencyKey = args.idempotencyKey ?? randomUUID();
        state.idempotencyKey = idempotencyKey;
        const { fileName, source } = fileSource(args);
        let job;
        try {
          job = await fileImports.start({
            actor,
            folderId: args.folderId,
            fileName,
            source,
            idempotencyKey,
          });
        } catch (error) {
          if (error instanceof ImageFetchError && error.code === "disallowed")
            throw new ToolArgumentError([
              "url: use a public https address on the default port, without a user name or password.",
            ]);
          throw error;
        }
        return { ...answer(job), idempotencyKey };
      },
    }),
    tool({
      name: "file_import_status",
      whenNot: "starting an import; use file_import.",
      errors: ["invalid-request", "not-found", "forbidden"],
      result: "`FileImportJob` with `next`",
      operation: "the file import service's job `status` (no HTTP route)",
      example: { jobId: "00000000-0000-4000-8000-000000000090" },
      title: "File import status",
      description:
        'The state of one of your file imports (file_import\'s jobId). It answers {jobId, state, folderId, fileName, startedAt} and, once finished, finishedAt; state "done" adds documentId, revisionId, title and report (pages, tables, figures, uncertainPages, headings, furniture, headingLevelsRebuilt, engine); state "failed" adds error {status, code, message, retryable} (code "interrupted": the server restarted during the import). Only the person who started an import can read it; jobs are kept for seven days. next says what to do.',
      properties: {
        jobId: uuid("The jobId file_import answered."),
      },
      required: ["jobId"],
      mapError: domainError,
      run: async ({ actor, args }) =>
        answer(await fileImports.status({ actor, jobId: args.jobId })),
    }),
  ];
}
