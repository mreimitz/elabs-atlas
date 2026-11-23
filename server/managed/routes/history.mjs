import { defineRoutes } from "./table.mjs";
import {
  invalid,
  paginate,
  protectedRead,
  protectedWrite,
  queryValue,
  writeError,
} from "./domain.mjs";
import { TransportError } from "./transport.mjs";

/**
 * DG-77 history routes: compare two revisions, read one revision's pinned
 * render snapshot, and restore a historical revision as a new revision.
 *
 * Handlers read the transport-facing `dependencies.history` adapter built by
 * `historyAdapter`. They reuse `protectedRead`/`protectedWrite` unchanged by
 * presenting that adapter as the wrapper's `reads`/`writes` service, so the
 * wrappers' request order, CSRF/Origin check, If-Match handling, body reading
 * and error mapping apply exactly as on the document routes, and a missing
 * history adapter is the same 503 as missing read or write services (after
 * the 401 for a missing session cookie). Nothing here evaluates policy: every
 * method delegates to a policy-checked service that authenticates and
 * authorizes in its own transaction.
 */

/**
 * RestoreRequest bodies: two UUIDs and a summary of at most 4,000 characters
 * (at most 24,000 bytes even when every character is JSON-escaped), plus
 * headroom. Equal to the server's default body limit.
 */
export const RESTORE_BODY_BYTES = 64 * 1024;

const ADAPTER_METHODS = Object.freeze([
  "compareRevisions",
  "revisionSnapshot",
  "restoreRevision",
]);

/**
 * Transport-facing history adapter. Each method delegates to one
 * policy-checked service and passes exactly the fields that service accepts:
 *
 * - `compareRevisions` -> `historyServices.compare` (history.read on both
 *   revisions; exact YAML diff plus bounded structural changes);
 * - `revisionSnapshot` -> `readServices.revisionSnapshot` (history.read with
 *   the revision's pinned dependency closure);
 * - `restoreRevision` -> `contentServices.restoreRevision` (history.restore;
 *   appends the selected historical content as a new revision with restore
 *   provenance under the document If-Match and expected head; returns
 *   `{value, etag}`).
 *
 * All three services are required; a missing one is a composition error.
 */
export function historyAdapter({
  historyServices,
  contentServices,
  readServices,
} = {}) {
  if (
    typeof historyServices?.compare !== "function" ||
    typeof contentServices?.restoreRevision !== "function" ||
    typeof readServices?.revisionSnapshot !== "function"
  )
    throw new Error(
      "History routes require history, content and read services.",
    );
  return Object.freeze({
    compareRevisions: ({
      actor,
      documentId,
      baseRevisionId,
      targetRevisionId,
    }) =>
      historyServices.compare({
        actor,
        documentId,
        baseRevisionId,
        targetRevisionId,
      }),
    revisionSnapshot: ({ actor, documentId, revisionId, partial }) =>
      readServices.revisionSnapshot({
        actor,
        documentId,
        revisionId,
        ...(partial === true ? { partial } : {}),
      }),
    restoreRevision: ({ actor, documentId, input, ifMatch, requestId }) =>
      contentServices.restoreRevision({
        actor,
        documentId,
        input,
        ifMatch,
        requestId,
      }),
  });
}

/**
 * Summary edits: one summary of at most 4,000 characters, as RESTORE_BODY_BYTES.
 */
export const SUMMARY_EDIT_BODY_BYTES = 64 * 1024;

const TIMELINE_METHODS = Object.freeze([
  "listHistory",
  "editSummary",
  "compareHistory",
]);

/**
 * DG-212 history timeline adapter, separate from `historyAdapter` so the
 * DG-77 adapter and the MCP history tools stay exactly as they are:
 *
 * - `listHistory` -> `historyServices.list` (history.read and the authoring
 *   rule on the document and on every listed revision);
 * - `editSummary` -> `historyServices.editSummary` (history.restore, the
 *   authoring rule, then the revision's author, the document's owner or a
 *   folder owner);
 * - `compareHistory` -> `historyServices.compareHistory` (history.read on
 *   both revisions).
 *
 * `tenantId` and `pagination` are the read adapter's, for public cursors.
 */
