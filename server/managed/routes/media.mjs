import { randomUUID } from "node:crypto";
import { json, logSafely } from "../http.mjs";
import { ImageFetchError } from "../image-fetch.mjs";
import { MAX_LINK_URL_LENGTH } from "../link-info.mjs";
import { defineRoutes, MAX_UPLOAD_BODY_BYTES } from "./table.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import { readMultipartForm } from "./multipart.mjs";
import {
  UUID,
  domainError,
  invalid,
  parseQuery,
  protectedDelete,
  writeError,
} from "./domain.mjs";

/**
 * DG-157: a Markdown document's Media folder over HTTP, contract operations
 * `listMedia`, `uploadMedia`, `importMediaFromLink` (DG-536),
 * `updateMediaItem`, `deleteMediaItem`,
 * `createMediaFolder`, `updateMediaFolder` and `deleteMediaFolder`
 * (schema/managed-api.v1.json; docs/managed-platform-contract.md, Document
 * Media). Mounted from `routes/index.mjs` over `dependencies.media`; while
 * the composition provides no Media services every route answers 503 after
 * the session check. Nothing here evaluates policy: the services decide
 * `document.read` (list), `asset.write` (upload) and `document.write`
 * (folder and item writes) in their own transactions.
 *
 * The service interface, which `mediaAdapter` checks is complete:
 *
 * @typedef {object} MediaFolder Schema `MediaFolder`.
 * @property {string} id
 * @property {string | null} parentId Null for a folder at the Media top level.
 * @property {string} name `MediaName`: 1 to 100 characters.
 * @property {string} createdAt ISO date-time.
 * @property {string} etag `aggregateEtag({tenantId, kind: "media-folder", id, version})`.
 *
 * @typedef {object} MediaItem Schema `MediaItem`.
 * @property {string} id
 * @property {string | null} folderId Null for a picture at the Media top level.
 * @property {string} name `MediaName`.
 * @property {"picture"} kind
 * @property {string} assetId The `asset:<assetId>` the document text uses.
 * @property {"image/png" | "image/jpeg" | "image/webp" | "image/svg+xml"} contentType
 * @property {number} byteLength
 * @property {string} contentHash `sha256:` and 64 lowercase hexadecimal digits.
 * @property {string} createdAt ISO date-time.
 * @property {{id: string, displayName: string}} createdBy `SubjectDisplay` of the uploader.
 * @property {boolean} linkedInHead For a writer, whether the document's head
 *   revision links the picture; always `true` for anyone else, who is shown
 *   only the pictures the current publication's revision links.
 * @property {string} etag `aggregateEtag({tenantId, kind: "media-item", id, version})`.
 *
 * @typedef {object} MediaListing Schema `MediaListing`.
 * @property {string} documentId
 * @property {boolean} canWrite Whether the caller may change this Media now
 *   (`document.write` and a full session).
 * @property {{maxPictureBytes: number, maxItems: number, maxFolders: number, maxDepth: number}} limits
 * @property {MediaFolder[]} folders For a writer every folder of the document's
 *   Media, for anyone else the folders on the path to a shown picture.
 * @property {MediaItem[]} items For a writer every picture of the document's
 *   Media, for anyone else those the current publication's revision links.
 *
 * Every method throws `StoreError` codes, mapped by `mediaError` (else as
 * `writeError`/`domainError`): `authentication-required` 401; `not-found`
 * 404 for an unknown, trashed or unreadable document, a caller without the
 * method's permission (a reader's write included), and a folder or item that
 * is unknown or belongs to another document; `invalid-input` 400 (a request
 * that fails its schema, a malformed `If-Match`, a document whose kind owns
 * no pictures: only `doc` and `whiteboard` do); `precondition-failed` 412 (stale `If-Match`); `conflict` or
 * `stale-base` 409 (a concurrent change; retry); `capacity-exceeded` 429.
 * An `IdentityError` (for example `session-read-only` during
 * directory-outage grace, before anything is written) passes through.
 * Anything else, `forbidden` included, fails closed as 503.
 *
 * @typedef {object} MediaServices
 * @property {(input: {actor: object, documentId: string}) => Promise<{value: MediaListing}>} list
 *   `document.read` on the document directly (a reader who reads only a
 *   publication gets 404). Folders and items in a stable order (folders by
 *   parent then name, items by folder then name, ignoring case).
 * @property {(input: {actor: object, documentId: string}) => Promise<void>} authorizeUpload
 *   The upload's read-only `asset.write` decision before the body is read.
 * @property {(input: {actor: object, documentId: string, folderId: string | null, name: string, contentType: string, bytes: Buffer, requestId: string}) => Promise<{value: MediaItem, etag: string, repeated?: true}>} upload
 *   Validates the picture first (`invalid-upload` carrying the validator's
 *   `{status, code, message}` in `error.upload`: 400, 413 or 422), then in
 *   one transaction repeats `asset.write`, reads the head and locks the
 *   document `FOR SHARE`, checks `folderId` (404), files the picture under
 *   `name` (a taken name gets " (2)", " (3)", ... and is never refused) and
 *   audits. `media-full` (`error.limit: "items"`) past the item cap. DG-536:
 *   bytes a whiteboard's Media already holds answer that picture with
 *   `repeated: true`; nothing is stored, filed or audited.
 * @property {(input: {actor: object, documentId: string, input: object, requestId: string}) => Promise<{value: MediaFolder, etag: string}>} createFolder
 *   `input` is the raw JSON body (`CreateMediaFolder`, `{name, parentId}`).
 *   `media-name-taken`; `media-full` with `error.limit` `"folders"` or
 *   `"depth"`.
 * @property {(input: {actor: object, documentId: string, folderId: string, input: object, ifMatch: string, requestId: string}) => Promise<{value: MediaFolder, etag: string}>} updateFolder
 *   `input` is `UpdateMediaFolder` (`{name?, parentId?}`, at least one).
 *   `media-name-taken`; `media-move-invalid` with `error.reason` `"cycle"`
 *   or `"depth"`.
 * @property {(input: {actor: object, documentId: string, folderId: string, ifMatch: string, requestId: string}) => Promise<void>} deleteFolder
 *   `folder-not-empty` while the folder holds a folder or a picture.
 * @property {(input: {actor: object, documentId: string, itemId: string, input: object, ifMatch: string, requestId: string}) => Promise<{value: MediaItem, etag: string}>} updateItem
 *   `input` is `UpdateMediaItem` (`{name?, folderId?}`, at least one).
 *   `media-name-taken`.
 * @property {(input: {actor: object, documentId: string, itemId: string, ifMatch: string, requestId: string}) => Promise<void>} deleteItem
 *   `media-in-use` while the head revision links the picture.
 *
 * `requestId` is a fresh server-generated audit request ID, never the
 * client's `X-Request-Id`; `ifMatch` is the raw header, whose format
 * (`preconditions.validateIfMatch`) and freshness the service checks.
 */

