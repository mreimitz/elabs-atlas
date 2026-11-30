import { logSafely } from "./http.mjs";
import {
  DEFAULT_RENDER_DEADLINE_MS,
  MAX_PNG_WIDTH,
  MAX_RENDER_PAGES,
  MIN_PNG_WIDTH,
  RenderJobError,
} from "./render-jobs.mjs";
import { canonicalOrigin } from "./render-grant.mjs";
import { requestIdHeader } from "./request-id.mjs";
import { withLimitReason } from "./store-errors.mjs";

/**
 * DG-226 render service client, protocol v1 (the shared interface of 2026-11-06; the service
 * implements the same text). The web server calls the private render service with a job and
 * its render grant (render-grant.mjs); the service loads `origin + pageUrl` in a fresh browser
 * context, attaching the grant to same-origin requests only, and answers PDF bytes, per-page
 * PNGs or measured diagnostics.
 *
 * - `GET /healthz` → `{ ok, ready, rendererVersion }` (no credential).
 * - `POST /v1/jobs` with `Authorization: Bearer <ATLAS_RENDER_SERVICE_TOKEN>` and a JSON body of
 *   at most 64 KiB: `{ contractVersion: 1, jobId, kind: "pdf"|"png"|"measure", origin, pageUrl,
 *   grant, width, deadlineMs }`.
 * - Errors `{ error, code, retryable }` with 400, 401, 404, 405, 413, 422, 429, 500, 503, 504.
 *
 * Every failure becomes a `RenderJobError` (code, HTTP status the job route answers, retryable):
 * unreachable, 503 or a redirect `render-unavailable` 503; 504 or our own deadline
 * `render-timeout` 503 (retryable); 429 `capacity-exceeded` (retryable); 422 `render-failed`
 * 422 (the page failed, not retryable), except 422 with code `no-pages` (`render-no-pages` 422:
 * the page drew nothing), `too-large` (`render-too-large` 422: the output passed the service's
 * size limit) or `too-many-pages` (`render-too-many-pages` 422: the page marked more PNG pages
 * than the service's cap), none retryable; a malformed answer (a PNG answer of more than
 * `MAX_RENDER_PAGES` pages included), 400 or 413 `render-failed` 500 (a defect, not
 * retryable); 401, 404 or 405 `render-unavailable` 503 (misconfigured token or service URL,
 * not retryable). DG-419: each `render-unavailable` carries a `reason` (render-reasons.mjs):
 * `unreachable` (no answer), `browser-unavailable` (503), `token-rejected` (401) or
 * `wrong-endpoint` (404, 405, a redirect, a health answer that is not the service's); a
 * cancelled call carries `cancelled`. A connection reset before any answer, on a kept-alive connection the
 * service closed as the request went out (`ECONNRESET`, `UND_ERR_SOCKET`), is sent once more
 * within the same deadline; a second reset is `render-unavailable` 503 (retryable).
 * Redirects are never followed: the bearer token and the grant go to the configured service
 * only. Neither the token nor the grant is ever logged; the log names the job, kind, status and
 * duration.
 */

export const RENDER_SERVICE_CONTRACT_VERSION = 1;
export const RENDER_SERVICE_KINDS = Object.freeze(["pdf", "png", "measure"]);
/** Largest request body the service accepts. */
export const MAX_RENDER_SERVICE_BODY_BYTES = 65536;
/** Largest answer read: 30 pages of base64 PNG or one PDF of them, with room to spare. */
export const MAX_RENDER_SERVICE_RESPONSE_BYTES = 64 * 1024 * 1024;
/** Time past the job deadline for the answer to arrive before the call is cut. */
export const RENDER_SERVICE_TRANSFER_MARGIN_MS = 15_000;
export const RENDER_SERVICE_HEALTH_TIMEOUT_MS = 2_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN = /^[\x21-\x7e]{32,512}$/;
/** The service refuses longer grants; render-grant.mjs never mints one. */
const GRANT = /^[A-Za-z0-9_-]{1,8192}$/;
const PAGE_URL = /^\/(?![/\\])[\x21-\x7e]{0,2047}$/;
/** Printable ASCII, no leading space ("atlas-render/1.0.0 chromium/130"). */
const RENDERER_VERSION = /^[\x21-\x7e][\x20-\x7e]{0,127}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const PAGE_KINDS = Object.freeze(["slide", "static-fallback", "placeholder"]);
const PDF_MAGIC = Buffer.from("%PDF-");
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const isPlain = (value) =>
  value !== null &&
  typeof value === "object" &&
  Object.getPrototypeOf(value) === Object.prototype;