export function historyTimelineAdapter({
  historyServices,
  tenantId,
  pagination,
} = {}) {
  if (
    typeof historyServices?.list !== "function" ||
    typeof historyServices.editSummary !== "function" ||
    typeof historyServices.compareHistory !== "function"
  )
    throw new Error("History timeline routes require the history services.");
  return Object.freeze({
    tenantId,
    pagination,
    listHistory: ({ actor, documentId, position, limit, filter, q }) =>
      historyServices.list({
        actor,
        documentId,
        position,
        limit,
        ...(filter === undefined ? {} : { filter }),
        ...(q === undefined ? {} : { q }),
      }),
    editSummary: ({ actor, documentId, revisionId, input, requestId }) =>
      historyServices.editSummary({
        actor,
        documentId,
        revisionId,
        input,
        requestId,
      }),
    compareHistory: ({ actor, documentId, fromRevisionId, toRevisionId }) =>
      historyServices.compareHistory({
        actor,
        documentId,
        fromRevisionId,
        toRevisionId,
      }),
  });
}

/** Presents `dependencies.historyTimeline` as the wrapper's service for `slot`. */
function withTimeline(slot, handler) {
  return (context) => {
    const timeline = context.dependencies?.historyTimeline;
    const usable =
      timeline &&
      TIMELINE_METHODS.every((name) => typeof timeline[name] === "function");
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        [slot]: usable ? timeline : undefined,
      },
    });
  };
}

/**
 * The history search text (`q`): at most 200 characters (the schema's
 * maxLength and the service's bound), no control characters. Refused here,
 * before the cursor binds it. The MCP history facade (DG-335) applies the same
 * rule.
 */
const MAX_HISTORY_QUERY = 200;
export function historyQuery(value) {
  if (
    value.length > MAX_HISTORY_QUERY ||
    [...value].some((ch) => ch.codePointAt(0) < 32)
  )
    throw invalid();
  return value;
}

/**
 * GET /api/v1/documents/{documentId}/history (listHistory): `HistoryPage`,
 * newest first, with `filter` (all, published, comments, mine) and `q`.
 * The cursor binds the document, the filter and the query.
 */
const listHistory = withTimeline(
  "reads",
  protectedRead(
    {
      query: {
        cursor: queryValue.cursor,
        limit: queryValue.limit,
        filter: queryValue.oneOf("all", "published", "comments", "mine"),
        q: historyQuery,
      },
    },
    async ({ actor, params, query, reads }) => {
      const filter = query.filter ?? "all";
      const q = query.q ?? "";
      return {
        body: await paginate({
          actor,
          reads,
          purpose: "history.list",
          filters: { documentId: params.documentId, filter, q },
          query,
          list: ({ position, limit }) =>
            reads.listHistory({
              actor,
              documentId: params.documentId,
              position,
              limit,
              filter,
              q: q === "" ? null : q,
            }),
        }),
      };
    },
  ),
);

/**
 * A contributor who is neither the revision's author, the document's owner
 * nor a folder owner is 403 `forbidden` (the service decides after the
 * authoring check, so the document is already known to them); everything
 * else as `writeError`. Exported for the DG-335 MCP history facade, which
 * maps its summary edits with this same mapper.
 */
export function summaryEditError(error) {
  if (error?.name === "StoreError" && error.code === "forbidden")
    return new TransportError(
      403,
      "forbidden",
      "You may not change this summary.",
    );
  return writeError(error);
}

/**
 * PATCH /api/v1/documents/{documentId}/history/{revisionId}
 * (editRevisionSummary): strict `SummaryEditRequest`; 200 `HistoryEntry`.
 * No If-Match: the revision is immutable and every edit is a new row.
 */
const editRevisionSummary = withTimeline(
  "writes",
  protectedWrite(
    { status: 200, ifMatch: "forbidden", mapError: summaryEditError },
    async ({ actor, params, body, requestId, writes }) => ({
      body: await writes.editSummary({
        actor,
        documentId: params.documentId,
        revisionId: params.revisionId,
        input: body,
        requestId,
      }),
    }),
  ),
);

/**
 * GET /api/v1/documents/{documentId}/history/compare?from&to
 * (compareHistory): `HistoryCompare`. Both are required canonical UUIDs.
 */
const compareHistory = withTimeline(
  "reads",
  protectedRead(
    {
      query: { from: queryValue.uuid, to: queryValue.uuid },
      required: ["from", "to"],
    },
    async ({ actor, params, query, reads }) => ({
      body: await reads.compareHistory({
        actor,
        documentId: params.documentId,
        fromRevisionId: query.from,
        toRevisionId: query.to,
      }),
    }),
  ),
);