/** Media JSON bodies: a name of at most 100 characters and one UUID. */
export const MEDIA_BODY_BYTES = 16 * 1024;

/** An upload's text fields: a MediaName is 100 code points of up to 4 UTF-8 bytes. */
const MEDIA_NAME_BYTES = 400;

export const MEDIA_SERVICE_METHODS = Object.freeze([
  "list",
  "authorizeUpload",
  "upload",
  "createFolder",
  "updateFolder",
  "deleteFolder",
  "updateItem",
  "deleteItem",
]);

/**
 * The composition's seam: Media services with every method of the interface
 * above, frozen. An incomplete service fails composition.
 */
export function mediaAdapter(media) {
  if (
    !media ||
    MEDIA_SERVICE_METHODS.some((name) => typeof media[name] !== "function")
  )
    throw new Error("Media routes require complete Media services.");
  return Object.freeze(
    Object.fromEntries(
      MEDIA_SERVICE_METHODS.map((name) => [
        name,
        (input) => media[name](input),
      ]),
    ),
  );
}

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

/**
 * DG-536: a refused download of `importMediaFromLink`'s address. `link-not-public`
 * is decided from an address as it is written; a name that resolves to a private
 * address answers like one that does not resolve, so nobody learns which internal
 * names exist.
 */
const LINK_FAILURES = Object.freeze({
  disallowed: [400, "link-not-public", "This link is not a public image link."],
  unreachable: [
    422,
    "link-unreachable",
    "The image could not be fetched. Try again.",
  ],
  "not-image": [
    422,
    "validation-failed",
    "This file type is not supported. Use PNG, JPEG, WebP or SVG.",
  ],
  "too-large": [413, "request-too-large", "The image is larger than 12 MB."],
  "rate-limited": [
    429,
    "capacity-exceeded",
    "Too many imports. Wait a minute and try again.",
  ],
  busy: [
    429,
    "capacity-exceeded",
    "Too many imports. Wait a minute and try again.",
  ],
});

/**
 * Media command failures: a refused download (`LINK_FAILURES`), the picture
 * validator's own refusal (400, 413 or
 * 422), a non-empty folder as the workspace folder delete answers it (409
 * `conflict`, "The folder is not empty."), then `writeError`, which maps the
 * Media codes `media-in-use`, `media-name-taken`, `media-full` and
 * `media-move-invalid`.
 */
