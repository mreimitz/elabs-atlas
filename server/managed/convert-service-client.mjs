import { createHash, randomUUID } from "node:crypto";
import { logSafely } from "./http.mjs";
import { canonicalOrigin } from "./render-grant.mjs";
import { requestIdHeader } from "./request-id.mjs";

/**
 * DG-388 convert service client, protocol v1 (docs/convert-protocol.md; the fixtures in
 * scripts/tests/fixtures/convert-protocol-v1/ are the shared examples both sides test against).
 * The web server sends one file to the private convert service and gets Markdown, pictures and
 * an import report back. Atlas owns the protocol, so the engine behind it can change per
 * deployment; the service is built on the render service's pattern (its own container, no
 * public ingress, a bearer token, both settings or neither).
 *
 * - `GET /healthz` → `{ ok, ready, engine: { name, version } }` (no credential).
 * - `POST /v1/conversions` with `Authorization: Bearer <ATLAS_CONVERT_SERVICE_TOKEN>` and a
 *   JSON body `{ contractVersion: 1, jobId, fileName, mediaType, sha256, contentBase64,
 *   deadlineMs }` (a file of at most MAX_CONVERT_FILE_BYTES).
 * - 200 `{ contractVersion: 1, jobId, sourceSha256, engine: { name, version }, markdown,
 *   pictures: [{ id, mediaType, contentBase64, width, height }], report: { pages, tables,
 *   figures, uncertainPages }, timings }`. The Markdown names each picture as
 *   `![alt](picture:<id>)`; every reference names a returned picture and every picture is
 *   referenced.
 * - Errors `{ error, code, retryable }` with 400, 401, 404, 405, 413, 415, 422, 429, 500, 503, 504.
 *
 * Every failure becomes a `ConvertError` (code, the HTTP status an import feature answers,
 * retryable, and for `convert-unavailable` a `reason` naming the precondition that failed, never
 * a value): unreachable `convert-unavailable` 503 `unreachable` (retryable); 503
 * `convert-unavailable` 503 `engine-unavailable` (retryable); 401 `convert-unavailable` 503
 * `token-rejected`, 404, 405 or a redirect `convert-unavailable` 503 `wrong-endpoint` (a
 * misconfigured token or URL, not retryable); 504 or our own deadline `convert-timeout` 503
 * (retryable); 429 `capacity-exceeded` 429 (retryable); 413 `convert-too-large` 413 and 415
 * `convert-unsupported` 415 (not retryable); 422 `convert-failed` 422, or with code
 * `encrypted` `convert-encrypted` 422, or `no-content` `convert-no-content` 422 (the file, not
 * the service, is the cause; not retryable); 400, a malformed answer or one for another file
 * `convert-failed` 500 (a defect, not retryable); another 5xx `convert-failed` 500 (retryable).
 * Without the service (settings unset or invalid) every import feature answers
 * `convertSetupError`: 503 `convert-unavailable`, not retryable, reason `not-configured` or
 * `config-invalid`. Redirects are never followed, so the token and the file go to the
 * configured service only. Neither the token, the file name nor the file's content is ever
 * logged; the log names the job, media type, size, status, outcome and duration. Web readiness
 * never depends on this service (readiness.mjs probes identity, policy and store only).
 */

