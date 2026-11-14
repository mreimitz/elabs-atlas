import { json } from "../http.mjs";
import { defineRoutes } from "./table.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import { UUID, invalid, parseQuery, writeError } from "./domain.mjs";

/**
 * DG-300: the caller's own arrangement of Shared with me over HTTP, contract
 * operations `listSharedArrangementFolders`, `createSharedArrangementFolder`,
 * `updateSharedArrangementFolder`, `deleteSharedArrangementFolder` and
 * `moveSharedItem` (schema/managed-api.v1.json; docs/managed-platform-
 * contract.md, "Personal and Shared areas"). Mounted from `routes/index.mjs`
 * over `dependencies.sharedArrangement`
 * (server/managed/shared-arrangement-services.mjs); while the composition
 * provides none every route answers 503 after the session check.
 *
 * Browser session only. Order: the session cookie (401), the services
 * (503), for a command the exact Origin plus the session-bound
 * `X-CSRF-Token` (403 `csrf-invalid`), the identity recheck (401/503),
 * canonical UUID path parameters and an empty query (400),
 * `Idempotency-Key` refused (400), `If-Match` required on PATCH and DELETE
 * (428 when absent) and refused elsewhere (400), then a JSON body of at most
 * `SHARED_ARRANGEMENT_BODY_BYTES` (400/413). The services validate the body,
 * bind every read and write to the caller and decide the rest: `not-found`
 * 404 for a folder or item that is not the caller's, `invalid-input` 400,
 * `precondition-failed` 412, `conflict` 409 (a cycle, the depth or the
 * folder limit). Nothing here is audited: the arrangement is private to its
 * person, administrators included. There is deliberately no remove route.
 */
export const SHARED_ARRANGEMENT_BODY_BYTES = 16 * 1024;

export const SHARED_ARRANGEMENT_ADAPTER_METHODS = Object.freeze([
  "listFolders",
  "createFolder",
  "updateFolder",
  "deleteFolder",
  "moveItem",
  "listDocuments",
]);

