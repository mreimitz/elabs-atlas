import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

/**
 * DG-226, owner decision 2026-11-06: the private render service. One warm headless Chromium,
 * one fresh browser context per job, reached only by the Atlas web server over the private
 * network. Implements "Service protocol v1" of the DG-226 shared interface:
 *
 * - `GET /healthz` (no auth): 200 `{ ok: true, ready: true, rendererVersion }` while the browser
 *   is up, 503 `{ ok: false, ready: false, rendererVersion }` while it is not.
 * - `POST /v1/jobs` (bearer token, JSON, at most 64 KiB): loads `origin + pageUrl` with the job's
 *   render grant attached to same-origin requests only, waits for the page's
 *   `documentElement.dataset.renderState`, and answers a PDF, per-page PNGs or the page's
 *   measured diagnostics.
 *
 * Isolation per job: a new browser context (no shared cookies, storage or cache), service
 * workers blocked, downloads refused, no permissions, dialogs dismissed, extra windows closed,
 * WebSockets closed, every request to another origin aborted (`data:` and `blob:` stay local),
 * same-origin requests other than GET/HEAD aborted (a render only reads). The context is closed
 * in `finally`, also on deadline, client disconnect and failure.
 *
 * The service never logs the grant, the page URL or page content; it logs jobId, kind, status,
 * milliseconds and the caller's `X-Request-Id` when that matches `REQUEST_ID_PATTERN` (DG-81; an
 * ID that does not match is dropped, never logged), and, per figure that could not show its
 * style, its id, style and a fixed reason word (DG-476, `figureStyleNotes`). It imports nothing from the Atlas server:
 * it is its own deployable.
 *
 * Errors answer `{ error: message, code, retryable }`:
 *
 * - 400 `invalid-request`, `unsupported-contract-version`, `invalid-json`,
 *   `invalid-content-type`, `origin-not-allowed`; 401 `unauthorized`; 404 `not-found`;
 *   405 `method-not-allowed`; 413 `body-too-large`.
 * - 422, faults of the page (not retryable): `page-load-failed` (navigation refused, aborted or
 *   not 2xx, a redirect off the origin included), `page-failed` (the page set `renderState`
 *   failed, or a `[data-render-page]` lacks a non-negative integer index, a `data-scene` or a
 *   known `data-render-kind`), `measure-unavailable` (no `window.__atlasRender.measure()`, it
 *   threw, or it returned no diagnostics array), `no-pages` (a PNG job found no
 *   `[data-render-page]`), `too-many-pages` (more than `MAX_PNG_PAGES`), `too-large` (the
 *   encoded answer would pass `MAX_ANSWER_BYTES`).
 * - Retryable: 429 `busy`, 500 `render-failed`, 503 `browser-unavailable`, 504 `render-timeout`.
 * - 499 `client-closed` is only logged: the caller has gone.
 */

export const SERVICE_CONTRACT_VERSION = 1;
export const SERVICE_NAME = "atlas-render";
export const MAX_BODY_BYTES = 64 * 1024;
export const DEFAULT_CONCURRENCY = 2;
export const DEFAULT_WIDTH = 960;
export const MIN_WIDTH = 320;
export const MAX_WIDTH = 1920;
export const DEFAULT_DEADLINE_MS = 60_000;
export const MIN_DEADLINE_MS = 1_000;
export const MAX_DEADLINE_MS = 120_000;
export const KEEP_ALIVE_MS = 65_000;
/** Pauses before each relaunch of a crashed browser; the last one repeats until it is up. */
export const RELAUNCH_DELAYS_MS = Object.freeze([
  500, 1_000, 2_000, 5_000, 10_000, 30_000,
]);
/**
 * Upper bound of `[data-render-page]` elements one PNG job draws: the job contract's
 * `MAX_RENDER_PAGES` (server/managed/render-jobs.mjs), copied because the service imports
 * nothing from the Atlas server.
 */
