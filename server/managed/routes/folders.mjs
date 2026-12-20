import { defineRoutes } from "./table.mjs";
import { TransportError } from "./transport.mjs";
import { CursorError } from "../cursors.mjs";
import { PRINCIPAL_SEARCH, principalQuery } from "../principal-search.mjs";
import { folderBlockedMessage } from "../folder-trash.mjs";
import { FOLDER_DESIGN_INCLUDES } from "../folder-design-system-services.mjs";
import {
  conflict,
  idempotencyError,
  invalid,
  keyedWriteError,
  paginate,
  protectedDelete,
  protectedRead,
  protectedWrite,
  queryValue,
  writeError,
} from "./domain.mjs";

/** Folder command bodies (CreateFolder/SetGrants: at most 1,100 principals). */
export const FOLDER_BODY_BYTES = 256 * 1024;

/** GET /api/v1/folders: visible folders, one opaque-cursor page. */
const listFolders = protectedRead(
  { query: { cursor: queryValue.cursor, limit: queryValue.limit } },
  async ({ actor, query, reads }) => ({
    body: await paginate({
      actor,
      reads,
      purpose: "folders.list",
      filters: {},
      query,
      list: ({ position, limit }) =>
        reads.listFolders({ actor, position, limit }),
    }),
  }),
);

/** GET /api/v1/folders/{folderId}: one readable folder with its ETag. */
const getFolder = protectedRead({}, async ({ actor, params, reads }) => {
  const { value, etag } = await reads.getFolder({
    actor,
    folderId: params.folderId,
  });
  return { body: value, etag };
});

/**
 * Root bootstrap refusal. The folder services raise `forbidden` only for a
 * `parentId: null` create without current administrator evidence
 * (G-RESTRICTED-ADMIN). No existing resource is involved, so an explicit 403
 * reveals no folder; child creates keep 404 for a missing or unauthorized
 * parent. Everything else maps as for any command.
 */
const forbidden = () =>
  new TransportError(403, "forbidden", "This action is not permitted.");
export function createFolderError(error) {
  if (error?.name === "StoreError" && error.code === "forbidden")
    return forbidden();
  return writeError(error);
}

/** `createFolderError` plus the Idempotency-Key refusals (DG-504): HTTP only. */
function keyedCreateFolderError(error) {
  return idempotencyError(error) ?? createFolderError(error);
}

/**
 * POST /api/v1/folders: CreateFolder. 201 Folder, no ETag (the contract
 * declares none; read the folder for it). With a parent, the caller must be a
 * current manager of it (else 404). With `parentId: null` it is the
 * administrator root bootstrap: refused with 403 `forbidden` without current
 * administrator evidence, which no deployment has until G-IDENTITY names the
 * group. DG-504: an optional Idempotency-Key; a repeat answers the first
 * folder, read again as the caller (404 when they can no longer read it).
 */
const createFolder = protectedWrite(
  { status: 201, mapError: keyedCreateFolderError, idempotency: "optional" },
  async ({ actor, body, requestId, writes, idempotencyKey }) => {
    const { value } = await writes.createFolder({
      actor,
      input: body,
      requestId,
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
    });
    return { body: value };
  },
);

/** PUT /api/v1/folders/{folderId}/grants: SetGrants under the folder If-Match. */
const setFolderGrants = protectedWrite(
  { ifMatch: "required" },
  async ({ actor, params, body, ifMatch, requestId, writes }) => {
    const { value, etag } = await writes.setFolderGrants({
      actor,
      folderId: params.folderId,
      input: body,
      ifMatch,
      requestId,
    });
    return { body: value, etag };
  },
);

/**
 * POST /api/v1/folders/{folderId}/grants/preview: DG-132 GrantsPreview for
 * a SetGrants body, for a current folder manager (else 404). Nothing
 * changes; the only answer is whether the access locks people out of
 * diagrams.
 */
const previewFolderGrants = protectedWrite(
  {},
  async ({ actor, params, body, writes }) => {
    const { value } = await writes.previewFolderGrants({
      actor,
      folderId: params.folderId,
      input: body,
    });
    return { body: value };
  },
);

/** ShareEmailRequest bodies: at most 30 people of the tenant. */
export const SHARE_EMAIL_BODY_BYTES = 16 * 1024;

/**
 * POST /api/v1/folders/{folderId}/grants/email: email the people the caller
 * just added to the folder (owner decision 2026-10-11, DG-133). 200
 * ShareEmailResult, one sent/not-sent item per person; no ETag (nothing in
 * the folder changes). `consent-required` from Microsoft passes through as
 * 403, like the invitation email.
 */