export const CONVERT_SERVICE_CONTRACT_VERSION = 1;
/** PDF and the Office formats the import accepts (RS-34 section 3.1). */
export const CONVERT_MEDIA_TYPES = Object.freeze([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);
export const CONVERT_PICTURE_MEDIA_TYPES = Object.freeze([
  "image/png",
  "image/jpeg",
]);
/** Largest file sent for conversion. */
export const MAX_CONVERT_FILE_BYTES = 32 * 1024 * 1024;
/** Largest request body: the base64 file plus room for the other fields. */
export const MAX_CONVERT_REQUEST_BYTES =
  Math.ceil(MAX_CONVERT_FILE_BYTES / 3) * 4 + 65536;
/** Largest answer read: Markdown plus pictures. */
export const MAX_CONVERT_RESPONSE_BYTES = 128 * 1024 * 1024;
export const MAX_CONVERT_MARKDOWN_BYTES = 8 * 1024 * 1024;
export const MAX_CONVERT_PICTURES = 500;
export const MAX_CONVERT_PAGES = 10_000;
export const DEFAULT_CONVERT_DEADLINE_MS = 120_000;
export const MAX_CONVERT_DEADLINE_MS = 300_000;
/** Time past the job deadline for the answer to arrive before the call is cut. */
export const CONVERT_SERVICE_TRANSFER_MARGIN_MS = 15_000;
export const CONVERT_SERVICE_HEALTH_TIMEOUT_MS = 2_000;

/**
 * Why an import feature answered 503 `convert-unavailable`. Each reason names the one
 * precondition that failed, never a value (no URL, token, host or message).
 *
 * - `not-configured`: `ATLAS_CONVERT_SERVICE_URL` and `ATLAS_CONVERT_SERVICE_TOKEN` are unset.
 * - `config-invalid`: they are set, but the URL is not an `http(s)` origin without a path or
 *   the token is not 32 to 512 visible ASCII characters (one of the two missing included).
 * - `unreachable`: the service could not be reached (DNS, refused or reset connection, TLS).
 * - `engine-unavailable`: the service answered 503: its engine is not up.
 * - `token-rejected`: the service answered 401: the two sides hold different tokens.
 * - `wrong-endpoint`: the service answered 404, 405 or a redirect, or its health answer is not
 *   a convert service's.
 * - `cancelled`: the caller went away while the job ran (code `convert-cancelled`).
 */
export const CONVERT_UNAVAILABLE_REASONS = Object.freeze([
  "not-configured",
  "config-invalid",
  "unreachable",
  "engine-unavailable",
  "token-rejected",
  "wrong-endpoint",
  "cancelled",
]);
/** The reasons that mean this deployment has no usable convert service: never retryable. */
export const CONVERT_SETUP_REASONS = Object.freeze([
  "not-configured",
  "config-invalid",
]);
/** The public message of each CONVERT_SETUP_REASONS reason; none names a deployment value. */
export const CONVERT_SETUP_MESSAGES = Object.freeze({
  "not-configured": "This deployment has no convert service",
  "config-invalid": "This deployment's convert service settings are not valid",
});

export class ConvertError extends Error {
  constructor(code, status, { retryable = false, cause, reason } = {}) {
    super(code, cause ? { cause } : undefined);
    this.name = "ConvertError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    if (CONVERT_UNAVAILABLE_REASONS.includes(reason)) this.reason = reason;
  }
}

/**
 * The refusal of every import feature on a deployment without a usable convert service.
 * Retrying never cures it, so it is not retryable (no `Retry-After`).
 */
export const convertSetupError = (reason = "not-configured") =>
  new ConvertError("convert-unavailable", 503, {
    retryable: false,
    reason: CONVERT_SETUP_REASONS.includes(reason) ? reason : "not-configured",
  });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN = /^[\x21-\x7e]{32,512}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const ENGINE_NAME = /^[a-z0-9][a-z0-9.-]{0,63}$/;
/** Printable ASCII, no leading space ("2.1.0", "1.4.0 docling 2.15"). */
const ENGINE_VERSION = /^[\x21-\x7e][\x20-\x7e]{0,63}$/;
const PICTURE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** A Markdown image whose target is a returned picture: `](picture:<id>)`. */
const PICTURE_REFERENCE = /\]\(picture:([^)\s]*)\)/g;
/** A file name, not a path: no separators, no control characters. */
const fileNameOk = (name) =>
  typeof name === "string" &&
  name.length >= 1 &&
  name.length <= 255 &&
  name.trim() === name &&
  [...name].every((char) => {
    const code = char.codePointAt(0);
    return code > 0x1f && code !== 0x7f && char !== "/" && char !== "\\";
  });
const PDF_MAGIC = Buffer.from("%PDF-");
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const FILE_MAGIC = (mediaType) =>
  mediaType === "application/pdf" ? PDF_MAGIC : ZIP_MAGIC;
const PICTURE_MAGIC = { "image/png": PNG_MAGIC, "image/jpeg": JPEG_MAGIC };

const isPlain = (value) =>
  value !== null &&
  typeof value === "object" &&
  Object.getPrototypeOf(value) === Object.prototype;
const startsWith = (bytes, magic) =>
  bytes.length >= magic.length && bytes.subarray(0, magic.length).equals(magic);
const count = (value, max) =>
  Number.isSafeInteger(value) && value >= 0 && value <= max;

/**
 * The validated service settings from `config.services.convertService` (`{ url, token }`), as
 * `{ status: "unconfigured" | "invalid" | "configured", url?, token? }`; never the values in a
 * status or error.
 */