/** Presents `dependencies.history` as the wrapper's service for `slot`. */
function withHistory(slot, handler) {
  return (context) => {
    const history = context.dependencies?.history;
    const usable =
      history &&
      ADAPTER_METHODS.every((name) => typeof history[name] === "function");
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        [slot]: usable ? history : undefined,
      },
    });
  };
}

/**
 * GET /api/v1/documents/{documentId}/compare?baseRevisionId&targetRevisionId
 * (compareRevisions): `Compare` of two revisions of one document. Both query
 * parameters are required canonical UUIDs; any other key is 400. No ETag.
 */
const compareRevisions = withHistory(
  "reads",
  protectedRead(
    {
      query: {
        baseRevisionId: queryValue.uuid,
        targetRevisionId: queryValue.uuid,
      },
      required: ["baseRevisionId", "targetRevisionId"],
    },
    async ({ actor, params, query, reads }) => ({
      body: await reads.compareRevisions({
        actor,
        documentId: params.documentId,
        baseRevisionId: query.baseRevisionId,
        targetRevisionId: query.targetRevisionId,
      }),
    }),
  ),
);

/**
 * GET /api/v1/documents/{documentId}/revisions/{revisionId}/snapshot
 * (getRevisionSnapshot): the revision's `RenderSnapshot` resolved from its
 * pinned dependency manifest. No query parameters. DG-301: a
 * part the reader cannot read (shared on its own, without that part) does
 * not fail the read; it arrives in `components` or `catalog` only as
 * `{reference, unavailable: true}`. DG-338: conditional, under the tag of
 * this reader's body, so two readers who see different parts get different
 * tags.
 */
const getRevisionSnapshot = withHistory(
  "reads",
  protectedRead({ conditional: true }, async ({ actor, params, reads }) => ({
    body: await reads.revisionSnapshot({
      actor,
      documentId: params.documentId,
      revisionId: params.revisionId,
      partial: true,
    }),
  })),
);

/**
 * POST /api/v1/documents/{documentId}/restore (restoreRevision): strict
 * `RestoreRequest` under the document If-Match. 201 `Revision` (the appended
 * revision, `restoredFromRevisionId` set) with the updated document ETag.
 * Later revisions are retained. For a shared document the restore appends to
 * the authoring head only; the publication changes only through a separate
 * proposal and approval.
 */
const restoreRevision = withHistory(
  "writes",
  protectedWrite(
    { status: 201, ifMatch: "required" },
    async ({ actor, params, body, ifMatch, requestId, writes }) => {
      const { value, etag } = await writes.restoreRevision({
        actor,
        documentId: params.documentId,
        input: body,
        ifMatch,
        requestId,
      });
      return { body: value, etag };
    },
  ),
);

/** DG-77 history fragment; mounted through `routes/index.mjs`. */
export const historyRoutes = defineRoutes([
  {
    name: "documents-compare",
    method: "GET",
    path: "/api/v1/documents/{documentId}/compare",
    handler: compareRevisions,
  },
  {
    name: "documents-restore",
    method: "POST",
    path: "/api/v1/documents/{documentId}/restore",
    maxBodyBytes: RESTORE_BODY_BYTES,
    handler: restoreRevision,
  },
  {
    name: "revisions-snapshot",
    method: "GET",
    path: "/api/v1/documents/{documentId}/revisions/{revisionId}/snapshot",
    handler: getRevisionSnapshot,
  },
]);

/** DG-212 history timeline fragment; mounted through `routes/index.mjs`. */
export const historyTimelineRoutes = defineRoutes([
  {
    name: "documents-history",
    method: "GET",
    path: "/api/v1/documents/{documentId}/history",
    handler: listHistory,
  },
  {
    name: "documents-history-compare",
    method: "GET",
    path: "/api/v1/documents/{documentId}/history/compare",
    handler: compareHistory,
  },
  {
    name: "documents-history-summary",
    method: "PATCH",
    path: "/api/v1/documents/{documentId}/history/{revisionId}",
    maxBodyBytes: SUMMARY_EDIT_BODY_BYTES,
    handler: editRevisionSummary,
  },
]);
