import { randomUUID } from "node:crypto";
import { json, logSafely } from "../http.mjs";
import { defineRoutes } from "./table.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import { chartPosition } from "./proposals.mjs";
import {
  UUID,
  conflict,
  invalid,
  parseQuery,
  protectedRead,
  protectedWrite,
  queryValue,
  approvalError,
  writeError,
} from "./domain.mjs";

/**
 * DG-181 folder publications over HTTP: publish a whole folder of one's own
 * Personal area to Public as a copy (owner decisions 2026-10-19).
 *
 * - `POST /api/v1/folders/{folderId}/publish-preview` (200, no If-Match):
 *   what publishing would create, update or keep, and every blocker.
 * - `POST /api/v1/folder-publications` (201 + ETag): a request, or a direct
 *   publication when the caller owns the destination (or its existing
 *   Public copy) or is an administrator.
 * - `GET /api/v1/folder-publications?role=requester|reviewer`,
 *   `GET /api/v1/folder-publications/{id}` (ETag) and
 *   `GET /api/v1/folder-publications/{id}/items/{documentId}` (the text one
 *   item would publish).
 * - `GET /api/v1/folder-publications/{id}/items/{documentId}/charts?from=`
 *   (DG-557): the charts one item would publish, as they would be published.
 * - `POST /api/v1/folder-publications/{id}/decision` (If-Match): reject by
 *   an approver or withdraw by the requester, or (DG-341) `stop` the rest
 *   of a publishing publication.
 * - `POST /api/v1/folder-publications/{id}/approve` (If-Match plus
 *   Idempotency-Key, 201): the decision and the first batches; status
 *   `publishing` until every batch is done.
 * - `POST /api/v1/folder-publications/{id}/continue` (DG-341, no If-Match,
 *   200 + ETag): the next batches, by anyone managing the anchor; repeating
 *   it is harmless.
 *
 * Nothing here evaluates policy: `createFolderPublicationServices` decides
 * every request in its own transaction, and anything the caller may not
 * see or decide is 404 `not-found`.
 */
export const FOLDER_PUBLICATION_BODY_BYTES = 16 * 1024;

const ADAPTER_METHODS = Object.freeze([
  "previewFolderPublication",
  "createFolderPublication",
  "listFolderPublications",
  "getFolderPublication",
  "getFolderPublicationItem",
  "decideFolderPublication",
  "approveFolderPublication",
  "continueFolderPublication",
]);
/** What an adapter may lack: its route alone is then unavailable. */
const CHARTS_METHOD = "getFolderPublicationItemCharts";

/** Transport-facing adapter over `createFolderPublicationServices`. */
export function folderPublicationAdapter({ folderPublicationServices } = {}) {
  const s = folderPublicationServices;
  if (
    ![
      "preview",
      "create",
      "approve",
      "continue",
      "decide",
      "get",
      "list",
      "itemSnapshot",
    ].every((name) => typeof s?.[name] === "function")
  )
    throw new Error("Folder publication routes require their services.");
  return Object.freeze({
    previewFolderPublication: ({ actor, folderId, input, requestId }) =>
      s.preview({ actor, folderId, input, requestId }),
    // `designsByPerson`: the /mcp tools' own flag, never a route's
    // (DesignNeedsPersonError in folder-publication-services.mjs).
    createFolderPublication: ({ actor, input, requestId, designsByPerson }) =>
      s.create({
        actor,
        input,
        requestId,
        ...(designsByPerson === true ? { designsByPerson } : {}),
      }),
    listFolderPublications: ({ actor, role }) => s.list({ actor, role }),
    getFolderPublication: ({ actor, folderPublicationId }) =>
      s.get({ actor, folderPublicationId }),
    getFolderPublicationItem: ({ actor, folderPublicationId, documentId }) =>
      s.itemSnapshot({ actor, folderPublicationId, documentId }),
    ...(typeof s.itemCharts === "function"
      ? {
          [CHARTS_METHOD]: ({ actor, folderPublicationId, documentId, from }) =>
            s.itemCharts({
              actor,
              folderPublicationId,
              documentId,
              ...(from === undefined ? {} : { from }),
            }),
        }
      : {}),
    decideFolderPublication: ({
      actor,
      folderPublicationId,
      input,
      ifMatch,
      requestId,
    }) => s.decide({ actor, folderPublicationId, input, ifMatch, requestId }),
    approveFolderPublication: ({
      actor,
      folderPublicationId,
      input,
      ifMatch,
      idempotencyKey,
      requestId,
      designsByPerson,
    }) =>
      s.approve({
        actor,
        folderPublicationId,
        input,
        ifMatch,
        idempotencyKey,
        requestId,
        ...(designsByPerson === true ? { designsByPerson } : {}),
      }),
    continueFolderPublication: ({
      actor,
      folderPublicationId,
      input,
      requestId,
    }) => s.continue({ actor, folderPublicationId, input, requestId }),
  });
}