/**
 * DG-226 F6 (owner decision 2026-11-24): plain `http:` is accepted only for a host that is
 * reachable inside a private network and nowhere else: a single-label name (a container
 * network alias such as compose's `render`), `localhost` and `*.localhost`, a name under the
 * private-use `.internal` top-level domain, a loopback or private IPv4 address (127/8, 10/8,
 * 172.16/12, 192.168/16), and IPv6 loopback or unique-local (fc00::/7). Every other address
 * must be `https:`, so the bearer token and the grants never cross a shared network in clear
 * text. `hostname` is a WHATWG `URL.hostname` (already lowercased, IP literals normalized).
 * The same rule lives in `services/render/service.mjs` (the two images share no module);
 * `scripts/tests/render-transport.test.mjs` holds them equal.
 */
export function privateNetworkHost(hostname) {
  if (typeof hostname !== "string") return false;
  const host = hostname
    .toLowerCase()
    .replace(/^\[(.*)\]$/, "$1")
    .replace(/\.$/, "");
  if (!host) return false;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".internal")
  )
    return true;
  if (host.includes(":"))
    return host === "::1" || /^f[cd][0-9a-f]{2}:/.test(host);
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 127 ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  return !host.includes(".");
}

/** True when `origin` (a canonical http(s) origin) is `https:`, or `http:` on a private host. */
export function transportAllowed(origin) {
  const url = new URL(origin);
  return (
    url.protocol === "https:" ||
    (url.protocol === "http:" && privateNetworkHost(url.hostname))
  );
}

/**
 * The validated service settings from `config.services.renderService` (`{ url, token }`), as
 * `{ status: "unconfigured" | "invalid" | "configured", url?, token? }`; never the values in
 * a status or error. A plain `http:` address on a host that is not private to the network
 * (`privateNetworkHost`) is invalid (DG-226 F6).
 */
export function renderServiceConfigFrom(input) {
  if (!input) return Object.freeze({ status: "unconfigured" });
  const url = canonicalOrigin(input.url);
  if (
    !url ||
    !transportAllowed(url) ||
    typeof input.token !== "string" ||
    !TOKEN.test(input.token)
  )
    return Object.freeze({ status: "invalid" });
  const config = { status: "configured", url };
  // Non-enumerable: the token never reaches a log or a serialized status.
  Object.defineProperty(config, "token", { value: input.token });
  return Object.freeze(config);
}

const fail = (code, status, retryable, cause, reason) =>
  new RenderJobError(code, status, {
    retryable,
    ...(cause ? { cause } : {}),
    ...(reason ? { reason } : {}),
  });
const malformed = () => fail("render-failed", 500, false);

/** Socket error codes of a connection the peer closed (Node `fetch` wraps them in `cause`). */
const RESET_CODES = new Set(["ECONNRESET", "UND_ERR_SOCKET"]);
/** True when `error` or one of its causes is a reset or closed socket. */
function socketReset(error) {
  for (let at = error, depth = 0; at && depth < 5; at = at.cause, depth += 1)
    if (RESET_CODES.has(at.code)) return true;
  return false;
}

/** The page failures the service names in a 422 body's `code`. */
const PAGE_FAILURES = Object.freeze({
  "no-pages": "render-no-pages",
  "too-large": "render-too-large",
  "too-many-pages": "render-too-many-pages",
});

/** The `code` of an error body, when it is one of PAGE_FAILURES; never echoes other text. */
function pageFailure(text) {
  try {
    const body = JSON.parse(text);
    if (isPlain(body) && Object.hasOwn(PAGE_FAILURES, body.code))
      return PAGE_FAILURES[body.code];
  } catch {
    // An unreadable body is a plain page failure.
  }
  return null;
}