const sendShareEmail = protectedWrite(
  { idempotency: "optional", mapError: keyedWriteError },
  async ({ actor, params, body, requestId, writes, idempotencyKey }) => {
    const { value } = await writes.sendShareEmail({
      actor,
      folderId: params.folderId,
      input: body,
      requestId,
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
    });
    return { body: value };
  },
);

/**
 * GET /api/v1/folders/{folderId}/grants: the folder's explicit grants for a
 * current folder manager, as one GrantPage with `nextCursor: null`, and
 * (DG-506) the grants it inherits and its General access. The
 * service bounds the set, so `cursor` and `limit` are refused (400) rather
 * than ignored. The ETag is the folder aggregate ETag, read before and after
 * the grant list: if the folder changed in between, the list may not match
 * it and the request is 409 `conflict` (retry), never a mismatched pair. A
 * policy change during the service's own read (`stale-base`) is also 409.
 */
const listFolderGrants = protectedRead(
  { services: ["writes"], mapError: writeError },
  async ({ actor, params, reads, writes }) => {
    const folderId = params.folderId;
    const before = await reads.getFolder({ actor, folderId });
    const page = await writes.listFolderGrants({ actor, folderId });
    const after = await reads.getFolder({ actor, folderId });
    if (!before.etag || before.etag !== after.etag) throw conflict();
    return { body: { ...page, nextCursor: null }, etag: after.etag };
  },
);

/**
 * GET /api/v1/documents/{documentId}/access (DG-301): the document's own
 * grants as one GrantPage (`nextCursor: null`, Co-owner as `folder-owner`)
 * with the document's sharing ETag, for whoever may change its sharing
 * (else 404). A private copy or a document in Public or the Catalog is 409
 * `conflict` with the reason, for someone who may manage it.
 */
const getAssetAccess = protectedRead(
  { services: ["writes"], mapError: writeError },
  async ({ actor, params, writes }) => {
    const { value, etag } = await writes.getAssetGrants({
      actor,
      documentId: params.documentId,
    });
    return { body: value, etag };
  },
);

/** PUT /api/v1/documents/{documentId}/access: SetAssetGrants under If-Match. */
const setAssetAccess = protectedWrite(
  { ifMatch: "required" },
  async ({ actor, params, body, ifMatch, requestId, writes }) => {
    const { value, etag } = await writes.setAssetGrants({
      actor,
      documentId: params.documentId,
      input: body,
      ifMatch,
      requestId,
    });
    return { body: value, etag };
  },
);

/**
 * POST /api/v1/documents/{documentId}/access/unreadable-parts (DG-301): the
 * parts of the document the given people cannot read. Nothing changes.
 */
const unreadableParts = protectedWrite(
  {},
  async ({ actor, params, body, writes }) => ({
    body: await writes.unreadableParts({
      actor,
      documentId: params.documentId,
      input: body,
    }),
  }),
);

/**
 * POST /api/v1/documents/{documentId}/access/email (DG-301): the sharing
 * email naming the document, to people holding a direct grant on it.
 */
const sendAssetShareEmail = protectedWrite(
  { idempotency: "optional", mapError: keyedWriteError },
  async ({ actor, params, body, requestId, writes, idempotencyKey }) => {
    const { value } = await writes.sendAssetShareEmail({
      actor,
      documentId: params.documentId,
      input: body,
      requestId,
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
    });
    return { body: value };
  },
);

/** Cursor purpose of principal search pages. */
export const PRINCIPAL_SEARCH_PURPOSE = "principals.search";
const searchLimit = (value) => {
  if (!/^[1-9][0-9]?$/.test(value) || Number(value) > PRINCIPAL_SEARCH.maxLimit)
    throw invalid();
  return value;
};

/**
 * GET /api/v1/folders/{folderId}/principals: searchPrincipals, one sealed
 * PrincipalPage of the eligible employees (and, where configured, groups) a
 * current manager of the folder can share it with. Anyone else, and an
 * unknown folder, gets 404 before any directory work. `query` is required
 * and trimmed: 2–100 code points of the raw value's at most 256 (else 400);
 * `type` is `user` or `group`; `limit` is 1–25 (default 10). Pages carry no
 * counts; a continuation binds the folder, trimmed query, type and limit,
 * and one whose policy or binding no longer holds is 400 `invalid-cursor`
 * (restart the search). A policy change during a first page is 409; too
 * many searches are 429 `capacity-exceeded`; directory search not enabled
 * or unavailable is 503. DG-276: `documentId` (a shared document in this
 * folder) searches for that document's new owner, which its own owner may
 * do as well; the continuation binds it too.
 */