const unavailable = () =>
  new TransportError(
    503,
    "service-unavailable",
    "Managed services are unavailable.",
  );
const anonymous = () =>
  new TransportError(
    401,
    "authentication-required",
    "Authentication is required.",
  );

/** `dependencies.folderPublications` as the wrapper's `slot` service. */
function withPublications(slot, handler) {
  return (context) => {
    const adapter = context.dependencies?.folderPublications;
    const usable =
      adapter &&
      ADAPTER_METHODS.every((name) => typeof adapter[name] === "function");
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        [slot]: usable ? adapter : undefined,
      },
    });
  };
}

/** A preview takes no precondition; one raised is a concurrent change. */
function previewError(error) {
  if (
    error?.name === "StoreError" &&
    ["precondition-failed", "precondition-required"].includes(error.code)
  )
    return conflict();
  return writeError(error);
}

const preview = withPublications(
  "writes",
  protectedWrite(
    { ifMatch: "forbidden", mapError: previewError },
    async ({ actor, params, body, requestId, writes }) => ({
      body: await writes.previewFolderPublication({
        actor,
        folderId: params.folderId,
        input: body,
        requestId,
      }),
    }),
  ),
);

const create = withPublications(
  "writes",
  protectedWrite(
    { status: 201, mapError: approvalError },
    async ({ actor, body, requestId, writes }) => {
      const { value, etag } = await writes.createFolderPublication({
        actor,
        input: body,
        requestId,
      });
      return { body: value, etag };
    },
  ),
);

const list = withPublications(
  "reads",
  protectedRead(
    {
      query: { role: queryValue.oneOf("requester", "reviewer") },
      required: ["role"],
      mapError: writeError,
    },
    async ({ actor, query, reads }) => ({
      body: await reads.listFolderPublications({ actor, role: query.role }),
    }),
  ),
);

const get = withPublications(
  "reads",
  protectedRead({ mapError: writeError }, async ({ actor, params, reads }) => {
    const { value, etag } = await reads.getFolderPublication({
      actor,
      folderPublicationId: params.folderPublicationId,
    });
    return { body: value, etag };
  }),
);

const item = withPublications(
  "reads",
  protectedRead({ mapError: writeError }, async ({ actor, params, reads }) => ({
    body: await reads.getFolderPublicationItem({
      actor,
      folderPublicationId: params.folderPublicationId,
      documentId: params.documentId,
    }),
  })),
);

const itemCharts = withPublications(
  "reads",
  protectedRead(
    { query: { from: chartPosition }, mapError: writeError },
    async ({ actor, params, query, reads }) => {
      if (typeof reads[CHARTS_METHOD] !== "function") throw unavailable();
      return {
        body: await reads[CHARTS_METHOD]({
          actor,
          folderPublicationId: params.folderPublicationId,
          documentId: params.documentId,
          from: query.from,
        }),
      };
    },
  ),
);

const decide = withPublications(
  "writes",
  protectedWrite(
    { ifMatch: "required" },
    async ({ actor, params, body, ifMatch, requestId, writes }) => {
      const { value, etag } = await writes.decideFolderPublication({
        actor,
        folderPublicationId: params.folderPublicationId,
        input: body,
        ifMatch,
        requestId,
      });
      return { body: value, etag };
    },
  ),
);