export const MAX_PNG_PAGES = 30;
/** Upper bound of the encoded payload of one answer (PDF, PNGs or diagnostics). */
export const MAX_ANSWER_BYTES = 48 * 1024 * 1024;
const RENDER_KINDS = new Set(["slide", "static-fallback", "placeholder"]);
/**
 * Chromium's launch arguments (the entry point and the tests use this list). Every request the
 * page may make is fetched by the service itself (`route.fetch`), so Chromium needs no network
 * of its own, and gets none: all its traffic, loopback included, goes to a proxy that does not
 * exist, and WebRTC may not send UDP outside that proxy. This closes the channels the request
 * filter never sees: speculation-rules prefetch and prerender, and STUN/ICE.
 * `--disable-dev-shm-usage`: containers give Chromium a small /dev/shm.
 */
export const CHROMIUM_ARGS = Object.freeze([
  "--proxy-server=http://127.0.0.1:9",
  "--proxy-bypass-list=<-loopback>",
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--disable-dev-shm-usage",
]);
export const GRANT_HEADER = "x-atlas-render-grant";
/**
 * The request ID the Atlas web server forwards as `X-Request-Id` (DG-81): its
 * `REQUEST_ID_PATTERN` (server/managed/request-id.mjs), copied because the service imports
 * nothing from the Atlas server; a test pins the two equal.
 */
export const REQUEST_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

/** The forwarded request ID when it matches the pattern, otherwise null (dropped). */
export function forwardedRequestId(value) {
  return typeof value === "string" && REQUEST_ID_PATTERN.test(value)
    ? value
    : null;
}
const MAX_GRANT_LENGTH = 8 * 1024;
const MAX_PAGE_URL_LENGTH = 2048;
const MAX_PAGE_ERROR_LENGTH = 200;

/**
 * DG-476 slice 2 (lead call 2026-12-19): a print page whose figure could not show its style
 * frame says so in `dataset.renderFigureNotes` (JSON: `[{ figure, style, reason }]`); the
 * service writes one log line per note, so it is known how often it happens. Only the known
 * words and an id-shaped figure pass; the rest of the page's text never reaches the log.
 */