export function convertServiceConfigFrom(input) {
  if (!input) return Object.freeze({ status: "unconfigured" });
  const url = canonicalOrigin(input.url);
  if (!url || typeof input.token !== "string" || !TOKEN.test(input.token))
    return Object.freeze({ status: "invalid" });
  const config = { status: "configured", url };
  // Non-enumerable: the token never reaches a log or a serialized status.
  Object.defineProperty(config, "token", { value: input.token });
  return Object.freeze(config);
}

const fail = (code, status, retryable, cause, reason) =>
  new ConvertError(code, status, {
    retryable,
    ...(cause ? { cause } : {}),
    ...(reason ? { reason } : {}),
  });
const malformed = () => fail("convert-failed", 500, false);

/** The file failures the service names in a 422 body's `code`. */
const FILE_FAILURES = Object.freeze({
  encrypted: "convert-encrypted",
  "no-content": "convert-no-content",
});

/** The `code` of an error body, when it is one of FILE_FAILURES; never echoes other text. */
function fileFailure(text) {
  try {
    const body = JSON.parse(text);
    if (isPlain(body) && Object.hasOwn(FILE_FAILURES, body.code))
      return FILE_FAILURES[body.code];
  } catch {
    // An unreadable body is a plain conversion failure.
  }
  return null;
}

function statusError(status, text = "") {
  if (status === 401)
    return fail("convert-unavailable", 503, false, undefined, "token-rejected");
  if (status === 404 || status === 405 || (status >= 300 && status < 400))
    return fail("convert-unavailable", 503, false, undefined, "wrong-endpoint");
  if (status === 413) return fail("convert-too-large", 413, false);
  if (status === 415) return fail("convert-unsupported", 415, false);
  if (status === 422)
    return fail(fileFailure(text) ?? "convert-failed", 422, false);
  if (status === 429) return fail("capacity-exceeded", 429, true);
  if (status === 503)
    return fail(
      "convert-unavailable",
      503,
      true,
      undefined,
      "engine-unavailable",
    );
  if (status === 504) return fail("convert-timeout", 503, true);
  if (status >= 500) return fail("convert-failed", 500, true);
  return malformed();
}

/** The body as text, cut at `max` bytes (the read is aborted beyond it). */
async function boundedText(response, max) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) throw malformed();
  if (!response.body) return "";
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.byteLength;
    if (total > max) throw malformed();
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function timingsOf(value) {
  if (!isPlain(value)) throw malformed();
  const timings = {};
  for (const [key, ms] of Object.entries(value)) {
    if (!/^[a-zA-Z][a-zA-Z0-9]{0,31}$/.test(key) || !Number.isFinite(ms))
      throw malformed();
    timings[key] = ms;
  }
  return Object.freeze(timings);
}

function engineOf(value) {
  if (
    !isPlain(value) ||
    typeof value.name !== "string" ||
    !ENGINE_NAME.test(value.name) ||
    typeof value.version !== "string" ||
    !ENGINE_VERSION.test(value.version)
  )
    throw malformed();
  return Object.freeze({ name: value.name, version: value.version });
}

function pictureOf(value) {
  if (
    !isPlain(value) ||
    typeof value.id !== "string" ||
    !PICTURE_ID.test(value.id) ||
    !CONVERT_PICTURE_MEDIA_TYPES.includes(value.mediaType) ||
    typeof value.contentBase64 !== "string" ||
    !value.contentBase64.length ||
    !BASE64.test(value.contentBase64) ||
    !Number.isSafeInteger(value.width) ||
    !Number.isSafeInteger(value.height) ||
    value.width < 1 ||
    value.height < 1 ||
    value.width > 16384 ||
    value.height > 16384
  )
    throw malformed();
  const bytes = Buffer.from(value.contentBase64, "base64");
  if (!startsWith(bytes, PICTURE_MAGIC[value.mediaType])) throw malformed();
  return Object.freeze({
    id: value.id,
    mediaType: value.mediaType,
    bytes,
    width: value.width,
    height: value.height,
  });
}

function reportOf(value) {
  if (
    !isPlain(value) ||
    !count(value.pages, MAX_CONVERT_PAGES) ||
    !count(value.tables, 100_000) ||
    !count(value.figures, 100_000) ||
    !Array.isArray(value.uncertainPages) ||
    value.uncertainPages.length > value.pages
  )
    throw malformed();
  // Distinct page numbers in ascending order, each a page of the file.
  let previous = 0;
  for (const page of value.uncertainPages) {
    if (!Number.isSafeInteger(page) || page <= previous || page > value.pages)
      throw malformed();
    previous = page;
  }
  return Object.freeze({
    pages: value.pages,
    tables: value.tables,
    figures: value.figures,
    uncertainPages: Object.freeze([...value.uncertainPages]),
  });
}

