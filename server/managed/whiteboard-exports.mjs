import { createHash } from "node:crypto";
import { logSafely } from "./http.mjs";
import { RenderJobError } from "./render-jobs.mjs";
import { StoreError } from "./store-errors.mjs";
import {
  LINKED_RENDERS_PER_PERSON,
  THUMBNAIL_CACHE_TTL_MS,
  storyPdfFilename,
} from "./story-exports.mjs";
import { createWhiteboardExportSeal } from "./token-seal.mjs";
import { readScopeInput, resolveWhiteboardScope } from "./whiteboard-scope.mjs";
import {
  WHITEBOARD_EXPORT_MAX_PAGES,
  WHITEBOARD_EXPORT_SCALES,
  WHITEBOARD_EXPORT_THEMES,
  exportBox,
  exportPageToken,
  exportPngSize,
  holdsPlacedItem,
} from "../../src/spec/whiteboard-export.mjs";

/**
 * DG-542: scoped whiteboard export, drawn by the render service for both callers: the browser
 * (`POST /api/v1/documents/{id}/whiteboard-export`, routes/whiteboard-exports.mjs) downloads the
 * file; an AI client (the `whiteboard` tool's `render` and `export` verbs) gets a short-lived
 * private link to it.
 *
 * - `export({ actor, documentId, format, theme, scope | pages, scale, requestId, signal })` →
 *   `{ format, file, contentType, filename, revisionId, publicationId, scope | pages, width,
 *   height | pageCount, record }`. The board is read as the person (the head for an author,
 *   else the current publication: whiteboard-scope.mjs `version`) and that version is pinned:
 *   the page the service photographs (src/whiteboard/export/board-export-route.tsx) reads
 *   exactly it under the job's grant. A PNG is one scope (any `readScopeInput` scope) at
 *   `scale` (1, 2 or 3), its long side at most 8,192 px; a PDF is `pages`, an ordered list of
 *   `{ frame: id }` or `{ step: id }`, one A4 landscape page each, at most 30 (more is
 *   `too-many-pages`, "Choose at most 30 pages.", before anything is drawn). A scope or page
 *   naming nothing on the version is `target-missing`. Once drawn, the export record is written
 *   (export-records.mjs `recordWhiteboardExport`), deciding `export.create` again as the
 *   person: access lost during the job is `export-access-changed` and nothing is handed out.
 *   Once `signal` has aborted (an MCP call answered `timed-out`: call-scope.mjs) nothing more
 *   is done: no drawing is started, the one running is cut, and a finished one is not
 *   recorded; each is `render-cancelled` (reason `cancelled`). A record write already begun
 *   is not interrupted, but `link` then keeps no file and makes no link.
 * - `link(input)` → the same export, kept in memory for 5 minutes under the person, answered as
 *   `{ url, expiresAt, revisionId, publicationId, scope | pages, … }` without the file.
 * - `serve({ actor, documentId, token })` → `{ file, contentType, filename }` for
 *   `GET /api/v1/documents/{documentId}/whiteboard-export?token=`. It never draws: it reads the
 *   board version again as the person (a revision while the person still reads the board's
 *   head, a publication while it is the board's current one and readable) and answers the kept
 *   file. Every refusal is the same `not-found`; its reason goes only to the
 *   `whiteboard-export-link-refused` log entry.
 *
 * Placed content and the board's own pictures draw as neutral placeholders (as on the Story
 * handout); the grant reads no placed source. A board holding any answers `placed: true`.
 */
export const WHITEBOARD_EXPORT_LINK_PURPOSE = "whiteboard-export";
export const WHITEBOARD_EXPORT_LINK_VERSION = 1;
/** A link's and its kept file's life. */
export const WHITEBOARD_EXPORT_LINK_TTL_MS = THUMBNAIL_CACHE_TTL_MS;
/** The longest token accepted; a sealed link is about 400 characters. */
export const WHITEBOARD_EXPORT_TOKEN_MAX = 2048;
/** Kept files of everyone, and their bytes together; one person keeps at most 8. */
export const WHITEBOARD_EXPORTS_KEPT = 32;
export const WHITEBOARD_EXPORTS_BYTES = 96 * 1024 * 1024;
/** The longest page address the render service is sent. */
export const WHITEBOARD_EXPORT_URL_MAX = 2047;
/** The browser viewport the service draws in; the PNG is the picture's own size. */
const VIEWPORT_MIN = 320;
const VIEWPORT_MAX = 1920;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CLAIM_KEYS = ["v", "p", "sub", "d", "r", "pub", "f", "k", "exp"]
  .sort()
  .join();
/** A number as the page address carries it (use-hash.ts `readRect`). */
const ADDRESS_NUMBER = /^-?\d{1,15}(?:\.\d{1,15})?$/;
const FORMATS = Object.freeze(["png", "pdf"]);
const CONTENT_TYPES = Object.freeze({
  png: "image/png",
  pdf: "application/pdf",
});