const searchPrincipals = protectedRead(
  {
    query: {
      query: (value) => value,
      documentId: queryValue.uuid,
      type: queryValue.oneOf("user", "group"),
      cursor: queryValue.cursor,
      limit: searchLimit,
    },
    required: ["query"],
    services: ["writes"],
    mapError: writeError,
  },
  async ({ actor, params, query, reads, writes }) => {
    const text = principalQuery(query.query),
      folderId = params.folderId,
      documentId = query.documentId,
      filters = {
        folderId,
        ...(documentId === undefined ? {} : { documentId }),
        query: text,
        type: query.type ?? null,
      };
    try {
      return {
        body: await paginate({
          actor,
          reads,
          purpose: PRINCIPAL_SEARCH_PURPOSE,
          filters,
          query: {
            cursor: query.cursor,
            // A continuation without `limit` keeps the cursor's own limit.
            limit:
              query.limit ??
              (query.cursor === undefined
                ? String(PRINCIPAL_SEARCH.defaultLimit)
                : undefined),
          },
          list: ({ position, limit }) =>
            writes.searchPrincipals({
              actor,
              folderId,
              ...(documentId === undefined ? {} : { documentId }),
              query: text,
              ...(query.type ? { type: query.type } : {}),
              position,
              limit,
            }),
        }),
      };
    } catch (error) {
      if (
        query.cursor !== undefined &&
        error?.name === "StoreError" &&
        error.code === "stale-base"
      )
        throw new CursorError();
      throw error;
    }
  },
);

/**
 * Failures of deleteFolder: an item inside that may not go to the Trash
 * (GitHub #16), a fixed area folder and a Personal root are 409 `conflict`
 * with their own messages (the caller is already a current owner of the
 * folder; the blocking message names only folders the caller may open and
 * documents in folders the caller owns, and counts everything else);
 * everything else maps as for any command (missing or unauthorized 404,
 * stale 412).
 */
export function deleteFolderError(error) {
  if (error?.name === "StoreError" && error.code === "folder-blocked")
    return new TransportError(
      409,
      "conflict",
      folderBlockedMessage(error.blockers),
    );
  if (error?.name === "StoreError" && error.code === "fixed-folder")
    return new TransportError(
      409,
      "conflict",
      "A fixed area folder cannot be deleted.",
    );
  if (error?.name === "StoreError" && error.code === "personal-root")
    return new TransportError(
      409,
      "conflict",
      "A Personal folder cannot be deleted.",
    );
  return writeError(error);
}

/**
 * DELETE /api/v1/folders/{folderId}: deleteFolder under the folder If-Match,
 * 204 without a body or ETag. Moves the folder and everything inside it to
 * the Trash (GitHub #16). Only a current owner of the folder may delete it
 * (else 404, like an unknown folder); any item inside that the caller may
 * not delete refuses the whole move (409, naming what blocks it), and a
 * fixed area folder or a Personal root is never deleted (409). Audited as
 * `folder.delete`, each document inside as `document.delete`.
 */
const deleteFolder = protectedDelete(
  { service: "writes", mapError: deleteFolderError },
  async ({ actor, params, ifMatch, requestId, writes }) => {
    await writes.deleteFolder({
      actor,
      folderId: params.folderId,
      ifMatch,
      requestId,
    });
    return {};
  },
);

/**
 * Failures of renameFolder: a Personal root is 409 `conflict` (the caller is
 * already a current owner of it); everything else maps as for any command.
 */
export function renameFolderError(error) {
  if (error?.name === "StoreError" && error.code === "fixed-folder")
    return new TransportError(
      409,
      "conflict",
      "A fixed area folder cannot be renamed.",
    );
  if (error?.name === "StoreError" && error.code === "personal-root")
    return new TransportError(
      409,
      "conflict",
      "A Personal folder cannot be renamed.",
    );
  return writeError(error);
}

/**
 * PATCH /api/v1/folders/{folderId}: renameFolder under the folder If-Match,
 * 200 Folder with its new ETag. Only a current owner may rename (else 404,
 * like an unknown folder); a Personal root is never renamed (409). Audited
 * as `folder.rename`.
 */
const renameFolder = protectedWrite(
  { ifMatch: "required", mapError: renameFolderError },
  async ({ actor, params, body, ifMatch, requestId, writes }) => {
    const { value, etag } = await writes.renameFolder({
      actor,
      folderId: params.folderId,
      input: body,
      ifMatch,
      requestId,
    });
    return { body: value, etag };
  },
);

/**
 * DG-611-c (F-a2): `?include=counts`, the one extra a folder design-system read takes (at most
 * once); anything else is 400.
 */
const folderDesignInclude = (value) => {
  const list = value.split(",");
  if (list.length !== 1 || !FOLDER_DESIGN_INCLUDES.includes(list[0]))
    throw invalid();
  return list;
};

/**
 * DG-611: GET /api/v1/folders/{folderId}/design-system, a folder's own design-system
 * setting and the nearest one above it, for a reader of the folder (else 404). DG-611-c
 * (F-a2): its counts only with `?include=counts`.
 */
