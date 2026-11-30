import { defineRoutes } from "./table.mjs";
import { invalid, paginate, protectedRead, queryValue } from "./domain.mjs";
import {
  BATCH_LIMIT,
  RECENT_DEFAULT_LIMIT,
  parseWindow,
  recentBy,
  recentKind,
  recentLimit,
} from "../view-services.mjs";

/**
 * DG-205 asset views (server/managed/view-services.mjs):
 *
 * - `GET /api/v1/documents/{documentId}/views?window=30d` → `AssetViews`:
 *   total, unique viewers, counts per channel, per channel and source and
 *   per publication, last viewed, and (owners, co-owners and administrators
 *   only) the readers list.
 * - `GET /api/v1/stats/views?documentIds=a,b,...&window=30d` → `AssetViewsBatch`
 *   for up to 100 assets; an id the caller cannot open is left out.
 * - DG-379: `GET /api/v1/documents/{documentId}/changed-since-visit` with at
 *   most one of `publicationId` and `revisionId` (the view shown) →
 *   `DocumentChangedSinceVisit`: the caller's own previous view and the
 *   heading ids whose sections changed since (`changedSinceVisit`).
 *
 * - DG-487: `GET /api/v1/me/recent?limit=&kind=&by=&cursor=` (listMyRecent)
 *   → `RecentWork {items, nextCursor}`: the caller's recent work, one item
 *   per document, newest first (`recent`; the contract's "Recent work
 *   (DG-487)"). `limit` 1 to 50, default 9; sealed cursor `me.recent`.
 *
 * Browser session reads, no CSRF. The owner's own draft views are never
 * counted. `window` is `Nd` (1 to 365), default `30d`.
 */
const ADAPTER_METHODS = Object.freeze([
  "forDocument",
  "forDocuments",
  "changedSinceVisit",
]);

/**
 * - `views`: `createViewServices(config)`.
 * - `pagination`, `tenantId` (DG-487, optional together): the public cursor
 *   pagination and the configured tenant. With both and the services'
 *   `recent`, the adapter also serves GET /me/recent; without, that route
 *   is 503 and the other view routes are unchanged.
 */
export function viewsAdapter({ views, pagination, tenantId } = {}) {
  if (ADAPTER_METHODS.some((name) => typeof views?.[name] !== "function"))
    throw new Error("View routes require the view services.");
  const paged =
    typeof views.recent === "function" &&
    typeof pagination?.begin === "function" &&
    typeof pagination?.page === "function" &&
    typeof tenantId === "string" &&
    tenantId.length > 0;
  return Object.freeze({
    forDocument: (input) => views.forDocument(input),
    forDocuments: (input) => views.forDocuments(input),
    changedSinceVisit: (input) => views.changedSinceVisit(input),
    ...(paged
      ? {
          pagination,
          tenantId,
          recent: ({ actor, kind, by, position, limit }) =>
            views.recent({ actor, kind, by, position, limit }),
        }
      : {}),
  });
}

/** Presents `dependencies.viewStats` as the read service. */
function withViews(handler) {
  return (context) => {
    const views = context.dependencies?.viewStats;
    const usable =
      views &&
      ADAPTER_METHODS.every((name) => typeof views[name] === "function");
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        reads: usable ? views : undefined,
      },
    });
  };
}

/** Presents `dependencies.viewStats` as the read service when it serves the recent read. */
function withRecent(handler) {
  return (context) => {
    const views = context.dependencies?.viewStats;
    // The adapter has `recent` only with its pagination and tenant
    // (`viewsAdapter`); `paginate` refuses a missing pagination as 503.
    const usable = typeof views?.recent === "function";
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        reads: usable ? views : undefined,
      },
    });
  };
}

/** A query value through a service parser; its refusal is 400 invalid-request. */
const parsed = (parse) => (value) => {
  try {
    return parse(value);
  } catch {
    throw invalid();
  }
};

const windowValue = (value) => {
  try {
    return parseWindow(value).window;
  } catch {
    throw invalid();
  }
};
const idList = (value) => {
  const ids = value.split(",");
  if (ids.length > BATCH_LIMIT) throw invalid();
  return ids.map((id) => queryValue.uuid(id));
};

const getDocumentViews = withViews(
  protectedRead(
    { query: { window: windowValue } },
    async ({ actor, params, query, reads }) => ({
      body: await reads.forDocument({
        actor,
        documentId: params.documentId,
        window: query.window,
      }),
    }),
  ),
);

const getViewStats = withViews(
  protectedRead(
    {
      query: { documentIds: idList, window: windowValue },
      required: ["documentIds"],
    },
    async ({ actor, query, reads }) => ({
      body: await reads.forDocuments({
        actor,
        documentIds: query.documentIds,
        window: query.window,
      }),
    }),
  ),
);

const getDocumentChangedSinceVisit = withViews(
  protectedRead(
    { query: { publicationId: queryValue.uuid, revisionId: queryValue.uuid } },
    async ({ actor, params, query, reads }) => {
      if (query.publicationId !== undefined && query.revisionId !== undefined)
        throw invalid();
      return {
        body: await reads.changedSinceVisit({
          actor,
          documentId: params.documentId,
          publicationId: query.publicationId,
          revisionId: query.revisionId,
        }),
      };
    },
  ),
);

/**
 * GET /api/v1/me/recent (listMyRecent): `RecentWork`. A first page without
 * `limit` holds at most 9 items; a continuation without `limit` keeps the
 * cursor's. `kind` and `by` are bound into the cursor.
 */
const listMyRecent = withRecent(
  protectedRead(
    {
      query: {
        cursor: queryValue.cursor,
        limit: parsed(recentLimit),
        kind: parsed(recentKind),
        by: parsed(recentBy),
      },
    },
    async ({ actor, query, reads }) => {
      const filters = { kind: query.kind ?? null, by: query.by ?? null };
      return {
        body: await paginate({
          actor,
          reads,
          purpose: "me.recent",
          filters,
          query: {
            cursor: query.cursor,
            limit:
              query.limit ??
              (query.cursor === undefined ? RECENT_DEFAULT_LIMIT : undefined),
          },
          list: ({ position, limit }) =>
            reads.recent({
              actor,
              kind: filters.kind,
              by: filters.by,
              position,
              limit,
            }),
        }),
      };
    },
  ),
);

export const viewRoutes = defineRoutes([
  {
    name: "me-recent",
    method: "GET",
    path: "/api/v1/me/recent",
    handler: listMyRecent,
  },
  {
    name: "documents-views",
    method: "GET",
    path: "/api/v1/documents/{documentId}/views",
    handler: getDocumentViews,
  },
  {
    name: "documents-changed-since-visit",
    method: "GET",
    path: "/api/v1/documents/{documentId}/changed-since-visit",
    handler: getDocumentChangedSinceVisit,
  },
  {
    name: "stats-views",
    method: "GET",
    path: "/api/v1/stats/views",
    handler: getViewStats,
  },
]);
