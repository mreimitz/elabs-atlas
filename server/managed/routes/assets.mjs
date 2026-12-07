import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { json, logSafely } from "../http.mjs";
import { assetResponseHeaders } from "../asset-validation.mjs";
import { defineRoutes, MAX_UPLOAD_BODY_BYTES } from "./table.mjs";
import {
  UUID,
  domainError,
  invalid,
  parseQuery,
  writeError,
} from "./domain.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { readMultipartForm } from "./multipart.mjs";

/**
 * DG-139 step 5: document images. `uploadAsset` stages one image for the
 * next save of a Markdown document or (DG-536) a whiteboard; the three content routes return stored
 * image bytes to a reader of a revision, publication or proposal that links
 * them. DG-157: an upload also files the picture at the top of the
 * document's Media, named from the file part's file name. Bytes only ever
 * come from these authorized routes: there is no public
 * or signed URL, and the server never places image bytes (an SVG included)
 * into HTML.
 */

const anonymous = () =>
  new TransportError(
    401,
    "authentication-required",
    "Authentication is required.",
  );
const unavailable = () =>
  new TransportError(
    503,
    "service-unavailable",
    "Managed services are unavailable.",
  );

/** The validator's own refusal (400, 413 or 422), else the write mapping. */
export function uploadError(error) {
  if (error?.name === "StoreError" && error.code === "invalid-upload") {
    const { status, code, message } = error.upload;
    return new TransportError(status, code, message);
  }
  return writeError(error);
}

/**
 * POST /api/v1/documents/{documentId}/assets: `protectedWrite`'s order with
 * a multipart body. Session cookie (401), identity and the asset service
 * (503), exact Origin plus session-bound `X-CSRF-Token` (403), identity
 * recheck, canonical UUID and empty query (400), `Idempotency-Key` refused
 * (400), `If-Match` required (428), a read-only `asset.write` decision (404,
 * the body discarded unread), then the streamed body capped at the
 * route's limit (413) holding exactly `expectedRevisionId`, `contentType` and
 * `file` (else 400). 201 with the staged image and the document's ETag; a
 * full Media is 409 `media-full`.
 */
async function uploadAsset({
  req,
  res,
  params = {},
  dependencies,
  requestId,
  bodyLimit,
  logger,
}) {
  const cookies = managedCookies(req);
  if (!cookies.session) throw anonymous();
  const { identity, assets } = dependencies;
  if (
    typeof identity?.authenticate !== "function" ||
    typeof identity?.authenticateUnsafe !== "function" ||
    typeof assets?.upload !== "function" ||
    typeof assets?.authorizeUpload !== "function" ||
    !Number.isSafeInteger(bodyLimit)
  )
    throw unavailable();
  try {
    const actor = await identity.authenticateUnsafe({
      origin: singleHeader(req, "origin"),
      sessionToken: cookies.session,
      csrfToken: singleHeader(req, "x-csrf-token"),
    });
    for (const value of Object.values(params))
      if (!UUID.test(value)) throw invalid();
    parseQuery(req.url);
    if (singleHeader(req, "idempotency-key") !== undefined) throw invalid();
    const precondition = singleHeader(req, "if-match");
    if (precondition === undefined)
      throw writeError({ name: "StoreError", code: "precondition-required" });
    // Authorized before the body is read: a reader, a non-member and an
    // unknown document get the same 404 and their body is discarded unread.
    try {
      await assets.authorizeUpload({ actor, documentId: params.documentId });
    } catch (error) {
      req.on("error", () => {});
      req.resume();
      throw error;
    }
    const form = await readMultipartForm(req, {
      limit: bodyLimit,
      fields: ["expectedRevisionId", "contentType"],
      file: "file",
    });
    const auditRequestId = randomUUID();
    const result = await assets.upload({
      actor,
      documentId: params.documentId,
      expectedRevisionId: form.fields.expectedRevisionId,
      declaredType: form.fields.contentType,
      bytes: form.file,
      // DG-157: the file part's name names the picture in the Media.
      fileName: form.fileName,
      ifMatch: precondition,
      requestId: auditRequestId,
    });
    // A repeat on a whiteboard (DG-536) wrote no audit row.
    if (logger && !result.repeated)
      logSafely(logger, {
        event: "command-audited",
        requestId,
        auditRequestId,
      });
    res.setHeader("ETag", result.etag);
    json(req, res, 201, result.value);
  } catch (error) {
    const mapped = uploadError(error);
    if (publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
}

/**
 * GET of stored image bytes in one scope. Session (401), canonical UUIDs and
 * the scope's query (400: the revision scope takes one optional canonical
 * `revisionId`, the others none), then the service decides before it reads the bytes;
 * every refusal, an unknown id included, is the same 404. The image headers
 * (asset-validation.mjs) replace the JSON defaults: its own type and length,
 * `nosniff`, a sandboxing CSP, `no-store` and the content-hash ETag. No 304:
 * `If-None-Match` is ignored. DG-151: the bytes are streamed from the
 * service's `body`, one chunk at a time; past the person's concurrent read
 * limit the read waits, else 429 `capacity-exceeded`. A client that goes away
 * frees its slot, waiting or reading; a read failing mid-stream cuts the
 * response, whose length then falls short of its Content-Length.
 */
const revisionQuery = {
  revisionId(value) {
    if (!UUID.test(value)) throw invalid();
    return value;
  },
};

function assetContent(scopeOf, query = {}) {
  return async ({ req, res, params = {}, dependencies }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const { identity, assets } = dependencies;
    if (
      typeof identity?.authenticate !== "function" ||
      typeof assets?.content !== "function"
    )
      throw unavailable();
    let image;
    const gone = new AbortController();
    res.once("close", () => gone.abort());
    try {
      const actor = await identity.authenticate({
        sessionToken: cookies.session,
      });
      for (const value of Object.values(params))
        if (!UUID.test(value)) throw invalid();
      const values = parseQuery(req.url, query);
      image = await assets.content({
        actor,
        assetId: params.assetId,
        scope: scopeOf(params, values),
        signal: gone.signal,
      });
    } catch (error) {
      const mapped = domainError(error);
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
    res.once("close", image.release);
    res.writeHead(200, assetResponseHeaders(image));
    try {
      await pipeline(Readable.from(image.body), res);
    } catch {
      // The client went away or a chunk read failed: pipeline has destroyed
      // the response, which is cut short.
    } finally {
      image.release();
    }
  };
}

export const assetRoutes = defineRoutes([
  {
    name: "assets-upload",
    method: "POST",
    path: "/api/v1/documents/{documentId}/assets",
    upload: true,
    maxBodyBytes: MAX_UPLOAD_BODY_BYTES,
    handler: uploadAsset,
  },
  {
    name: "assets-content",
    method: "GET",
    path: "/api/v1/assets/{assetId}/content",
    handler: assetContent(
      (params, values) => ({ type: "revision", ...values }),
      revisionQuery,
    ),
  },
  {
    name: "publication-assets-content",
    method: "GET",
    path: "/api/v1/publications/{publicationId}/assets/{assetId}/content",
    handler: assetContent((params) => ({
      type: "publication",
      publicationId: params.publicationId,
    })),
  },
  {
    name: "proposal-assets-content",
    method: "GET",
    path: "/api/v1/proposals/{proposalId}/assets/{assetId}/content",
    handler: assetContent((params) => ({
      type: "proposal",
      proposalId: params.proposalId,
    })),
  },
]);