const getFolderDesignSystem = protectedRead(
  { services: ["writes"], query: { include: folderDesignInclude } },
  async ({ actor, params, query, writes }) => ({
    body: await writes.getFolderDesignSystem({
      actor,
      folderId: params.folderId,
      ...(query.include === undefined ? {} : { include: query.include }),
    }),
  }),
);

/**
 * DG-611: PUT /api/v1/folders/{folderId}/design-system `{ packageId }`: a current owner of
 * the folder (else 404) names a design system they may read (else 400 `invalid-request`, the
 * same for an unknown one). Audited as `folder.design-system.set`.
 */
const setFolderDesignSystem = protectedWrite(
  {},
  async ({ actor, params, body, requestId, writes }) => ({
    body: await writes.setFolderDesignSystem({
      actor,
      folderId: params.folderId,
      input: body,
      requestId,
    }),
  }),
);

/**
 * DG-611: DELETE /api/v1/folders/{folderId}/design-system: the same owner rule; the folder
 * then follows the nearest setting above it. Audited as `folder.design-system.clear`.
 */
const clearFolderDesignSystem = protectedDelete(
  { ifMatch: "forbidden" },
  async ({ actor, params, requestId, writes }) => ({
    body: await writes.clearFolderDesignSystem({
      actor,
      folderId: params.folderId,
      requestId,
    }),
  }),
);

/** Folder reads (DG-73 step 1) and the first folder commands (DG-57 step 2). */
export const folderRoutes = defineRoutes([
  {
    name: "folders-list",
    method: "GET",
    path: "/api/v1/folders",
    handler: listFolders,
  },
  {
    name: "folders-get",
    method: "GET",
    path: "/api/v1/folders/{folderId}",
    handler: getFolder,
  },
  {
    name: "folders-delete",
    method: "DELETE",
    path: "/api/v1/folders/{folderId}",
    handler: deleteFolder,
  },
  {
    name: "folders-rename",
    method: "PATCH",
    path: "/api/v1/folders/{folderId}",
    maxBodyBytes: FOLDER_BODY_BYTES,
    handler: renameFolder,
  },
  {
    name: "folders-create",
    method: "POST",
    path: "/api/v1/folders",
    maxBodyBytes: FOLDER_BODY_BYTES,
    handler: createFolder,
  },
  {
    name: "folder-design-system-get",
    method: "GET",
    path: "/api/v1/folders/{folderId}/design-system",
    handler: getFolderDesignSystem,
  },
  {
    name: "folder-design-system-set",
    method: "PUT",
    path: "/api/v1/folders/{folderId}/design-system",
    maxBodyBytes: FOLDER_BODY_BYTES,
    handler: setFolderDesignSystem,
  },
  {
    name: "folder-design-system-clear",
    method: "DELETE",
    path: "/api/v1/folders/{folderId}/design-system",
    handler: clearFolderDesignSystem,
  },
  {
    name: "folder-principals-search",
    method: "GET",
    path: "/api/v1/folders/{folderId}/principals",
    handler: searchPrincipals,
  },
  {
    name: "folder-grants-list",
    method: "GET",
    path: "/api/v1/folders/{folderId}/grants",
    handler: listFolderGrants,
  },
  {
    name: "folder-grants-set",
    method: "PUT",
    path: "/api/v1/folders/{folderId}/grants",
    maxBodyBytes: FOLDER_BODY_BYTES,
    handler: setFolderGrants,
  },
  {
    name: "folder-grants-preview",
    method: "POST",
    path: "/api/v1/folders/{folderId}/grants/preview",
    maxBodyBytes: FOLDER_BODY_BYTES,
    handler: previewFolderGrants,
  },
  {
    name: "folder-grants-email",
    method: "POST",
    path: "/api/v1/folders/{folderId}/grants/email",
    maxBodyBytes: SHARE_EMAIL_BODY_BYTES,
    handler: sendShareEmail,
  },
  {
    name: "document-access-get",
    method: "GET",
    path: "/api/v1/documents/{documentId}/access",
    handler: getAssetAccess,
  },
  {
    name: "document-access-set",
    method: "PUT",
    path: "/api/v1/documents/{documentId}/access",
    maxBodyBytes: FOLDER_BODY_BYTES,
    handler: setAssetAccess,
  },
  {
    name: "document-access-unreadable-parts",
    method: "POST",
    path: "/api/v1/documents/{documentId}/access/unreadable-parts",
    maxBodyBytes: SHARE_EMAIL_BODY_BYTES,
    handler: unreadableParts,
  },
  {
    name: "document-access-email",
    method: "POST",
    path: "/api/v1/documents/{documentId}/access/email",
    maxBodyBytes: SHARE_EMAIL_BODY_BYTES,
    handler: sendAssetShareEmail,
  },
]);
