import { defineRoutes } from "./table.mjs";
import { TransportError } from "./transport.mjs";
import {
  conflict,
  invalid,
  protectedRead,
  protectedWrite,
  queryValue,
  writeError,
} from "./domain.mjs";

/**
 * DG-543: merging one whiteboard into another (server/managed/whiteboard-merge-services.mjs).
 *
 * - `GET /api/v1/documents/{documentId}/whiteboard-merge-preview?targetDocumentId=` what merging board
 *   `documentId` into the target would do: the documents it updates, those that stay as they
 *   are, and every blocker.
 * - `POST /api/v1/whiteboard-merges` (`{ sourceDocumentId, targetDocumentId }`) starts the
 *   merge, or continues the one already running into the same target, and runs its stages.
 * - `GET /api/v1/whiteboard-merges/{mergeId}`, and `POST .../resume` and `.../abandon`.
 * - `GET /api/v1/documents/{documentId}/whiteboard-merges` the unfinished merges of a board.
 * - `GET /api/v1/documents/{documentId}/whiteboard-merged-into[?scope=]` where a retired board went, for a
 *   reader of the board it went into, with the part a link names (`scope`, JSON) moved with it.
 *
 * Nothing here evaluates policy: the service decides each request, and anything the caller may
 * not see or do is 404 `not-found`. Writes take no If-Match: a merge's stages are idempotent.
 */
export const WHITEBOARD_MERGE_BODY_BYTES = 4 * 1024;

const METHODS = Object.freeze([
  "preview",
  "start",
  "resume",
  "abandon",
  "status",
  "unfinished",
  "forward",
]);

/** Presents `dependencies.whiteboardMerges` as both the read and the write service. */
function withMerges(handler) {
  return (context) => {
    const merges = context.dependencies?.whiteboardMerges;
    const usable =
      merges && METHODS.every((name) => typeof merges[name] === "function");
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        reads: usable ? merges : undefined,
        writes: usable ? merges : undefined,
      },
    });
  };
}

/** Why a merge cannot go ahead, for the person who may do it (everyone else gets 404). */
export const MERGE_REFUSALS = Object.freeze({
  "same-board": "A board cannot be merged into itself.",
  "already-merging":
    "This board is already being merged into another board. Finish or stop that merge first.",
  "target-merging":
    "The board to merge into is itself being merged into another board. Finish or stop that merge first.",
  "source-receiving":
    "Another board is still being merged into this one. Finish or stop that merge first.",
  "too-many-references":
    "Too many documents use this board to check them all. Remove some of its uses first.",
  invalid:
    "One of the boards cannot be read as a whiteboard. Fix it in the editor first.",
});

export function mergeError(error) {
  if (error?.name === "StoreError" && error.code === "whiteboard-merge-refused")
    return Object.hasOwn(MERGE_REFUSALS, error.reason ?? "")
      ? new TransportError(409, "conflict", MERGE_REFUSALS[error.reason])
      : conflict();
  return writeError(error);
}

/** A scope as JSON in the query, as `readScopeInput` takes it. */
const scopeQuery = (value) => {
  if (value.length > 1024) throw invalid();
  try {
    return JSON.parse(value);
  } catch {
    throw invalid();
  }
};

const preview = withMerges(
  protectedRead(
    {
      query: { targetDocumentId: queryValue.uuid },
      required: ["targetDocumentId"],
      mapError: mergeError,
    },
    async ({ actor, params, query, reads }) => ({
      body: await reads.preview({
        actor,
        sourceDocumentId: params.documentId,
        targetDocumentId: query.targetDocumentId,
      }),
    }),
  ),
);

/** The start body: exactly the two board IDs. */
function startInput(body) {
  if (
    body === null ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some(
      (key) => !["sourceDocumentId", "targetDocumentId"].includes(key),
    ) ||
    typeof body.sourceDocumentId !== "string" ||
    typeof body.targetDocumentId !== "string"
  )
    throw invalid();
  return body;
}

/** A body with nothing in it (`{}`). */
function emptyInput(body) {
  if (
    body === null ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).length > 0
  )
    throw invalid();
}

const start = withMerges(
  protectedWrite(
    { mapError: mergeError },
    async ({ actor, body, requestId, writes }) => {
      const { sourceDocumentId, targetDocumentId } = startInput(body);
      return {
        body: await writes.start({
          actor,
          sourceDocumentId,
          targetDocumentId,
          requestId,
        }),
      };
    },
  ),
);

const status = withMerges(
  protectedRead({ mapError: mergeError }, async ({ actor, params, reads }) => ({
    body: await reads.status({ actor, mergeId: params.mergeId }),
  })),
);

const resume = withMerges(
  protectedWrite(
    { mapError: mergeError },
    async ({ actor, params, body, requestId, writes }) => {
      emptyInput(body);
      return {
        body: await writes.resume({
          actor,
          mergeId: params.mergeId,
          requestId,
        }),
      };
    },
  ),
);

const abandon = withMerges(
  protectedWrite(
    { mapError: mergeError },
    async ({ actor, params, body, requestId, writes }) => {
      emptyInput(body);
      return {
        body: await writes.abandon({
          actor,
          mergeId: params.mergeId,
          requestId,
        }),
      };
    },
  ),
);

const unfinished = withMerges(
  protectedRead({ mapError: mergeError }, async ({ actor, params, reads }) => ({
    body: await reads.unfinished({ actor, documentId: params.documentId }),
  })),
);

const forward = withMerges(
  protectedRead(
    { query: { scope: scopeQuery }, mapError: mergeError },
    async ({ actor, params, query, reads }) => ({
      body: await reads.forward({
        actor,
        documentId: params.documentId,
        ...(query.scope === undefined ? {} : { scope: query.scope }),
      }),
    }),
  ),
);

export const whiteboardMergeRoutes = defineRoutes([
  {
    name: "whiteboard-merge-preview",
    method: "GET",
    path: "/api/v1/documents/{documentId}/whiteboard-merge-preview",
    handler: preview,
  },
  {
    name: "whiteboard-merges-start",
    method: "POST",
    path: "/api/v1/whiteboard-merges",
    maxBodyBytes: WHITEBOARD_MERGE_BODY_BYTES,
    handler: start,
  },
  {
    name: "whiteboard-merges-get",
    method: "GET",
    path: "/api/v1/whiteboard-merges/{mergeId}",
    handler: status,
  },
  {
    name: "whiteboard-merges-resume",
    method: "POST",
    path: "/api/v1/whiteboard-merges/{mergeId}/resume",
    maxBodyBytes: WHITEBOARD_MERGE_BODY_BYTES,
    handler: resume,
  },
  {
    name: "whiteboard-merges-abandon",
    method: "POST",
    path: "/api/v1/whiteboard-merges/{mergeId}/abandon",
    maxBodyBytes: WHITEBOARD_MERGE_BODY_BYTES,
    handler: abandon,
  },
  {
    name: "whiteboard-merges-unfinished",
    method: "GET",
    path: "/api/v1/documents/{documentId}/whiteboard-merges",
    handler: unfinished,
  },
  {
    name: "whiteboard-merged-into",
    method: "GET",
    path: "/api/v1/documents/{documentId}/whiteboard-merged-into",
    handler: forward,
  },
]);