/**
 * The service's answer for `request`, checked against protocol v1; throws `convert-failed` 500.
 * Exported so a convert service's own tests check their answers by the same rules.
 */
export function checkedConvertAnswer(body, request) {
  if (
    !isPlain(body) ||
    body.contractVersion !== CONVERT_SERVICE_CONTRACT_VERSION ||
    body.jobId !== request.jobId ||
    body.sourceSha256 !== request.sha256 ||
    typeof body.markdown !== "string" ||
    Buffer.byteLength(body.markdown) > MAX_CONVERT_MARKDOWN_BYTES ||
    !Array.isArray(body.pictures) ||
    body.pictures.length > MAX_CONVERT_PICTURES
  )
    throw malformed();
  const pictures = body.pictures.map(pictureOf);
  const ids = new Set(pictures.map((picture) => picture.id));
  if (ids.size !== pictures.length) throw malformed();
  const referenced = new Set();
  for (const [, id] of body.markdown.matchAll(PICTURE_REFERENCE)) {
    if (!ids.has(id)) throw malformed();
    referenced.add(id);
  }
  if (referenced.size !== ids.size) throw malformed();
  return Object.freeze({
    contractVersion: CONVERT_SERVICE_CONTRACT_VERSION,
    jobId: request.jobId,
    sourceSha256: request.sha256,
    engine: engineOf(body.engine),
    markdown: body.markdown,
    pictures: Object.freeze(pictures),
    report: reportOf(body.report),
    timings: timingsOf(body.timings),
  });
}

/**
 * The protocol v1 request for one file `{ fileName, mediaType, bytes, jobId?, deadlineMs? }`;
 * throws `invalid-request` 400 for anything outside the contract (the file's first bytes must
 * match its media type).
 */
export function convertRequestFor(file) {
  const bytes =
    file?.bytes instanceof Uint8Array ? Buffer.from(file.bytes) : null;
  const jobId = file?.jobId ?? randomUUID();
  const deadlineMs = file?.deadlineMs ?? DEFAULT_CONVERT_DEADLINE_MS;
  if (
    !isPlain(file) ||
    !bytes ||
    bytes.length < 1 ||
    bytes.length > MAX_CONVERT_FILE_BYTES ||
    !CONVERT_MEDIA_TYPES.includes(file.mediaType) ||
    !startsWith(bytes, FILE_MAGIC(file.mediaType)) ||
    !fileNameOk(file.fileName) ||
    typeof jobId !== "string" ||
    !UUID.test(jobId) ||
    !Number.isSafeInteger(deadlineMs) ||
    deadlineMs < 1000 ||
    deadlineMs > MAX_CONVERT_DEADLINE_MS
  )
    throw new ConvertError("invalid-request", 400);
  return {
    contractVersion: CONVERT_SERVICE_CONTRACT_VERSION,
    jobId,
    fileName: file.fileName,
    mediaType: file.mediaType,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    contentBase64: bytes.toString("base64"),
    deadlineMs,
  };
}

/**
 * `createConvertServiceClient({ config, fetch?, logger?, clock?, transferMarginMs?,
 * maxResponseBytes?, healthTimeoutMs? })`, `config` from `convertServiceConfigFrom` (status
 * `configured`).
 *
 * - `convert(file, { signal }?)` → the checked answer `{ contractVersion, jobId, sourceSha256,
 *   engine, markdown, pictures: [{ id, mediaType, bytes: Buffer, width, height }], report,
 *   timings }`. The call is cut at `deadlineMs + transferMarginMs`; the caller's `signal` cuts
 *   it too (`convert-cancelled` 503, not retryable).
 * - `health({ signal }?)` → `{ ok, ready, engine }`; never part of web readiness.
 */