function statusError(status, text = "") {
  // A wrong token or a URL that is not the render service: a retry cannot help.
  // DG-419: the reason names which, never the URL or the token.
  if (status === 401)
    return fail("render-unavailable", 503, false, undefined, "token-rejected");
  if (status === 404 || status === 405)
    return fail("render-unavailable", 503, false, undefined, "wrong-endpoint");
  if (status === 422)
    return fail(pageFailure(text) ?? "render-failed", 422, false);
  // DG-332: the renderer is busy, which waiting cures (an MCP tool answers
  // limit-reached); a manifest read past its budget (renderReadError) is not.
  if (status === 429)
    return withLimitReason(
      fail("capacity-exceeded", 429, true),
      "renderer-busy",
    );
  if (status === 503)
    return fail(
      "render-unavailable",
      503,
      true,
      undefined,
      "browser-unavailable",
    );
  if (status === 504) return fail("render-timeout", 503, true);
  if (status >= 300 && status < 400)
    return fail("render-unavailable", 503, false, undefined, "wrong-endpoint");
  if (status >= 500) return fail("render-failed", 500, true);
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

function decoded(text, magic) {
  if (typeof text !== "string" || !text.length || !BASE64.test(text))
    throw malformed();
  const bytes = Buffer.from(text, "base64");
  if (
    bytes.length < magic.length ||
    !bytes.subarray(0, magic.length).equals(magic)
  )
    throw malformed();
  return bytes;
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

/** The service's answer for `job`, checked against protocol v1; throws `render-failed` 500. */
function checkedResult(body, job) {
  if (
    !isPlain(body) ||
    body.contractVersion !== RENDER_SERVICE_CONTRACT_VERSION ||
    body.jobId !== job.jobId ||
    typeof body.rendererVersion !== "string" ||
    !RENDERER_VERSION.test(body.rendererVersion)
  )
    throw malformed();
  const base = {
    contractVersion: RENDER_SERVICE_CONTRACT_VERSION,
    jobId: job.jobId,
    kind: job.kind,
    rendererVersion: body.rendererVersion,
    timings: timingsOf(body.timings),
  };
  if (job.kind === "pdf") {
    if (
      !Number.isSafeInteger(body.pageCount) ||
      body.pageCount < 1 ||
      body.pageCount > 10_000
    )
      throw malformed();
    return Object.freeze({
      ...base,
      pdf: decoded(body.pdfBase64, PDF_MAGIC),
      pageCount: body.pageCount,
    });
  }
  if (job.kind === "png") {
    if (
      !Array.isArray(body.pages) ||
      body.pages.length < 1 ||
      body.pages.length > MAX_RENDER_PAGES
    )
      throw malformed();
    const pages = body.pages.map((page, position) => {
      if (
        !isPlain(page) ||
        page.index !== position ||
        typeof page.scene !== "string" ||
        page.scene.length > 600 ||
        !PAGE_KINDS.includes(page.kind) ||
        !Number.isSafeInteger(page.width) ||
        !Number.isSafeInteger(page.height) ||
        page.width < 1 ||
        page.height < 1 ||
        page.width > 16384 ||
        page.height > 16384
      )
        throw malformed();
      return Object.freeze({
        index: page.index,
        scene: page.scene,
        kind: page.kind,
        png: decoded(page.pngBase64, PNG_MAGIC),
        width: page.width,
        height: page.height,
      });
    });
    return Object.freeze({ ...base, pages: Object.freeze(pages) });
  }
  // `measure`: the job runner checks each diagnostic (render-jobs.mjs, L-201..L-203 only).
  if (!Array.isArray(body.diagnostics) || body.diagnostics.length > 10_000)
    throw malformed();
  return Object.freeze({ ...base, diagnostics: body.diagnostics });
}

function checkedJob(job) {
  const origin = canonicalOrigin(job?.origin);
  const deadlineMs = job?.deadlineMs ?? DEFAULT_RENDER_DEADLINE_MS;
  const width = job?.width ?? 960;
  if (
    !isPlain(job) ||
    !UUID.test(job.jobId ?? "") ||
    !RENDER_SERVICE_KINDS.includes(job.kind) ||
    !origin ||
    typeof job.pageUrl !== "string" ||
    !PAGE_URL.test(job.pageUrl) ||
    typeof job.grant !== "string" ||
    !GRANT.test(job.grant) ||
    !Number.isSafeInteger(width) ||
    width < MIN_PNG_WIDTH ||
    width > MAX_PNG_WIDTH ||
    !Number.isSafeInteger(deadlineMs) ||
    deadlineMs < 1000 ||
    deadlineMs > DEFAULT_RENDER_DEADLINE_MS
  )
    throw new RenderJobError("invalid-request", 400);
  return {
    contractVersion: RENDER_SERVICE_CONTRACT_VERSION,
    jobId: job.jobId,
    kind: job.kind,
    origin,
    pageUrl: job.pageUrl,
    grant: job.grant,
    width,
    deadlineMs,
  };
}

/**
 * `createRenderServiceClient({ config, fetch?, logger?, clock?, transferMarginMs?,
 * maxResponseBytes? })`, `config` from `renderServiceConfigFrom` (status `configured`).
 *
 * - `run(job, { signal }?)` → the checked result: `pdf` → `{ pdf: Buffer, pageCount }`,
 *   `png` → `{ pages: [{ index, scene, kind, png: Buffer, width, height }] }`, `measure` →
 *   `{ diagnostics }`, each with `contractVersion, jobId, kind, rendererVersion, timings`.
 *   The call is cut at `deadlineMs + transferMarginMs`; the caller's `signal` cuts it too
 *   (`render-cancelled` 503, not retryable).
 * - `health({ signal }?)` → `{ ok, ready, rendererVersion }`; never part of web readiness.
 */
export function createRenderServiceClient({
  config,
  fetch: fetchImpl = globalThis.fetch,
  logger,
  clock = Date.now,
  transferMarginMs = RENDER_SERVICE_TRANSFER_MARGIN_MS,
  maxResponseBytes = MAX_RENDER_SERVICE_RESPONSE_BYTES,
  healthTimeoutMs = RENDER_SERVICE_HEALTH_TIMEOUT_MS,
} = {}) {
  if (
    config?.status !== "configured" ||
    typeof config.token !== "string" ||
    typeof fetchImpl !== "function"
  )
    throw new Error("The render service client requires its configuration.");
  const base = config.url;
  const token = config.token;
  const log = (entry) =>
    logSafely(logger ?? (() => {}), { event: "render-service-call", ...entry });

  /**
   * fetch with our own deadline and the caller's signal; maps transport failures. A reset
   * socket before any answer is tried once more (`resend`), within the same deadline.
   */
  async function call(path, init, timeoutMs, signal, { resend = false } = {}) {
    const deadline = AbortSignal.timeout(timeoutMs);
    // The same signal also cuts the body read that follows.
    const combined = signal ? AbortSignal.any([deadline, signal]) : deadline;
    const send = () =>
      fetchImpl(`${base}${path}`, {
        ...init,
        redirect: "manual",
        signal: combined,
      });
    try {
      let response;
      try {
        response = await send();
      } catch (error) {
        if (!resend || combined.aborted || !socketReset(error)) throw error;
        response = await send();
      }
      return { response, deadline };
    } catch (error) {
      throw transportError(error, deadline, signal);
    }
  }
  function transportError(error, deadline, signal) {
    if (error instanceof RenderJobError) return error;
    if (signal?.aborted)
      return fail("render-cancelled", 503, false, error, "cancelled");
    if (deadline.aborted) return fail("render-timeout", 503, true, error);
    return fail("render-unavailable", 503, true, error, "unreachable");
  }

  async function run(job, { signal } = {}) {
    const request = checkedJob(job);
    const body = JSON.stringify(request);
    if (Buffer.byteLength(body) > MAX_RENDER_SERVICE_BODY_BYTES)
      throw new RenderJobError("invalid-request", 400);
    const started = clock();
    let status = 0;
    let outcome = "failed";
    try {
      const { response, deadline } = await call(
        "/v1/jobs",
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
        { resend: true },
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
      const result = checkedResult(parsed, request);
      outcome = "ok";
      return result;
    } catch (error) {
      if (error instanceof RenderJobError) outcome = error.code;
      throw error;
    } finally {
      log({
        jobId: request.jobId,
        kind: request.kind,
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
    if (
      !isPlain(body) ||
      typeof body.ok !== "boolean" ||
      typeof body.ready !== "boolean" ||
      typeof body.rendererVersion !== "string"
    )
      throw fail("render-unavailable", 503, true, undefined, "wrong-endpoint");
    return Object.freeze({
      ok: response.status === 200 && body.ok,
      ready: response.status === 200 && body.ready,
      rendererVersion: body.rendererVersion.slice(0, 128),
    });
  }

  return Object.freeze({ run, health });
}