const MAX_FIGURE_NOTES = 20;
const FIGURE_NOTE_STYLES = new Set(["dots", "pencil", "walls"]);
const FIGURE_NOTE_REASONS = new Set(["draw-failed", "over-50MB"]);
const FIGURE_NOTE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** The page's figure notes, kept only when every field is one the service knows. */
export function figureStyleNotes(raw) {
  if (typeof raw !== "string" || !raw || raw.length > 8192) return [];
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter(
      (note) =>
        note &&
        typeof note.figure === "string" &&
        FIGURE_NOTE_ID.test(note.figure) &&
        FIGURE_NOTE_STYLES.has(note.style) &&
        FIGURE_NOTE_REASONS.has(note.reason),
    )
    .slice(0, MAX_FIGURE_NOTES)
    .map(({ figure, style, reason }) => ({ figure, style, reason }));
}
const JOB_KINDS = new Set(["pdf", "png", "measure"]);
const JOB_KEYS = new Set([
  "contractVersion",
  "jobId",
  "kind",
  "origin",
  "pageUrl",
  "grant",
  "width",
  "deadlineMs",
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Visible ASCII only: the grant becomes a header value (no CR/LF, no spaces). */
const GRANT_CHARS = /^[\x21-\x7e]+$/;
/** A path-absolute reference with optional query and fragment, visible ASCII only. */
const PAGE_URL_CHARS = /^\/[\x21-\x7e]*$/;
/**
 * The bearer token: 32 to 512 visible ASCII characters, the rule the web server applies to
 * `ATLAS_RENDER_SERVICE_TOKEN` (server/managed/render-service-client.mjs), so a token one side
 * takes the other does not refuse.
 */
export const SERVICE_TOKEN = /^[\x21-\x7e]{32,512}$/;

export class RenderServiceError extends Error {
  constructor(status, code, message, { retryable = false } = {}) {
    super(message);
    this.name = "RenderServiceError";
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

const fail = (status, code, message, retryable = false) =>
  new RenderServiceError(status, code, message, { retryable });

/**
 * DG-226 F6 (owner decision 2026-11-24): plain `http:` is accepted only for a host that is
 * reachable inside a private network and nowhere else: a single-label name (a container
 * network alias such as compose's `render`), `localhost` and `*.localhost`, a name under the
 * private-use `.internal` top-level domain, a loopback or private IPv4 address (127/8, 10/8,
 * 172.16/12, 192.168/16), and IPv6 loopback or unique-local (fc00::/7). Every other address
 * must be `https:`, so the bearer token and the grants never cross a shared network in clear
 * text. `hostname` is a WHATWG `URL.hostname` (already lowercased, IP literals normalized).
 * The same rule lives in `server/managed/render-service-client.mjs` (the two images share no module);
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
 * Normalizes the allowed job origins (`https:` origins, or `http:` on a private in-network
 * host, `privateNetworkHost`). The list is a deployment setting: a stolen service token still
 * cannot point the browser at another host of the private network.
 */
export function parseAllowedOrigins(value) {
  const list = Array.isArray(value)
    ? value
    : String(value ?? "")
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean);
  if (list.length === 0)
    throw new Error("The render service needs at least one allowed origin.");
  return new Set(
    list.map((entry) => {
      const origin = canonicalOrigin(entry);
      if (!origin)
        throw new Error(
          `Allowed origin is not an http(s) origin without a path: ${entry}`,
        );
      if (!transportAllowed(origin))
        throw new Error(
          `Allowed origin must be https unless its host is private to the network: ${entry}`,
        );
      return origin;
    }),
  );
}

/** `entry` when it is exactly an http(s) origin (scheme, host, optional port), else null. */
function canonicalOrigin(entry) {
  if (typeof entry !== "string") return null;
  let url;
  try {
    url = new URL(entry);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  return url.origin === entry ? entry : null;
}

/**
 * Validates one job body (a closed object). Returns the job with defaults applied or throws a
 * 400 `invalid-request`. The message names the field, never its value.
 */
export function parseJob(body, allowedOrigins) {
  const bad = (field) =>
    fail(400, "invalid-request", `Invalid or missing field: ${field}.`);
  if (body === null || typeof body !== "object" || Array.isArray(body))
    throw bad("body");
  for (const key of Object.keys(body)) if (!JOB_KEYS.has(key)) throw bad(key);
  if (body.contractVersion !== SERVICE_CONTRACT_VERSION)
    throw fail(
      400,
      "unsupported-contract-version",
      `contractVersion must be ${SERVICE_CONTRACT_VERSION}.`,
    );
  if (typeof body.jobId !== "string" || !UUID.test(body.jobId))
    throw bad("jobId");
  if (!JOB_KINDS.has(body.kind)) throw bad("kind");
  const origin = canonicalOrigin(body.origin);
  if (!origin) throw bad("origin");
  if (!allowedOrigins.has(origin))
    throw fail(400, "origin-not-allowed", "The origin is not allowed.");
  const { pageUrl } = body;
  if (
    typeof pageUrl !== "string" ||
    pageUrl.length > MAX_PAGE_URL_LENGTH ||
    !PAGE_URL_CHARS.test(pageUrl) ||
    pageUrl.startsWith("//") ||
    pageUrl.includes("\\")
  )
    throw bad("pageUrl");
  let target;
  try {
    target = new URL(origin + pageUrl);
  } catch {
    throw bad("pageUrl");
  }
  if (target.origin !== origin) throw bad("pageUrl");
  const { grant } = body;
  if (
    typeof grant !== "string" ||
    grant.length > MAX_GRANT_LENGTH ||
    !GRANT_CHARS.test(grant)
  )
    throw bad("grant");
  const width = body.width ?? DEFAULT_WIDTH;
  if (!Number.isInteger(width) || width < MIN_WIDTH || width > MAX_WIDTH)
    throw bad("width");
  const deadlineMs = body.deadlineMs ?? DEFAULT_DEADLINE_MS;
  if (
    !Number.isInteger(deadlineMs) ||
    deadlineMs < MIN_DEADLINE_MS ||
    deadlineMs > MAX_DEADLINE_MS
  )
    throw bad("deadlineMs");
  return Object.freeze({
    jobId: body.jobId.toLowerCase(),
    kind: body.kind,
    origin,
    target: target.href,
    grant,
    width,
    deadlineMs,
  });
}

/** Constant-time bearer check: both sides hashed first, so length differences leak nothing. */
function bearerMatches(header, tokenDigest) {
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return false;
  const presented = createHash("sha256")
    .update(header.slice("Bearer ".length), "utf8")
    .digest();
  return timingSafeEqual(presented, tokenDigest);
}

/** Pixel size from a PNG's IHDR chunk. */
function pngSize(buffer) {
  if (buffer.length < 24 || buffer.readUInt32BE(12) !== 0x49484452)
    throw fail(500, "render-failed", "The screenshot is not a PNG.", true);
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

/** Number of page objects in a PDF (`/Type /Page`, not `/Pages`). */
export function pdfPageCount(buffer) {
  const text = buffer.toString("latin1");
  return (text.match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? []).length;
}

const defaultLogger = (entry) =>
  process.stdout.write(
    `${JSON.stringify({ time: new Date().toISOString(), service: SERVICE_NAME, ...entry })}\n`,
  );

/**
 * The service without its listener: `handle(req, res)` is the HTTP handler; `start()` launches
 * the browser; `close()` stops it. `launch` returns a Playwright `Browser` (injected so the
 * entry point and the tests choose the Playwright package).
 */
export function createRenderService({
  token,
  allowedOrigins,
  launch,
  concurrency = DEFAULT_CONCURRENCY,
  logger = defaultLogger,
  relaunchDelaysMs = RELAUNCH_DELAYS_MS,
  maxAnswerBytes = MAX_ANSWER_BYTES,
} = {}) {
  if (typeof token !== "string" || !SERVICE_TOKEN.test(token))
    throw new Error(
      "The render service token must be 32 to 512 visible ASCII characters.",
    );
  if (typeof launch !== "function")
    throw new Error("The render service needs a browser launcher.");
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8)
    throw new Error("Render concurrency must be an integer from 1 to 8.");
  const origins =
    allowedOrigins instanceof Set
      ? parseAllowedOrigins([...allowedOrigins])
      : parseAllowedOrigins(allowedOrigins);
  const tokenDigest = createHash("sha256").update(token, "utf8").digest();

  let browser = null;
  let browserVersion = null;
  let launching = null;
  let relaunchTimer = null;
  let relaunchAttempt = 0;
  let closed = false;
  let active = 0;

  const rendererVersion = () =>
    `${SERVICE_NAME}/${SERVICE_CONTRACT_VERSION} chromium/${browserVersion ?? "unknown"}`;
  const browserUp = () => Boolean(browser?.isConnected());

  async function launchBrowser() {
    if (closed || browserUp()) return;
    if (launching) return launching;
    launching = (async () => {
      try {
        const next = await launch();
        if (closed) {
          await next.close().catch(() => {});
          return;
        }
        browser = next;
        browserVersion = next.version();
        relaunchAttempt = 0;
        next.on("disconnected", () => {
          if (browser !== next) return;
          browser = null;
          logger({ event: "browser-disconnected" });
          scheduleRelaunch();
        });
        logger({ event: "browser-ready", rendererVersion: rendererVersion() });
      } catch (error) {
        logger({
          event: "browser-launch-failed",
          error: error?.name ?? "Error",
        });
        scheduleRelaunch();
      } finally {
        launching = null;
      }
    })();
    return launching;
  }

  function scheduleRelaunch() {
    if (closed || relaunchTimer) return;
    const delay =
      relaunchDelaysMs[Math.min(relaunchAttempt, relaunchDelaysMs.length - 1)];
    relaunchAttempt += 1;
    relaunchTimer = setTimeout(() => {
      relaunchTimer = null;
      void launchBrowser();
    }, delay);
    relaunchTimer.unref?.();
  }

  async function readBody(req) {
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES)
      throw fail(413, "body-too-large", "The request body exceeds 64 KiB.");
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES)
        throw fail(413, "body-too-large", "The request body exceeds 64 KiB.");
      chunks.push(chunk);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw fail(400, "invalid-json", "The request body is not JSON.");
    }
  }

  /** Runs one job in a fresh context; `signal` aborts it (client gone). */
  async function render(job, signal) {
    const current = browser;
    if (!current?.isConnected())
      throw fail(503, "browser-unavailable", "The browser is not up.", true);
    const startedAt = performance.now();
    const deadlineAt = Date.now() + job.deadlineMs;
    const remaining = () => Math.max(1, deadlineAt - Date.now());
    const timings = {};
    let context = null;
    let closing = null;
    let stopped = null;
    // One close promise: a second `context.close()` while the first runs returns early.
    const closeContext = () =>
      context ? (closing ??= context.close().catch(() => {})) : null;
    // Rejects once the job is stopped: a Playwright call that started on a context closing
    // under it (a client gone during setup) may not settle until its own timeout, so the job
    // never waits for one after a stop.
    let rejectStopped;
    const whenStopped = new Promise((_, reject) => {
      rejectStopped = reject;
    });
    whenStopped.catch(() => {});
    const stop = (reason) => {
      stopped ??= reason;
      rejectStopped(new Error("stopped"));
      void closeContext();
    };
    const timer = setTimeout(() => stop("deadline"), job.deadlineMs);
    const onAbort = () => stop("client");
    signal.addEventListener("abort", onAbort, { once: true });
    const work = async () => {
      context = await current.newContext({
        viewport: {
          width: job.width,
          height: Math.round((job.width * 9) / 16),
        },
        deviceScaleFactor: 1,
        serviceWorkers: "block",
        acceptDownloads: false,
        permissions: [],
        bypassCSP: false,
        javaScriptEnabled: true,
      });
      if (stopped) {
        await closeContext();
        throw new Error("stopped");
      }
      await context.route("**/*", (route) => {
        const request = route.request();
        let url;
        try {
          url = new URL(request.url());
        } catch {
          return route.abort("blockedbyclient");
        }
        if (url.protocol === "data:" || url.protocol === "blob:")
          return route.continue();
        if (url.origin !== job.origin) return route.abort("blockedbyclient");
        const method = request.method();
        if (method !== "GET" && method !== "HEAD")
          return route.abort("blockedbyclient");
        // The service fetches same-origin requests itself, redirects off: Chromium follows a
        // redirect of a continued request without asking the route again and would carry the
        // grant header to the redirect's target. A fulfilled 3xx makes the browser issue a new
        // request, which passes this filter like any other.
        return route
          .fetch({
            headers: { ...request.headers(), [GRANT_HEADER]: job.grant },
            maxRedirects: 0,
            timeout: remaining(),
          })
          .then(async (response) => {
            try {
              await route.fulfill({ response });
            } finally {
              await response.dispose().catch(() => {});
            }
          })
          .catch(() => route.abort("failed").catch(() => {}));
      });
      // Defence in depth: this Chromium build never opened a page's WebSocket in the tests
      // even without this line (the proxy arguments block it too), so no test exercises it.
      await context.routeWebSocket(/.*/, (ws) => ws.close());
      const page = await context.newPage();
      context.on("page", (extra) => {
        if (extra !== page) void extra.close().catch(() => {});
      });
      page.on("dialog", (dialog) => void dialog.dismiss().catch(() => {}));
      page.on("download", (download) => void download.cancel().catch(() => {}));

      let response;
      try {
        response = await page.goto(job.target, {
          waitUntil: "domcontentloaded",
          timeout: remaining(),
        });
      } catch (error) {
        // A navigation the filter aborted (for example a redirect off the origin) or that
        // the origin refused is a fault of the page, not of the service.
        if (stopped || error?.name === "TimeoutError" || !current.isConnected())
          throw error;
        throw fail(422, "page-load-failed", "The page did not load.");
      }
      timings.navigateMs = Math.round(performance.now() - startedAt);
      if (!response || !response.ok())
        throw fail(
          422,
          "page-load-failed",
          `The page answered ${response ? response.status() : "nothing"}.`,
        );
      const state = await page.waitForFunction(
        () => {
          const value = document.documentElement.dataset.renderState;
          return value === "ready" || value === "failed" ? value : null;
        },
        null,
        { timeout: remaining(), polling: 50 },
      );
      const renderState = await state.jsonValue();
      timings.readyMs = Math.round(performance.now() - startedAt);
      if (renderState === "failed") {
        const reported = await page.evaluate(
          () => document.documentElement.dataset.renderError ?? "",
        );
        const detail = String(reported)
          .replace(/[^\x20-\x7e]/g, "")
          .slice(0, MAX_PAGE_ERROR_LENGTH);
        throw fail(
          422,
          "page-failed",
          detail
            ? `The page reported: ${detail}`
            : "The page reported a failure.",
        );
      }
      const notes = figureStyleNotes(
        await page.evaluate(
          () => document.documentElement.dataset.renderFigureNotes ?? "",
        ),
      );
      for (const note of notes)
        logger({ event: "figure-style-note", jobId: job.jobId, ...note });
      const result = await produce(page, job, remaining);
      timings.renderMs = Math.round(
        performance.now() - startedAt - timings.readyMs,
      );
      timings.totalMs = Math.round(performance.now() - startedAt);
      return { ...result, timings };
    };
    try {
      const working = work();
      working.catch(() => {});
      return await Promise.race([working, whenStopped]);
    } catch (error) {
      if (stopped === "deadline" || error?.name === "TimeoutError")
        throw fail(504, "render-timeout", "The job passed its deadline.", true);
      if (stopped === "client")
        throw fail(499, "client-closed", "The client went away.");
      if (error instanceof RenderServiceError) throw error;
      if (!current.isConnected())
        throw fail(503, "browser-unavailable", "The browser went down.", true);
      throw fail(500, "render-failed", "The render failed.", true);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      await closeContext();
    }
  }

  function ensureAnswerSize(bytes) {
    if (bytes > maxAnswerBytes)
      throw fail(
        422,
        "too-large",
        `The answer would exceed ${maxAnswerBytes} bytes.`,
      );
  }

  async function produce(page, job, remaining) {
    if (job.kind === "pdf") {
      const pdf = await page.pdf({
        preferCSSPageSize: true,
        printBackground: true,
        tagged: true,
        outline: true,
      });
      // Check the encoded size before encoding, so an oversized PDF is never
      // copied a second time into memory.
      ensureAnswerSize(Math.ceil(pdf.length / 3) * 4);
      const pdfBase64 = pdf.toString("base64");
      return { pdfBase64, pageCount: pdfPageCount(pdf) };
    }
    if (job.kind === "measure") {
      const measured = await page.evaluate(async () => {
        const api = window.__atlasRender;
        if (!api || typeof api.measure !== "function") return { missing: true };
        try {
          return { value: await api.measure() };
        } catch {
          return { missing: true };
        }
      });
      if (
        measured.missing ||
        !measured.value ||
        !Array.isArray(measured.value.diagnostics)
      )
        throw fail(
          422,
          "measure-unavailable",
          "The page offers no window.__atlasRender.measure() with diagnostics.",
        );
      const { diagnostics } = measured.value;
      ensureAnswerSize(Buffer.byteLength(JSON.stringify(diagnostics)));
      return { diagnostics };
    }
    const elements = await page.$$("[data-render-page]");
    if (elements.length === 0)
      throw fail(
        422,
        "no-pages",
        "The page has no [data-render-page] element.",
      );
    if (elements.length > MAX_PNG_PAGES)
      throw fail(
        422,
        "too-many-pages",
        `The page has more than ${MAX_PNG_PAGES} render pages.`,
      );
    const pages = [];
    let answerBytes = 0;
    for (const element of elements) {
      const meta = await element.evaluate((node) => ({
        index: node.getAttribute("data-render-page"),
        scene: node.getAttribute("data-scene"),
        kind: node.getAttribute("data-render-kind"),
      }));
      const index = Number(meta.index);
      if (
        !meta.index ||
        !Number.isInteger(index) ||
        index < 0 ||
        !meta.scene ||
        !RENDER_KINDS.has(meta.kind)
      )
        throw fail(
          422,
          "page-failed",
          "A render page lacks a valid data-render-page, data-scene or data-render-kind.",
        );
      const png = await element.screenshot({
        type: "png",
        animations: "disabled",
        caret: "hide",
        timeout: remaining(),
      });
      const pngBase64 = png.toString("base64");
      answerBytes += pngBase64.length;
      ensureAnswerSize(answerBytes);
      pages.push({
        index,
        scene: meta.scene,
        kind: meta.kind,
        pngBase64,
        ...pngSize(png),
      });
    }
    return { pages };
  }

  function send(res, status, body) {
    if (res.headersSent || res.destroyed) return;
    const text = JSON.stringify(body);
    res.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "content-length": Buffer.byteLength(text),
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    res.end(text);
  }

  const sendError = (res, error) =>
    send(res, error.status, {
      error: error.message,
      code: error.code,
      retryable: error.retryable,
    });

  async function handleJob(req, res) {
    const startedAt = performance.now();
    const requestId = forwardedRequestId(req.headers["x-request-id"]);
    let jobId = null;
    let kind = null;
    let status = 500;
    let code = null;
    let counted = false;
    try {
      if (!bearerMatches(req.headers.authorization, tokenDigest))
        throw fail(401, "unauthorized", "A valid bearer token is required.");
      const type = String(req.headers["content-type"] ?? "")
        .split(";")[0]
        .trim()
        .toLowerCase();
      if (type !== "application/json")
        throw fail(400, "invalid-content-type", "Send application/json.");
      const job = parseJob(await readBody(req), origins);
      jobId = job.jobId;
      kind = job.kind;
      if (!browserUp())
        throw fail(503, "browser-unavailable", "The browser is not up.", true);
      if (active >= concurrency)
        throw fail(429, "busy", "The render service is busy.", true);
      active += 1;
      counted = true;
      const controller = new AbortController();
      const onClose = () => {
        if (!res.writableFinished) controller.abort();
      };
      res.on("close", onClose);
      try {
        const result = await render(job, controller.signal);
        status = 200;
        send(res, 200, {
          contractVersion: SERVICE_CONTRACT_VERSION,
          jobId: job.jobId,
          rendererVersion: rendererVersion(),
          ...result,
        });
      } finally {
        res.off("close", onClose);
      }
    } catch (error) {
      const known =
        error instanceof RenderServiceError
          ? error
          : fail(500, "render-failed", "The render failed.", true);
      status = known.status;
      code = known.code;
      sendError(res, known);
    } finally {
      if (counted) active -= 1;
      logger({
        event: "render-job",
        jobId,
        kind,
        status,
        ...(code ? { code } : {}),
        ...(requestId ? { requestId } : {}),
        ms: Math.round(performance.now() - startedAt),
      });
    }
  }

  function handle(req, res) {
    const path = (req.url ?? "").split("?")[0];
    if (path === "/healthz") {
      if (req.method !== "GET" && req.method !== "HEAD")
        return sendError(res, fail(405, "method-not-allowed", "Use GET."));
      const up = browserUp();
      return send(res, up ? 200 : 503, {
        ok: up,
        ready: up,
        rendererVersion: rendererVersion(),
      });
    }
    if (path === "/v1/jobs") {
      if (req.method !== "POST")
        return sendError(res, fail(405, "method-not-allowed", "Use POST."));
      void handleJob(req, res);
      return;
    }
    return sendError(res, fail(404, "not-found", "Unknown path."));
  }

  return Object.freeze({
    handle,
    start: launchBrowser,
    rendererVersion,
    /** Test and operations view: no job data. */
    status: () => ({
      ready: browserUp(),
      active,
      openContexts: browser?.isConnected() ? browser.contexts().length : 0,
    }),
    async close() {
      closed = true;
      if (relaunchTimer) clearTimeout(relaunchTimer);
      relaunchTimer = null;
      await launching;
      const current = browser;
      browser = null;
      if (current) await current.close().catch(() => {});
    },
  });
}

/**
 * Starts the service and its HTTP listener. Resolves once listening; the browser launches in
 * the background (healthz answers 503 until it is up). Pass `waitForBrowser: true` to wait.
 */
export async function startRenderServer({
  host = "127.0.0.1",
  port = 8090,
  waitForBrowser = false,
  ...options
} = {}) {
  const service = createRenderService(options);
  const server = createServer(service.handle);
  server.headersTimeout = 10_000;
  server.requestTimeout = MAX_DEADLINE_MS + 15_000;
  // Keep idle connections open longer than any client keeps them (undici: 4 s), so the
  // service never closes a socket the web server is about to reuse (ECONNRESET race).
  server.keepAliveTimeout = KEEP_ALIVE_MS;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const launched = service.start();
  if (waitForBrowser) await launched;
  const address = server.address();
  return {
    service,
    server,
    url: `http://${address.address.includes(":") ? `[${address.address}]` : address.address}:${address.port}`,
    async close() {
      await new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
      await service.close();
    },
  };
}
