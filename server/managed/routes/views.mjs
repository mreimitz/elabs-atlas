import { defineRoutes } from "./table.mjs";
import { invalid, protectedRead, queryValue } from "./domain.mjs";
import { BATCH_LIMIT, parseWindow } from "../view-services.mjs";

/**
 * DG-205 asset views (server/managed/view-services.mjs):
 *
 * - `GET /api/v1/documents/{documentId}/views?window=30d` → `AssetViews`:
 *   total, unique viewers, counts per channel, per channel and source and
 *   per publication, last viewed, and (owners, co-owners and administrators
 *   only) the readers list.
 * - `GET /api/v1/stats/views?documentIds=a,b,...&window=30d` → `AssetViewsBatch`
 *   for up to 100 assets; an id the caller cannot open is left out.
 *
 * Browser session reads, no CSRF. The owner's own draft views are never
 * counted. `window` is `Nd` (1 to 365), default `30d`.
 */
const ADAPTER_METHODS = Object.freeze(["forDocument", "forDocuments"]);

/** - `views`: `createViewServices(config)`. */
export function viewsAdapter({ views } = {}) {
  if (ADAPTER_METHODS.some((name) => typeof views?.[name] !== "function"))
    throw new Error("View routes require the view services.");
  return Object.freeze({
    forDocument: (input) => views.forDocument(input),
    forDocuments: (input) => views.forDocuments(input),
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

export const viewRoutes = defineRoutes([
  {
    name: "documents-views",
    method: "GET",
    path: "/api/v1/documents/{documentId}/views",
    handler: getDocumentViews,
  },
  {
    name: "stats-views",
    method: "GET",
    path: "/api/v1/stats/views",
    handler: getViewStats,
  },
]);