export function createConvertServiceClient({
  config,
  fetch: fetchImpl = globalThis.fetch,
  logger,
  clock = Date.now,
  transferMarginMs = CONVERT_SERVICE_TRANSFER_MARGIN_MS,
  maxResponseBytes = MAX_CONVERT_RESPONSE_BYTES,
  healthTimeoutMs = CONVERT_SERVICE_HEALTH_TIMEOUT_MS,
} = {}) {
  if (
    config?.status !== "configured" ||
    typeof config.token !== "string" ||
    typeof fetchImpl !== "function"
  )
    throw new Error("The convert service client requires its configuration.");
  const base = config.url;
  const token = config.token;
  const log = (entry) =>
    logSafely(logger ?? (() => {}), {
      event: "convert-service-call",
      ...entry,
    });

  async function call(path, init, timeoutMs, signal) {
    const deadline = AbortSignal.timeout(timeoutMs);
    // The same signal also cuts the body read that follows.
    const combined = signal ? AbortSignal.any([deadline, signal]) : deadline;
    try {
      const response = await fetchImpl(`${base}${path}`, {
        ...init,
        redirect: "manual",
        signal: combined,
      });
      return { response, deadline };
    } catch (error) {
      throw transportError(error, deadline, signal);
    }
  }
  function transportError(error, deadline, signal) {
    if (error instanceof ConvertError) return error;
    if (signal?.aborted)
      return fail("convert-cancelled", 503, false, error, "cancelled");
    if (deadline.aborted) return fail("convert-timeout", 503, true, error);
    return fail("convert-unavailable", 503, true, error, "unreachable");
  }

  async function convert(file, { signal } = {}) {
    const request = convertRequestFor(file);
    const body = JSON.stringify(request);
    if (Buffer.byteLength(body) > MAX_CONVERT_REQUEST_BYTES)
      throw new ConvertError("invalid-request", 400);
    const started = clock();
    let status = 0;
    let outcome = "failed";
    try {
      const { response, deadline } = await call(
        "/v1/conversions",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Accept: "application/json",
            // DG-81: the current request's validated ID, for the service's logs.
            ...requestIdHeader(),
          },
          body,
        },
        request.deadlineMs + transferMarginMs,
        signal,
      );
      status = response.status;
      if (status !== 200) {
        // Read (bounded) the error body for its code only: its text is the service's, never
        // ours to echo.
        const text = await boundedText(response, 65536).catch(() => "");
        throw statusError(status, text);
      }
      let text;
      try {
        text = await boundedText(response, maxResponseBytes);
      } catch (error) {
        throw transportError(error, deadline, signal);
      }
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw malformed();
      }
      const result = checkedConvertAnswer(parsed, request);
      outcome = "ok";
      return result;
    } catch (error) {
      if (error instanceof ConvertError) outcome = error.code;
      throw error;
    } finally {
      log({
        jobId: request.jobId,
        mediaType: request.mediaType,
        bytes: Buffer.byteLength(request.contentBase64, "base64"),
        status,
        outcome,
        ms: Math.max(0, clock() - started),
      });
    }
  }

  async function health({ signal } = {}) {
    const { response } = await call(
      "/healthz",
      { method: "GET", headers: { Accept: "application/json" } },
      healthTimeoutMs,
      signal,
    );
    const text = await boundedText(response, 4096).catch(() => "");
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      /* checked below */
    }
    let engine;
    try {
      engine = engineOf(body?.engine);
    } catch {
      engine = null;
    }
    if (
      !isPlain(body) ||
      typeof body.ok !== "boolean" ||
      typeof body.ready !== "boolean" ||
      !engine
    )
      throw fail("convert-unavailable", 503, true, undefined, "wrong-endpoint");
    return Object.freeze({
      ok: response.status === 200 && body.ok,
      ready: response.status === 200 && body.ready,
      engine,
    });
  }

  return Object.freeze({ convert, health });
}

/**
 * The convert dependency every import feature uses: `{ status, configured, convert, health }`.
 * With a client (`status` `configured`) it delegates; otherwise `convert` and `health` reject
 * with `convertSetupError` (`config-invalid` for `invalid`, else `not-configured`), so every
 * import feature answers 503 `convert-unavailable`, not retryable, without the service.
 */
export function createConvertService({ status = "unconfigured", client } = {}) {
  const configured = status === "configured" && Boolean(client);
  const refuse = async () => {
    throw convertSetupError(
      status === "invalid" ? "config-invalid" : "not-configured",
    );
  };
  return Object.freeze({
    status: configured
      ? "configured"
      : status === "invalid"
        ? "invalid"
        : "unconfigured",
    configured,
    convert: configured
      ? (file, options) => client.convert(file, options)
      : refuse,
    health: configured ? (options) => client.health(options) : refuse,
  });
}
