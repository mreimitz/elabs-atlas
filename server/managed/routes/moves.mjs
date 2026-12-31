import { defineRoutes } from "./table.mjs";
import { conflict, protectedWrite, writeError } from "./domain.mjs";
import { validateRequest } from "../service-context.mjs";

/**
 * Folder and document moves over HTTP (DG-73 step 4): the four contract
 * operations `previewfoldersMove`, `movefolders`, `previewdocumentsMove` and
 * `movedocuments`.
 *
 * Mounted from `routes/index.mjs`; composition builds `dependencies.moves =
 * moveAdapter({ moveServices: createMoveServices(serviceConfig) })`.
 *
 * Nothing here evaluates policy. `createMoveServices` rechecks the session
 * (read-only during outage grace), evaluates `resource.move` for the source,
 * the destination, the complete subtree and every retained revision and
 * publication in its own transaction, persists the preview bound to actor,
 * session, identity, policy epoch, both versions and a proof digest, and on
 * commit repeats all of it under row locks, checks both ETags, consumes the
 * preview once and audits `resource.move` in the same transaction. A
 * missing, unreadable or unmanageable source or destination is 404
 * `not-found`. A move that widens the audience needs `acknowledgeExposure`
 * at commit (else 409 `conflict`); a move that would expose another person's
 * unpublished revisions is 409 `conflict` even when acknowledged. Both
 * exposure refusals are evaluated last, after every authority check.
 *
 * The preview body is the service's `MovePreview` unchanged, including
 * `broadensAccess`, `blockedRestrictedHistory` and `opensDrafts`: the route
 * never computes, defaults or drops an exposure flag.
 */

/**
 * Move bodies are at most 16 KiB. A MovePreviewRequest is one UUID; a
 * MoveRequest is two UUIDs, one ETag of at most 256 characters and a
 * boolean (under 500 bytes compact). The rest is whitespace headroom.
 */
export const MOVE_BODY_BYTES = 16 * 1024;

const ADAPTER_METHODS = Object.freeze(["previewMove", "commitMove"]);

/**
 * Transport-facing move adapter over `createMoveServices`.
 *
 * - `previewMove` validates the strict `MovePreviewRequest` body (the
 *   service takes only `destinationFolderId`, so unknown members are refused
 *   here rather than silently ignored) and calls `moveServices.preview`. It
 *   returns the `MovePreview` value.
 * - `commitMove` passes the `MoveRequest` body unchanged to
 *   `moveServices.commit`, which validates it strictly, and returns
 *   `{value, etag}`.
 */
export function moveAdapter({ moveServices } = {}) {
  if (
    typeof moveServices?.preview !== "function" ||
    typeof moveServices?.commit !== "function"
  )
    throw new Error("Move routes require move services.");
  return Object.freeze({
    previewMove: async ({ actor, kind, resourceId, input, requestId }) => {
      validateRequest("MovePreviewRequest", input);
      return moveServices.preview({
        actor,
        kind,
        resourceId,
        destinationFolderId: input.destinationFolderId,
        requestId,
      });
    },
    commitMove: ({ actor, kind, resourceId, input, ifMatch, requestId }) =>
      moveServices.commit({
        actor,
        kind,
        resourceId,
        input,
        ifMatch,
        requestId,
      }),
  });
}

/**
 * The contract declares no 412 or 428 for a preview: it takes no
 * precondition. Should the service ever raise one, it is a concurrent change
 * (409 `conflict`). Everything else maps as for any command.
 */
export function previewError(error) {
  if (
    error?.name === "StoreError" &&
    ["precondition-failed", "precondition-required"].includes(error.code)
  )
    return conflict();
  return writeError(error);
}

/**
 * Presents `dependencies.moves` as the wrapper's write service, so the
 * shared order applies unchanged (cookie 401, adapter 503, exact Origin and
 * session-bound CSRF 403, identity recheck, canonical UUID path, empty query,
 * no Idempotency-Key, If-Match rule, JSON body) and a missing or incomplete
 * adapter is 503 before any Origin, CSRF or body work.
 */
function withMoves(handler) {
  return (context) => {
    const moves = context.dependencies?.moves;
    const usable =
      moves &&
      ADAPTER_METHODS.every((name) => typeof moves[name] === "function");
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        writes: usable ? moves : undefined,
      },
    });
  };
}

/**
 * POST .../move-preview: strict MovePreviewRequest, no If-Match. 200
 * MovePreview without a response ETag (the source and destination ETags are
 * in the body). A successful preview stores a short-lived preview row; it
 * changes no folder, document, grant or audit row.
 */
function previewRoute(kind, param) {
  return withMoves(
    protectedWrite(
      { ifMatch: "forbidden", mapError: previewError },
      async ({ actor, params, body, requestId, writes }) => ({
        body: await writes.previewMove({
          actor,
          kind,
          resourceId: params[param],
          input: body,
          requestId,
        }),
      }),
    ),
  );
}

/**
 * POST .../move: strict MoveRequest under the source If-Match (absent 428,
 * malformed 400, stale 412). The body names the preview, the destination and
 * the destination ETag the preview returned. 200 Folder or Document with the
 * new aggregate ETag. A consumed, expired, foreign or otherwise stale preview
 * is 409 `conflict`; preview again.
 */
function commitRoute(kind, param) {
  return withMoves(
    protectedWrite(
      { ifMatch: "required" },
      async ({ actor, params, body, ifMatch, requestId, writes }) => {
        const { value, etag } = await writes.commitMove({
          actor,
          kind,
          resourceId: params[param],
          input: body,
          ifMatch,
          requestId,
        });
        return { body: value, etag };
      },
    ),
  );
}

/** Move preview and commit routes (DG-73 step 4). */
export const moveRoutes = defineRoutes([
  {
    name: "folders-move-preview",
    method: "POST",
    path: "/api/v1/folders/{folderId}/move-preview",
    maxBodyBytes: MOVE_BODY_BYTES,
    handler: previewRoute("folder", "folderId"),
  },
  {
    name: "folders-move",
    method: "POST",
    path: "/api/v1/folders/{folderId}/move",
    maxBodyBytes: MOVE_BODY_BYTES,
    handler: commitRoute("folder", "folderId"),
  },
  {
    name: "documents-move-preview",
    method: "POST",
    path: "/api/v1/documents/{documentId}/move-preview",
    maxBodyBytes: MOVE_BODY_BYTES,
    handler: previewRoute("document", "documentId"),
  },
  {
    name: "documents-move",
    method: "POST",
    path: "/api/v1/documents/{documentId}/move",
    maxBodyBytes: MOVE_BODY_BYTES,
    handler: commitRoute("document", "documentId"),
  },
]);