const invalid = () => new RenderJobError("invalid-request", 400);
const tooManyPages = () => new RenderJobError("too-many-pages", 422);
const targetMissing = () => new RenderJobError("target-missing", 422);
/** Refuses once the caller's `signal` aborted, as the render service client does. */
function stopIfCancelled(signal) {
  if (signal?.aborted)
    throw new RenderJobError("render-cancelled", 503, { reason: "cancelled" });
}

/** The origin-relative path of one link. */
export const whiteboardExportLinkPath = (documentId, token) =>
  `/api/v1/documents/${documentId}/whiteboard-export?token=${token}`;

const addressNumber = (value) => {
  const text = String(value + 0);
  if (!ADDRESS_NUMBER.test(text)) throw targetMissing();
  return text;
};

/**
 * The page the render service draws one export from (board-export-route.tsx; use-hash.ts
 * `board-export` route): the version, the theme, then a PNG's box and pixel size or a PDF's
 * page tokens. Null when it would pass WHITEBOARD_EXPORT_URL_MAX.
 */
export function boardExportPageUrl(
  documentId,
  { revisionId, publicationId, theme, png, pages },
) {
  const version =
    revisionId === undefined || revisionId === null
      ? `publication=${publicationId}`
      : `revision=${revisionId}`;
  const what = png
    ? `png=${["x", "y", "w", "h"].map((key) => addressNumber(png.box[key])).join(",")}&size=${png.width}x${png.height}`
    : `pdf=${pages.join(",")}`;
  const url = `/#board-export/${documentId}&${version}&theme=${theme}&${what}`;
  return url.length > WHITEBOARD_EXPORT_URL_MAX ? null : url;
}

/** `{ frame: id }` or `{ step: id }` as a page; anything else is refused. */
function pageInput(page) {
  if (
    page === null ||
    typeof page !== "object" ||
    Array.isArray(page) ||
    Object.keys(page).length !== 1
  )
    throw invalid();
  const [type] = Object.keys(page);
  if ((type !== "frame" && type !== "step") || typeof page[type] !== "string")
    throw invalid();
  return { type, id: page[type] };
}

/** The checked input of one export, before any read. */
export function whiteboardExportInput({ format, theme, scope, scale, pages }) {
  if (!FORMATS.includes(format) || !WHITEBOARD_EXPORT_THEMES.includes(theme))
    throw invalid();
  if (format === "png") {
    if (pages !== undefined || !WHITEBOARD_EXPORT_SCALES.includes(scale))
      throw invalid();
    let wanted;
    try {
      wanted = readScopeInput(scope);
    } catch {
      throw invalid();
    }
    return { format, theme, scale, scope: wanted };
  }
  if (scope !== undefined || scale !== undefined || !Array.isArray(pages))
    throw invalid();
  if (pages.length > WHITEBOARD_EXPORT_MAX_PAGES) throw tooManyPages();
  if (pages.length === 0) throw invalid();
  return { format, theme, pages: pages.map(pageInput) };
}

/** A store refusal's code; the read services refuse with their StoreError subclass. */
const storeCode = (error) =>
  error?.name === "StoreError" || error?.name === "ManagedReadError"
    ? error.code
    : undefined;