/** The composition's seam over `createSharedArrangement(serviceConfig)`. */
export function sharedArrangementAdapter({ arrangement } = {}) {
  if (
    SHARED_ARRANGEMENT_ADAPTER_METHODS.some(
      (name) => typeof arrangement?.[name] !== "function",
    )
  )
    throw new Error(
      "Shared arrangement routes require the shared arrangement services.",
    );
  return Object.freeze(
    Object.fromEntries(
      SHARED_ARRANGEMENT_ADAPTER_METHODS.map((name) => [
        name,
        (input) => arrangement[name](input),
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
const clearOn401 = (res, mapped) => {
  if (publicError(mapped).status === 401)
    res.setHeader("Set-Cookie", clearedSessionCookies());
  return mapped;
};
function canonical(params, url) {
  for (const value of Object.values(params))
    if (!UUID.test(value)) throw invalid();
  parseQuery(url);
}

/** GET /api/v1/shared/folders (listSharedArrangementFolders). */
async function listFolders({ req, res, params = {}, dependencies }) {
  const cookies = managedCookies(req);
  if (!cookies.session) throw anonymous();
  const { identity, sharedArrangement } = dependencies ?? {};
  if (
    typeof identity?.authenticate !== "function" ||
    typeof sharedArrangement?.listFolders !== "function"
  )
    throw unavailable();
  try {
    const actor = await identity.authenticate({
      sessionToken: cookies.session,
    });
    canonical(params, req.url);
    json(req, res, 200, await sharedArrangement.listFolders({ actor }));
  } catch (error) {
    throw clearOn401(res, writeError(error));
  }
}

/**
 * GET /api/v1/shared/documents?cursor&limit (listSharedDocuments, DG-301):
 * the single diagrams and documents shared with the caller on their own,
 * each a Document with `sharedPlacement`, and `nextCursor`.
 */
async function listDocuments({ req, res, params = {}, dependencies }) {
  const cookies = managedCookies(req);
  if (!cookies.session) throw anonymous();
  const { identity, sharedArrangement } = dependencies ?? {};
  if (
    typeof identity?.authenticate !== "function" ||
    typeof sharedArrangement?.listDocuments !== "function"
  )
    throw unavailable();
  try {
    const actor = await identity.authenticate({
      sessionToken: cookies.session,
    });
    if (Object.keys(params).length) throw invalid();
    const query = parseQuery(req.url, {
      cursor: (value) => {
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw invalid();
        return value;
      },
      limit: (value) => {
        if (!/^[1-9][0-9]{0,2}$/.test(value) || Number(value) > 100)
          throw invalid();
        return Number(value);
      },
    });
    json(
      req,
      res,
      200,
      await sharedArrangement.listDocuments({
        actor,
        cursor: query.cursor ?? null,
        limit: query.limit ?? 100,
      }),
    );
  } catch (error) {
    throw clearOn401(res, writeError(error));
  }
}

/**
 * A command over `dependencies.sharedArrangement[method]`, in the order of
 * the module comment. `body: false` for a DELETE (no body read).
 */
function command({ method, status = 200, ifMatch, body = true }, run) {
  return async ({ req, res, params = {}, dependencies, bodyLimit }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const { identity, sharedArrangement } = dependencies ?? {};
    if (
      typeof identity?.authenticate !== "function" ||
      typeof identity?.authenticateUnsafe !== "function" ||
      typeof sharedArrangement?.[method] !== "function" ||
      (body && !Number.isSafeInteger(bodyLimit))
    )
      throw unavailable();
    try {
      const actor = await identity.authenticateUnsafe({
        origin: singleHeader(req, "origin"),
        sessionToken: cookies.session,
        csrfToken: singleHeader(req, "x-csrf-token"),
      });
      canonical(params, req.url);
      if (singleHeader(req, "idempotency-key") !== undefined) throw invalid();
      const precondition = singleHeader(req, "if-match");
      if (ifMatch === "forbidden" && precondition !== undefined)
        throw invalid();
      if (ifMatch === "required" && precondition === undefined)
        throw writeError({ name: "StoreError", code: "precondition-required" });
      let input;
      if (body) {
        requireJsonContentType(req);
        input = await readJsonBody(req, bodyLimit);
      }
      const result = await run({
        arrangement: sharedArrangement,
        actor,
        params,
        input,
        ...(ifMatch === "required" ? { ifMatch: precondition } : {}),
      });
      if (status === 204) {
        res.writeHead(204);
        res.end();
        return;
      }
      if (result.etag) res.setHeader("ETag", result.etag);
      json(req, res, status, result.value);
    } catch (error) {
      throw clearOn401(res, writeError(error));
    }
  };
}

const createFolder = command(
  { method: "createFolder", status: 201, ifMatch: "forbidden" },
  ({ arrangement, actor, input }) => arrangement.createFolder({ actor, input }),
);
const updateFolder = command(
  { method: "updateFolder", ifMatch: "required" },
  ({ arrangement, actor, params, input, ifMatch }) =>
    arrangement.updateFolder({
      actor,
      folderId: params.folderId,
      input,
      ifMatch,
    }),
);
const deleteFolder = command(
  { method: "deleteFolder", status: 204, ifMatch: "required", body: false },
  ({ arrangement, actor, params, ifMatch }) =>
    arrangement.deleteFolder({ actor, folderId: params.folderId, ifMatch }),
);
const moveItem = command(
  { method: "moveItem", ifMatch: "forbidden" },
  async ({ arrangement, actor, params, input }) => ({
    value: await arrangement.moveItem({ actor, itemId: params.itemId, input }),
  }),
);

/** Shared with me as each person's own tree (DG-300). */
export const sharedArrangementRoutes = defineRoutes([
  {
    name: "shared-documents-list",
    method: "GET",
    path: "/api/v1/shared/documents",
    handler: listDocuments,
  },
  {
    name: "shared-folders-list",
    method: "GET",
    path: "/api/v1/shared/folders",
    handler: listFolders,
  },
  {
    name: "shared-folders-create",
    method: "POST",
    path: "/api/v1/shared/folders",
    maxBodyBytes: SHARED_ARRANGEMENT_BODY_BYTES,
    handler: createFolder,
  },
  {
    name: "shared-folders-update",
    method: "PATCH",
    path: "/api/v1/shared/folders/{folderId}",
    maxBodyBytes: SHARED_ARRANGEMENT_BODY_BYTES,
    handler: updateFolder,
  },
  {
    name: "shared-folders-delete",
    method: "DELETE",
    path: "/api/v1/shared/folders/{folderId}",
    handler: deleteFolder,
  },
  {
    name: "shared-items-move",
    method: "POST",
    path: "/api/v1/shared/items/{itemId}/move",
    maxBodyBytes: SHARED_ARRANGEMENT_BODY_BYTES,
    handler: moveItem,
  },
]);
