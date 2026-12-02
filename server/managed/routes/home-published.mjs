import { defineRoutes } from "./table.mjs";
import { invalid, protectedRead } from "./domain.mjs";

/**
 * DG-495 "Your published work" on Home (server/managed/home-published-services.mjs):
 *
 * - `GET /api/v1/me/published?limit=` → 200 `{ items }`, the caller's live
 *   publications, the most viewed in the last 30 days first, each
 *   `{ documentId, title, kind, views30d, mcpReads30d, openComments, usedIn }`;
 *   `limit` 1 to 10, default 3 (any other value or query key is 400). A
 *   person without a publication gets `{ items: [] }`.
 *
 * Browser session only, as every /api/v1/me route: the session cookie (401),
 * the adapter (503), identity recheck (401/503), the query (400). The adapter
 * never forwards `apiKey`, and no MCP tool reaches this read (lead ruling
 * 2026-12-01, RS-39: the statistics, comment and used-in tools already
 * return these figures). Reads only, so no CSRF, If-Match or audit.
 */
export const PUBLISHED_LIMIT_DEFAULT = 3;
const LIMIT = /^(?:[1-9]|10)$/;

/** - `published`: `createHomePublished(serviceConfig)`. */
export function homePublishedAdapter({ published } = {}) {
  if (typeof published?.published !== "function")
    throw new Error("The published-work route requires its service.");
  return Object.freeze({
    published: ({ actor, limit }) => published.published({ actor, limit }),
  });
}

/** Presents `dependencies.homePublished` as the read service. */
function withPublished(handler) {
  return (context) => {
    const adapter = context.dependencies?.homePublished;
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        reads: typeof adapter?.published === "function" ? adapter : undefined,
      },
    });
  };
}

/** GET /api/v1/me/published (listMyPublished) → `{ items }`. */
const listMyPublished = withPublished(
  protectedRead(
    {
      query: {
        limit: (value) => {
          if (!LIMIT.test(value)) throw invalid();
          return Number(value);
        },
      },
    },
    async ({ actor, query, reads }) => ({
      body: await reads.published({
        actor,
        limit: query.limit ?? PUBLISHED_LIMIT_DEFAULT,
      }),
    }),
  ),
);

export const homePublishedRoutes = defineRoutes([
  {
    name: "me-published",
    method: "GET",
    path: "/api/v1/me/published",
    handler: listMyPublished,
  },
]);