export function mediaError(error) {
  if (error instanceof ImageFetchError)
    return new TransportError(
      ...(LINK_FAILURES[error.code] ?? LINK_FAILURES.unreachable),
    );
  if (error?.name === "StoreError" && error.code === "invalid-upload") {
    const { status, code, message } = error.upload ?? {};
    if ([400, 413, 422].includes(status) && code && message)
      return new TransportError(status, code, message);
  }
  if (error?.name === "StoreError" && error.code === "folder-not-empty")
    return new TransportError(409, "conflict", "The folder is not empty.");
  return writeError(error);
}

const clearOn401 = (res, mapped) => {
  if (publicError(mapped).status === 401)
    res.setHeader("Set-Cookie", clearedSessionCookies());
  return mapped;
};

/** Exact Origin plus session-bound CSRF, then the identity recheck. */
async function unsafeActor(req, identity, session) {
  return identity.authenticateUnsafe({
    origin: singleHeader(req, "origin"),
    sessionToken: session,
    csrfToken: singleHeader(req, "x-csrf-token"),
  });
}

function canonical(params, url) {
  for (const value of Object.values(params))
    if (!UUID.test(value)) throw invalid();
  parseQuery(url);
}

/**
 * GET .../media (listMedia): session (401), the service (503), identity
 * recheck, canonical UUID and an empty query (400), then the service's
 * `document.read`. 200 MediaListing; no response ETag (each row has its
 * own `etag`). No CSRF: a read.
 */
async function listMedia({ req, res, params = {}, dependencies }) {
  const cookies = managedCookies(req);
  if (!cookies.session) throw anonymous();
  const { identity, media } = dependencies ?? {};
  if (
    typeof identity?.authenticate !== "function" ||
    typeof media?.list !== "function"
  )
    throw unavailable();
  try {
    const actor = await identity.authenticate({
      sessionToken: cookies.session,
    });
    canonical(params, req.url);
    const { value } = await media.list({
      actor,
      documentId: params.documentId,
    });
    json(req, res, 200, value);
  } catch (error) {
    throw clearOn401(res, domainError(error));
  }
}

/**
 * POST .../media/items (uploadMedia): `uploadAsset`'s order without the
 * document precondition. Session (401), identity and the service (503),
 * exact Origin plus session-bound `X-CSRF-Token` (403), identity recheck,
 * canonical UUID and empty query (400), `Idempotency-Key` and `If-Match`
 * refused (400: the server reads the head itself), the read-only
 * `asset.write` decision (404, the body discarded unread), then the
 * streamed multipart body capped at the route's limit (413) holding exactly
 * `file`, `contentType`, `name` and optionally `folderId` (a canonical UUID;
 * else 400). One picture per request. 201 MediaItem with the item's ETag,
 * also for a repeat on a whiteboard (the picture its Media already holds).
 */