const continueBatches = withPublications(
  "writes",
  protectedWrite(
    { ifMatch: "forbidden", mapError: approvalError },
    async ({ actor, params, body, requestId, writes }) => {
      const { value, etag } = await writes.continueFolderPublication({
        actor,
        folderPublicationId: params.folderPublicationId,
        input: body,
        requestId,
      });
      return { body: value, etag };
    },
  ),
);

/**
 * POST .../approve. Order, as for a proposal's approval: session cookie
 * (absent 401); identity and adapter present (else 503); exact Origin and
 * session-bound CSRF (403); identity recheck; canonical UUID path and an
 * empty query (400); `If-Match` present (absent 428), then exactly one
 * canonical lowercase UUID `Idempotency-Key` (absent or malformed 400);
 * JSON body; then the service, which replays a stored same-payload result
 * before the now-stale precondition and refuses another payload under the
 * same key (409). 201 FolderPublication with its ETag.
 */
async function approve({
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
  const { identity, folderPublications: adapter } = dependencies ?? {};
  if (
    typeof identity?.authenticate !== "function" ||
    typeof identity?.authenticateUnsafe !== "function" ||
    !adapter ||
    !ADAPTER_METHODS.every((name) => typeof adapter[name] === "function") ||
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
    const precondition = singleHeader(req, "if-match");
    if (precondition === undefined)
      throw writeError({ name: "StoreError", code: "precondition-required" });
    const idempotencyKey = singleHeader(req, "idempotency-key");
    if (typeof idempotencyKey !== "string" || !UUID.test(idempotencyKey))
      throw invalid();
    requireJsonContentType(req);
    const body = await readJsonBody(req, bodyLimit);
    const auditRequestId = randomUUID();
    const { value, etag } = await adapter.approveFolderPublication({
      actor,
      folderPublicationId: params.folderPublicationId,
      input: body,
      ifMatch: precondition,
      idempotencyKey,
      requestId: auditRequestId,
    });
    if (logger)
      logSafely(logger, {
        event: "command-audited",
        requestId,
        auditRequestId,
      });
    res.setHeader("ETag", etag);
    json(req, res, 201, value);
  } catch (error) {
    const mapped = approvalError(error);
    if (publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
}

/** Folder publication routes (DG-181). */
export const folderPublicationRoutes = defineRoutes([
  {
    name: "folders-publish-preview",
    method: "POST",
    path: "/api/v1/folders/{folderId}/publish-preview",
    maxBodyBytes: FOLDER_PUBLICATION_BODY_BYTES,
    handler: preview,
  },
  {
    name: "folder-publications-create",
    method: "POST",
    path: "/api/v1/folder-publications",
    maxBodyBytes: FOLDER_PUBLICATION_BODY_BYTES,
    handler: create,
  },
  {
    name: "folder-publications-list",
    method: "GET",
    path: "/api/v1/folder-publications",
    handler: list,
  },
  {
    name: "folder-publications-get",
    method: "GET",
    path: "/api/v1/folder-publications/{folderPublicationId}",
    handler: get,
  },
  {
    name: "folder-publications-item",
    method: "GET",
    path: "/api/v1/folder-publications/{folderPublicationId}/items/{documentId}",
    handler: item,
  },
  {
    name: "folder-publications-item-charts",
    method: "GET",
    path: "/api/v1/folder-publications/{folderPublicationId}/items/{documentId}/charts",
    handler: itemCharts,
  },
  {
    name: "folder-publications-decide",
    method: "POST",
    path: "/api/v1/folder-publications/{folderPublicationId}/decision",
    maxBodyBytes: FOLDER_PUBLICATION_BODY_BYTES,
    handler: decide,
  },
  {
    name: "folder-publications-approve",
    method: "POST",
    path: "/api/v1/folder-publications/{folderPublicationId}/approve",
    maxBodyBytes: FOLDER_PUBLICATION_BODY_BYTES,
    handler: approve,
  },
  {
    name: "folder-publications-continue",
    method: "POST",
    path: "/api/v1/folder-publications/{folderPublicationId}/continue",
    maxBodyBytes: FOLDER_PUBLICATION_BODY_BYTES,
    handler: continueBatches,
  },
]);
