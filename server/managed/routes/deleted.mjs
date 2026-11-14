import { defineRoutes } from "./table.mjs";
import { TransportError } from "./transport.mjs";
import { folderBlockedMessage } from "../folder-trash.mjs";
import {
  paginate,
  protectedDelete,
  protectedRead,
  protectedWrite,
  queryValue,
  writeError,
} from "./domain.mjs";

/**
 * Soft deletion and tombstone recovery over HTTP (DG-65 step 2): the four
 * contract operations `softDeleteDocument`, `listDeletedDocuments`,
 * `getDeletedDocument` and `restoreDeletedDocument`. Mounted through
 * `routes/index.mjs`; composition supplies `dependencies.deletions =
 * deletionAdapter(...)`.
 *
 * Nothing here evaluates policy. Every operation goes through
 * `createDeletionServices`, which rechecks the session (read-only during
 * outage grace), evaluates `document.delete`, `document.deleted.read` or
 * `document.restore` in its own transaction, enforces the If-Match on the
 * locked row and audits in the same transaction. Unknown, active and
 * inaccessible documents are one 404 `not-found`. Permanent purge does not
 * exist (gate G-RETENTION).
 *
 * GitHub #16 adds the folders in the Trash: `listDeletedFolders`,
 * `getDeletedFolder` and `restoreDeletedFolder`, decided as `folder.delete`
 * of that Trash entry by the same services (a folder goes to the Trash
 * through `deleteFolder` in routes/folders.mjs).
 */

/** Restore body is exactly `{}`; 1 KiB is ample headroom for whitespace. */
export const RESTORE_BODY_BYTES = 1024;

/**
 * Transport-facing adapter over the policy-checked deletion services.
 *
 * - `deletionServices`: `createDeletionServices(serviceConfig)`.
 * - `pagination`: the public cursor pagination (the same keyring as the read
 *   adapter's `pagination`).
 * - `tenantId`: the configured tenant, bound into every cursor.
 *
 * `listDeleted` returns the service's internal page unchanged, including the
 * `policyVersion` its own read transaction evaluated, which `paginate` binds
 * into the next cursor and checks against the presented one.
 */
export function deletionAdapter({
  deletionServices,
  pagination,
  tenantId,
} = {}) {
  if (
    !deletionServices ||
    ![
      "deleteDocument",
      "deletedDocument",
      "scanDeleted",
      "restoreDeleted",
      "deletedFolder",
      "scanDeletedFolders",
      "restoreDeletedFolder",
    ].every((name) => typeof deletionServices[name] === "function") ||
    typeof pagination?.begin !== "function" ||
    typeof pagination?.page !== "function" ||
    typeof tenantId !== "string" ||
    !tenantId
  )
    throw new Error("Invalid managed deletion adapter configuration.");
  return Object.freeze({
    tenantId,
    pagination,
    softDelete: ({ actor, documentId, ifMatch, requestId }) =>
      deletionServices.deleteDocument({
        actor,
        documentId,
        ifMatch,
        requestId,
      }),
    getDeleted: ({ actor, documentId }) =>
      deletionServices.deletedDocument({ actor, documentId }),
    listDeleted: ({ actor, folderId, position, limit }) =>
      deletionServices.scanDeleted({
        actor,
        filters: folderId ? { folderId } : {},
        position,
        limit,
      }),
    restoreDeleted: ({ actor, documentId, input, ifMatch, requestId }) =>
      deletionServices.restoreDeleted({
        actor,
        documentId,
        input,
        ifMatch,
        requestId,
      }),
    getDeletedFolder: ({ actor, folderId }) =>
      deletionServices.deletedFolder({ actor, folderId }),
    listDeletedFolders: ({ actor, position, limit }) =>
      deletionServices.scanDeletedFolders({ actor, position, limit }),
    restoreDeletedFolder: ({ actor, folderId, input, ifMatch, requestId }) =>
      deletionServices.restoreDeletedFolder({
        actor,
        folderId,
        input,
        ifMatch,
        requestId,
      }),
  });
}

// The deletion adapter stands in for the read/write adapter the shared
// wrappers expect, so their ordered checks (cookie 401, then services 503,
// then CSRF, identity, parameters, headers) apply unchanged and a missing
// adapter fails closed as 503.
const withDeletions = (wrapped, slot) => (context) =>
  wrapped({
    ...context,
    dependencies: {
      ...context.dependencies,
      [slot]: context.dependencies?.deletions,
    },
  });

/** DELETE /api/v1/documents/{documentId}: softDeleteDocument, 204 + ETag. */
const softDeleteDocument = protectedDelete(
  { service: "deletions" },
  async ({ actor, params, ifMatch, requestId, deletions }) => {
    const { etag } = await deletions.softDelete({
      actor,
      documentId: params.documentId,
      ifMatch,
      requestId,
    });
    return { etag };
  },
);

/**
 * GET /api/v1/deleted-documents[?folderId]: listDeletedDocuments. Sealed
 * cursor pages of tombstones the caller may currently restore; others are
 * silently absent.
 */