async function uploadMedia({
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
  const { identity, media } = dependencies ?? {};
  if (
    typeof identity?.authenticate !== "function" ||
    typeof identity?.authenticateUnsafe !== "function" ||
    typeof media?.upload !== "function" ||
    typeof media?.authorizeUpload !== "function" ||
    !Number.isSafeInteger(bodyLimit)
  )
    throw unavailable();
  try {
    const actor = await unsafeActor(req, identity, cookies.session);
    canonical(params, req.url);
    if (singleHeader(req, "idempotency-key") !== undefined) throw invalid();
    if (singleHeader(req, "if-match") !== undefined) throw invalid();
    // Authorized before the body is read: a reader, a non-member and an
    // unknown document get the same 404 and their body is discarded unread.
    try {
      await media.authorizeUpload({ actor, documentId: params.documentId });
    } catch (error) {
      req.on("error", () => {});
      req.resume();
      throw error;
    }
    const form = await readMultipartForm(req, {
      limit: bodyLimit,
      fields: ["contentType", "name"],
      file: "file",
      optional: ["folderId"],
      // A MediaName is up to 100 code points of up to 4 UTF-8 bytes each.
      fieldBytes: MEDIA_NAME_BYTES,
    });
    const folderId = form.fields.folderId ?? null;
    if (folderId !== null && !UUID.test(folderId)) throw invalid();
    const auditRequestId = randomUUID();
    const { value, etag, repeated } = await media.upload({
      actor,
      documentId: params.documentId,
      folderId,
      name: form.fields.name,
      contentType: form.fields.contentType,
      bytes: form.file,
      requestId: auditRequestId,
    });
    // A repeat on a whiteboard (DG-536) wrote no audit row.
    if (logger && !repeated)
      logSafely(logger, {
        event: "command-audited",
        requestId,
        auditRequestId,
      });
    if (etag) res.setHeader("ETag", etag);
    json(req, res, 201, value);
  } catch (error) {
    throw clearOn401(res, mediaError(error));
  }
}

/** The body of `importMediaFromLink`: exactly `url` and `name`, optionally `folderId`. */
function linkInput(input) {
  const { url, name, folderId = null, ...others } = input ?? {};
  if (
    Object.keys(others).length > 0 ||
    typeof url !== "string" ||
    url === "" ||
    url.length > MAX_LINK_URL_LENGTH ||
    typeof name !== "string" ||
    (folderId !== null &&
      !(typeof folderId === "string" && UUID.test(folderId)))
  )
    throw invalid();
  return { url, name, folderId };
}

/**
 * POST .../media/items/from-link (importMediaFromLink, DG-536): the server
 * downloads one picture from a public https address and files it as
 * `uploadMedia` does, with the same checks in the same order. The download is
 * image-fetch.mjs's, shared with `image_create` and the MCP `media` tool: its
 * address checks on every hop, its byte and time limits and one allowance per
 * person. `asset.write` is decided before the body is read, so a reader, a
 * non-member and an unknown document make no outside request. The address is
 * neither stored nor logged. 503 while the deployment has no downloader.
 */
async function importMedia({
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
  const { identity, media, imageFetch } = dependencies ?? {};
  if (
    typeof identity?.authenticate !== "function" ||
    typeof identity?.authenticateUnsafe !== "function" ||
    typeof media?.upload !== "function" ||
    typeof media?.authorizeUpload !== "function" ||
    typeof imageFetch !== "function" ||
    !Number.isSafeInteger(bodyLimit)
  )
    throw unavailable();
  try {
    const actor = await unsafeActor(req, identity, cookies.session);
    canonical(params, req.url);
    if (singleHeader(req, "idempotency-key") !== undefined) throw invalid();
    if (singleHeader(req, "if-match") !== undefined) throw invalid();
    requireJsonContentType(req);
    try {
      await media.authorizeUpload({ actor, documentId: params.documentId });
    } catch (error) {
      req.on("error", () => {});
      req.resume();
      throw error;
    }
    const { url, name, folderId } = linkInput(
      await readJsonBody(req, bodyLimit),
    );
    const { bytes, contentType } = await imageFetch({ actor, url });
    const auditRequestId = randomUUID();
    const { value, etag, repeated } = await media.upload({
      actor,
      documentId: params.documentId,
      folderId,
      name,
      contentType,
      bytes,
      requestId: auditRequestId,
    });
    if (logger && !repeated)
      logSafely(logger, {
        event: "command-audited",
        requestId,
        auditRequestId,
      });
    if (etag) res.setHeader("ETag", etag);
    json(req, res, 201, value);
  } catch (error) {
    if (error instanceof ImageFetchError && error.retryAfterSeconds)
      res.setHeader("Retry-After", String(error.retryAfterSeconds));
    throw clearOn401(res, mediaError(error));
  }
}

/**
 * A Media JSON command, `protectedWrite`'s order over `dependencies.media`:
 * session (401), identity, the service method and the body limit (503),
 * exact Origin plus session-bound CSRF (403), identity recheck, canonical
 * UUIDs and an empty query (400), `Idempotency-Key` refused (400), `If-Match`
 * required (428 when absent) or refused (400), a JSON Content-Type (400) and
 * the byte-bounded body (413), then the service, which validates the body
 * and decides `document.write` in its transaction. The answer carries the
 * row's ETag.
 */
function mediaCommand({ method, status = 200, ifMatch }, run) {
  if (!["required", "forbidden"].includes(ifMatch))
    throw new Error("Invalid Media precondition mode.");
  return async ({
    req,
    res,
    params = {},
    dependencies,
    requestId,
    bodyLimit,
    logger,
  }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const { identity, media } = dependencies ?? {};
    if (
      typeof identity?.authenticate !== "function" ||
      typeof identity?.authenticateUnsafe !== "function" ||
      typeof media?.[method] !== "function" ||
      !Number.isSafeInteger(bodyLimit)
    )
      throw unavailable();
    try {
      const actor = await unsafeActor(req, identity, cookies.session);
      canonical(params, req.url);
      if (singleHeader(req, "idempotency-key") !== undefined) throw invalid();
      const precondition = singleHeader(req, "if-match");
      if (ifMatch === "forbidden" && precondition !== undefined)
        throw invalid();
      if (ifMatch === "required" && precondition === undefined)
        throw writeError({ name: "StoreError", code: "precondition-required" });
      requireJsonContentType(req);
      const input = await readJsonBody(req, bodyLimit);
      const auditRequestId = randomUUID();
      const { value, etag } = await run({
        media,
        actor,
        params,
        input,
        ...(ifMatch === "required" ? { ifMatch: precondition } : {}),
        requestId: auditRequestId,
      });
      if (logger)
        logSafely(logger, {
          event: "command-audited",
          requestId,
          auditRequestId,
        });
      if (etag) res.setHeader("ETag", etag);
      json(req, res, status, value);
    } catch (error) {
      throw clearOn401(res, mediaError(error));
    }
  };
}

/** POST .../media/folders (createMediaFolder): 201 MediaFolder + ETag. */
const createFolder = mediaCommand(
  { method: "createFolder", status: 201, ifMatch: "forbidden" },
  ({ media, actor, params, input, requestId }) =>
    media.createFolder({
      actor,
      documentId: params.documentId,
      input,
      requestId,
    }),
);

/** PATCH .../media/folders/{folderId} (updateMediaFolder): rename or move. */
const updateFolder = mediaCommand(
  { method: "updateFolder", ifMatch: "required" },
  ({ media, actor, params, input, ifMatch, requestId }) =>
    media.updateFolder({
      actor,
      documentId: params.documentId,
      folderId: params.folderId,
      input,
      ifMatch,
      requestId,
    }),
);

/** PATCH .../media/items/{itemId} (updateMediaItem): rename or move. */
const updateItem = mediaCommand(
  { method: "updateItem", ifMatch: "required" },
  ({ media, actor, params, input, ifMatch, requestId }) =>
    media.updateItem({
      actor,
      documentId: params.documentId,
      itemId: params.itemId,
      input,
      ifMatch,
      requestId,
    }),
);

/**
 * DELETE .../media/folders/{folderId} and .../media/items/{itemId}:
 * `protectedDelete` over `dependencies.media` (If-Match required, 428), 204
 * without a body or ETag.
 */
const deleteFolder = protectedDelete(
  { service: "media", mapError: mediaError },
  async ({ media, actor, params, ifMatch, requestId }) => {
    if (typeof media.deleteFolder !== "function") throw unavailable();
    await media.deleteFolder({
      actor,
      documentId: params.documentId,
      folderId: params.folderId,
      ifMatch,
      requestId,
    });
    return {};
  },
);
const deleteItem = protectedDelete(
  { service: "media", mapError: mediaError },
  async ({ media, actor, params, ifMatch, requestId }) => {
    if (typeof media.deleteItem !== "function") throw unavailable();
    await media.deleteItem({
      actor,
      documentId: params.documentId,
      itemId: params.itemId,
      ifMatch,
      requestId,
    });
    return {};
  },
);

/** Document Media (DG-157). */
export const mediaRoutes = defineRoutes([
  {
    name: "media-list",
    method: "GET",
    path: "/api/v1/documents/{documentId}/media",
    handler: listMedia,
  },
  {
    name: "media-items-upload",
    method: "POST",
    path: "/api/v1/documents/{documentId}/media/items",
    upload: true,
    maxBodyBytes: MAX_UPLOAD_BODY_BYTES,
    handler: uploadMedia,
  },
  {
    name: "media-items-from-link",
    method: "POST",
    path: "/api/v1/documents/{documentId}/media/items/from-link",
    maxBodyBytes: MEDIA_BODY_BYTES,
    handler: importMedia,
  },
  {
    name: "media-items-update",
    method: "PATCH",
    path: "/api/v1/documents/{documentId}/media/items/{itemId}",
    maxBodyBytes: MEDIA_BODY_BYTES,
    handler: updateItem,
  },
  {
    name: "media-items-delete",
    method: "DELETE",
    path: "/api/v1/documents/{documentId}/media/items/{itemId}",
    handler: deleteItem,
  },
  {
    name: "media-folders-create",
    method: "POST",
    path: "/api/v1/documents/{documentId}/media/folders",
    maxBodyBytes: MEDIA_BODY_BYTES,
    handler: createFolder,
  },
  {
    name: "media-folders-update",
    method: "PATCH",
    path: "/api/v1/documents/{documentId}/media/folders/{folderId}",
    maxBodyBytes: MEDIA_BODY_BYTES,
    handler: updateFolder,
  },
  {
    name: "media-folders-delete",
    method: "DELETE",
    path: "/api/v1/documents/{documentId}/media/folders/{folderId}",
    handler: deleteFolder,
  },
]);