export function createWhiteboardExports({
  exports,
  scopes,
  records,
  reads,
  proposals,
  keys,
  tenantId,
  origin,
  logger,
  clock = Date.now,
  keptEntries = WHITEBOARD_EXPORTS_KEPT,
  keptBytes = WHITEBOARD_EXPORTS_BYTES,
} = {}) {
  if (typeof exports?.whiteboard !== "function")
    throw new Error("Whiteboard exports require the export service.");
  if (typeof scopes?.version !== "function")
    throw new Error("Whiteboard exports require the whiteboard scopes.");
  if (typeof records?.recordWhiteboardExport !== "function")
    throw new Error("Whiteboard exports require the export records.");
  const linked =
    keys !== undefined &&
    typeof tenantId === "string" &&
    UUID.test(tenantId.toLowerCase());
  const seal = linked ? createWhiteboardExportSeal(keys) : null;
  const base = typeof origin === "string" && origin ? origin : "";
  const log = (entry) => logSafely(logger ?? (() => {}), entry);

  /** key → { file, format, filename, person, expiresAt }, oldest first. */
  const kept = new Map();
  let bytes = 0;

  function drop(key) {
    const entry = kept.get(key);
    if (!entry) return;
    kept.delete(key);
    bytes -= entry.file.length;
  }
  function lookup(key) {
    const entry = kept.get(key);
    if (entry && entry.expiresAt <= clock()) drop(key);
    return kept.get(key);
  }
  /** Keeps `item` for the link's life; undefined when it is too large. */
  function keep(key, person, item) {
    drop(key);
    if (item.file.length > keptBytes) return undefined;
    const now = clock();
    const entry = {
      ...item,
      person,
      expiresAt: now + WHITEBOARD_EXPORT_LINK_TTL_MS,
    };
    kept.set(key, entry);
    bytes += item.file.length;
    let own = 0;
    for (const [other, value] of [...kept].reverse())
      if (
        value.expiresAt <= now ||
        (value.person === person && ++own > LINKED_RENDERS_PER_PERSON)
      )
        drop(other);
    while (kept.size > keptEntries || bytes > keptBytes)
      drop(kept.keys().next().value);
    return entry;
  }

  function refuse(reason) {
    log({ event: "whiteboard-export-link-refused", reason });
    return new RenderJobError("not-found", 404);
  }
  const person = (actor) => ({
    tenantId,
    objectId: typeof actor?.objectId === "string" ? actor.objectId : "",
  });

  async function draw({
    actor,
    documentId,
    format,
    theme,
    scope,
    scale,
    pages,
    requestId,
    signal,
  }) {
    if (exports.configured !== true)
      throw new RenderJobError("render-unavailable", 503, {
        reason: "not-configured",
      });
    const wanted = whiteboardExportInput({
      format,
      theme,
      scope,
      scale,
      pages,
    });
    if (typeof documentId !== "string" || !UUID.test(documentId.toLowerCase()))
      throw new StoreError("not-found");
    const id = documentId.toLowerCase();
    const version = await scopes.version({ actor, documentId: id });
    const pinned =
      version.publicationId === null
        ? { revisionId: String(version.revisionId).toLowerCase() }
        : { publicationId: String(version.publicationId).toLowerCase() };
    let pageUrl, size, answer;
    if (wanted.format === "png") {
      const found = resolveWhiteboardScope(version.board, wanted.scope);
      if (!found.ok || !found.box) throw targetMissing();
      const box = exportBox(found.box);
      size = exportPngSize(box, wanted.scale);
      pageUrl = boardExportPageUrl(id, {
        ...pinned,
        theme: wanted.theme,
        png: { box, ...size },
      });
      answer = { scope: { ...wanted.scope }, scale: wanted.scale, box };
    } else {
      const tokens = wanted.pages.map((page) =>
        exportPageToken(version.board, page),
      );
      if (tokens.includes(null)) throw targetMissing();
      pageUrl = boardExportPageUrl(id, {
        ...pinned,
        theme: wanted.theme,
        pages: tokens,
      });
      answer = {
        pages: wanted.pages.map((page) => ({ [page.type]: page.id })),
      };
    }
    if (pageUrl === null) throw invalid();
    stopIfCancelled(signal);
    const drawn = await exports.whiteboard({
      actor,
      documentId: id,
      ...pinned,
      kind: wanted.format,
      width:
        wanted.format === "png"
          ? Math.min(VIEWPORT_MAX, Math.max(VIEWPORT_MIN, size.width))
          : undefined,
      pageUrl,
      ...(signal ? { signal } : {}),
    });
    // The page drew exactly what was asked, or nothing is handed out.
    if (
      wanted.format === "png"
        ? drawn.width !== size.width || drawn.height !== size.height
        : drawn.pageCount !== wanted.pages.length
    )
      throw new RenderJobError("render-failed", 500);
    // A drawing may finish although it was cut: nobody gets it, so it is not recorded.
    stopIfCancelled(signal);
    const record = await records.recordWhiteboardExport({
      actor,
      documentId: id,
      revisionId: pinned.revisionId,
      publicationId: pinned.publicationId,
      format: wanted.format,
      requestId,
    });
    const file = wanted.format === "png" ? drawn.png : drawn.pdf;
    const filename = storyPdfFilename(version.title).replace(
      /\.pdf$/,
      `.${wanted.format}`,
    );
    return {
      format: wanted.format,
      file,
      contentType: CONTENT_TYPES[wanted.format],
      filename:
        filename === `story.${wanted.format}`
          ? `whiteboard.${wanted.format}`
          : filename,
      revisionId: String(version.revisionId).toLowerCase(),
      publicationId: pinned.publicationId ?? null,
      ...answer,
      ...(wanted.format === "png"
        ? { width: drawn.width, height: drawn.height }
        : { pageCount: drawn.pageCount }),
      ...(holdsPlacedItem(version.board) ? { placed: true } : {}),
      record,
    };
  }

  /** The claims of `token` for `actor`, or the reason they are refused. */
  function opened(actor, token) {
    if (
      typeof token !== "string" ||
      token.length < 1 ||
      token.length > WHITEBOARD_EXPORT_TOKEN_MAX
    )
      return { reason: "malformed" };
    const text = seal.open({ ...person(actor), sealed: token });
    if (text === null) return { reason: "unopened" };
    let claims;
    try {
      claims = JSON.parse(text);
    } catch {
      return { reason: "invalid-claims" };
    }
    if (
      claims === null ||
      typeof claims !== "object" ||
      Object.keys(claims).sort().join() !== CLAIM_KEYS
    )
      return { reason: "invalid-claims" };
    if (claims.p !== WHITEBOARD_EXPORT_LINK_PURPOSE)
      return { reason: "purpose" };
    if (claims.v !== WHITEBOARD_EXPORT_LINK_VERSION)
      return { reason: "version" };
    if (
      !UUID.test(claims.d) ||
      (claims.r === null) === (claims.pub === null) ||
      !UUID.test(claims.r ?? claims.pub) ||
      !FORMATS.includes(claims.f) ||
      typeof claims.k !== "string" ||
      !Number.isSafeInteger(claims.exp)
    )
      return { reason: "invalid-claims" };
    if (typeof actor?.id !== "string" || claims.sub !== actor.id)
      return { reason: "other-person" };
    if (clock() >= claims.exp) return { reason: "expired" };
    return { claims };
  }

  /** The board's version of `claims` read again as the person; throws the refusal. */
  async function readAgain(actor, { d: documentId, r: revisionId, pub }) {
    try {
      if (revisionId !== null) {
        const found = await reads.getDocument({ actor, documentId });
        if (found?.value?.kind !== "whiteboard")
          throw refuse("not-a-whiteboard");
        await reads.getRevision({ actor, documentId, revisionId });
        return;
      }
      if (typeof proposals?.getPublishedDocument !== "function")
        throw refuse("read-refused");
      const published = await proposals.getPublishedDocument({
        actor,
        documentId,
      });
      if (published?.document?.kind !== "whiteboard")
        throw refuse("not-a-whiteboard");
      if (String(published.publication?.id).toLowerCase() !== pub)
        throw refuse("other-publication");
    } catch (error) {
      if (["not-found", "invalid-input"].includes(storeCode(error)))
        throw refuse("read-refused");
      throw error;
    }
  }

  async function exportOnce(input = {}) {
    const started = clock();
    let outcome = "failed";
    try {
      const result = await draw(input);
      outcome = "ok";
      return result;
    } catch (error) {
      outcome = error?.code ?? "failed";
      throw error;
    } finally {
      log({
        event: "whiteboard-export",
        format: FORMATS.includes(input.format) ? input.format : "invalid",
        outcome,
        ms: Math.max(0, clock() - started),
      });
    }
  }

  return Object.freeze({
    get configured() {
      return exports.configured === true;
    },
    /** Whether links can be made (the MCP verbs); the browser download needs none. */
    linked,

    export: exportOnce,

    async link(input = {}) {
      const { actor } = input;
      if (!linked)
        throw new RenderJobError("render-unavailable", 503, {
          reason: "not-configured",
        });
      if (typeof actor?.id !== "string" || typeof actor.objectId !== "string")
        throw invalid();
      // The content type follows from the format the kept entry carries.
      const {
        file,
        contentType: _type,
        filename,
        record,
        ...rest
      } = await exportOnce(input);
      // Cancelled while the record was written: nobody gets a link, so no file is kept.
      stopIfCancelled(input.signal);
      const key = createHash("sha256")
        .update(JSON.stringify([actor.id, record.id]))
        .digest("hex");
      const entry = keep(key, actor.id, {
        file,
        format: rest.format,
        filename,
      });
      const answer = { ...rest, recordId: record.id };
      if (!entry) return { ...answer, url: null, expiresAt: null };
      const token = seal.seal({
        ...person(actor),
        claims: JSON.stringify({
          v: WHITEBOARD_EXPORT_LINK_VERSION,
          p: WHITEBOARD_EXPORT_LINK_PURPOSE,
          sub: actor.id,
          d: record.documentId,
          r: rest.publicationId === null ? rest.revisionId : null,
          pub: rest.publicationId,
          f: rest.format,
          k: key,
          exp: entry.expiresAt,
        }),
      });
      return {
        ...answer,
        url: `${base}${whiteboardExportLinkPath(record.documentId, token)}`,
        expiresAt: new Date(entry.expiresAt).toISOString(),
      };
    },

    async serve({ actor, documentId, token } = {}) {
      if (!linked) throw refuse("unlinked");
      const { claims, reason } = opened(actor, token);
      if (!claims) throw refuse(reason);
      if (
        typeof documentId !== "string" ||
        documentId.toLowerCase() !== claims.d
      )
        throw refuse("other-board");
      await readAgain(actor, claims);
      const entry = lookup(claims.k);
      if (!entry || entry.format !== claims.f) throw refuse("not-kept");
      return {
        file: entry.file,
        contentType: CONTENT_TYPES[entry.format],
        filename: entry.filename,
      };
    },
  });
}