const listDeletedDocuments = withDeletions(
  protectedRead(
    {
      query: {
        cursor: queryValue.cursor,
        limit: queryValue.limit,
        folderId: queryValue.uuid,
      },
    },
    async ({ actor, query, reads: deletions }) => {
      const filters = { folderId: query.folderId ?? null };
      return {
        body: await paginate({
          actor,
          reads: deletions,
          purpose: "deleted-documents.list",
          filters,
          query,
          list: ({ position, limit }) =>
            deletions.listDeleted({
              actor,
              folderId: filters.folderId,
              position,
              limit,
            }),
        }),
      };
    },
  ),
  "reads",
);

/** GET /api/v1/deleted-documents/{documentId}: DeletedDocumentItem + ETag. */
const getDeletedDocument = withDeletions(
  protectedRead({}, async ({ actor, params, reads: deletions }) => {
    const { value, etag } = await deletions.getDeleted({
      actor,
      documentId: params.documentId,
    });
    return { body: value, etag };
  }),
  "reads",
);

/**
 * POST /api/v1/documents/{documentId}/restore-deleted: exact `{}` body under
 * the tombstone's If-Match. 200 Document with the new aggregate ETag; the
 * same document identity, owner, revisions and lineage are restored.
 */
const restoreDeletedDocument = withDeletions(
  protectedWrite(
    { ifMatch: "required" },
    async ({ actor, params, body, ifMatch, requestId, writes: deletions }) => {
      const { value, etag } = await deletions.restoreDeleted({
        actor,
        documentId: params.documentId,
        input: body,
        ifMatch,
        requestId,
      });
      return { body: value, etag };
    },
  ),
  "writes",
);

/**
 * GET /api/v1/deleted-folders: listDeletedFolders (GitHub #16). Sealed
 * cursor pages of the folders in the Trash the caller may restore; others
 * are silently absent.
 */
const listDeletedFolders = withDeletions(
  protectedRead(
    { query: { cursor: queryValue.cursor, limit: queryValue.limit } },
    async ({ actor, query, reads: deletions }) => ({
      body: await paginate({
        actor,
        reads: deletions,
        purpose: "deleted-folders.list",
        filters: {},
        query,
        list: ({ position, limit }) =>
          deletions.listDeletedFolders({ actor, position, limit }),
      }),
    }),
  ),
  "reads",
);

/** GET /api/v1/deleted-folders/{folderId}: DeletedFolderItem + ETag. */
const getDeletedFolder = withDeletions(
  protectedRead({}, async ({ actor, params, reads: deletions }) => {
    const { value, etag } = await deletions.getDeletedFolder({
      actor,
      folderId: params.folderId,
    });
    return { body: value, etag };
  }),
  "reads",
);

/**
 * Failures of restoreDeletedFolder: a folder inside that is not the
 * caller's is 409 `conflict` with a message that only counts it (GitHub
 * #16); everything else maps as for any command.
 */
export function restoreDeletedFolderError(error) {
  if (error?.name === "StoreError" && error.code === "folder-blocked")
    return new TransportError(
      409,
      "conflict",
      folderBlockedMessage(error.blockers),
    );
  return writeError(error);
}

/**
 * POST /api/v1/folders/{folderId}/restore-deleted: exact `{}` body under the
 * If-Match of getDeletedFolder. 200 Folder with its new ETag; the folder
 * comes back with everything that was deleted with it.
 */
const restoreDeletedFolder = withDeletions(
  protectedWrite(
    { ifMatch: "required", mapError: restoreDeletedFolderError },
    async ({ actor, params, body, ifMatch, requestId, writes: deletions }) => {
      const { value, etag } = await deletions.restoreDeletedFolder({
        actor,
        folderId: params.folderId,
        input: body,
        ifMatch,
        requestId,
      });
      return { body: value, etag };
    },
  ),
  "writes",
);

/** Soft deletion and tombstone recovery routes (DG-65 step 2, GitHub #16). */
export const deletionRoutes = defineRoutes([
  {
    name: "documents-delete",
    method: "DELETE",
    path: "/api/v1/documents/{documentId}",
    handler: softDeleteDocument,
  },
  {
    name: "deleted-documents-list",
    method: "GET",
    path: "/api/v1/deleted-documents",
    handler: listDeletedDocuments,
  },
  {
    name: "deleted-documents-get",
    method: "GET",
    path: "/api/v1/deleted-documents/{documentId}",
    handler: getDeletedDocument,
  },
  {
    name: "documents-restore-deleted",
    method: "POST",
    path: "/api/v1/documents/{documentId}/restore-deleted",
    maxBodyBytes: RESTORE_BODY_BYTES,
    handler: restoreDeletedDocument,
  },
  {
    name: "deleted-folders-list",
    method: "GET",
    path: "/api/v1/deleted-folders",
    handler: listDeletedFolders,
  },
  {
    name: "deleted-folders-get",
    method: "GET",
    path: "/api/v1/deleted-folders/{folderId}",
    handler: getDeletedFolder,
  },
  {
    name: "folders-restore-deleted",
    method: "POST",
    path: "/api/v1/folders/{folderId}/restore-deleted",
    maxBodyBytes: RESTORE_BODY_BYTES,
    handler: restoreDeletedFolder,
  },
]);
