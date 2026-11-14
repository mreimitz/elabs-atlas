import { defineRoutes } from "./table.mjs";
import { paginate, protectedRead, queryValue } from "./domain.mjs";

/**
 * DG-143 "Used in" route: the documents whose head revision or current
 * publication pins a document, filtered for the caller
 * (server/managed/used-in-services.mjs).
 *
 * The handler reads the transport-facing `dependencies.usedIn` adapter built
 * by the composition. The target is authorized as reading the document (its
 * head or its current publication); an unknown, trashed or unreadable target
 * is 404 `not-found`. Sources the caller may not read are neither listed nor
 * counted. Sealed cursor pages (`cursor`, `limit` only; any other key is
 * 400). Reads only, so no CSRF, If-Match or audit; no ETag.
 */
const ADAPTER_METHODS = Object.freeze(["usedIn"]);

/**
 * - `usedIn`: `createUsedIn(serviceConfig)`.
 * - `pagination`: the public cursor pagination (the same keyring as the read
 *   adapter's `pagination`).
 * - `tenantId`: the configured tenant, bound into every cursor.
 *
 * `usedIn` returns the service's internal page unchanged, including the
 * `policyVersion` its read transaction evaluated, which `paginate` binds
 * into the next cursor and checks against the presented one.
 */
export function usedInAdapter({ usedIn, pagination, tenantId } = {}) {
  if (
    ADAPTER_METHODS.some((name) => typeof usedIn?.[name] !== "function") ||
    typeof pagination?.begin !== "function" ||
    typeof pagination?.page !== "function" ||
    typeof tenantId !== "string" ||
    !tenantId
  )
    throw new Error("Used-in routes require the used-in services.");
  return Object.freeze({
    tenantId,
    pagination,
    usedIn: ({ actor, documentId, position, limit }) =>
      usedIn.usedIn({ actor, documentId, position, limit }),
  });
}

/** Presents `dependencies.usedIn` as the read service. */
function withUsedIn(handler) {
  return (context) => {
    const usedIn = context.dependencies?.usedIn;
    const usable =
      usedIn &&
      ADAPTER_METHODS.every((name) => typeof usedIn[name] === "function");
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        reads: usable ? usedIn : undefined,
      },
    });
  };
}

/**
 * GET /api/v1/documents/{documentId}/used-in (getDocumentUsedIn):
 * `DocumentUsedIn`, ordered by lower(title) then document id. A page may
 * hold fewer than `limit` entries (even none) while `nextCursor` is set.
 */
const getDocumentUsedIn = withUsedIn(
  protectedRead(
    { query: { cursor: queryValue.cursor, limit: queryValue.limit } },
    async ({ actor, params, query, reads }) => {
      const filters = { documentId: params.documentId };
      return {
        body: await paginate({
          actor,
          reads,
          purpose: "documents.used-in",
          filters,
          query,
          list: ({ position, limit }) =>
            reads.usedIn({
              actor,
              documentId: filters.documentId,
              position,
              limit,
            }),
        }),
      };
    },
  ),
);

export const usedInRoutes = defineRoutes([
  {
    name: "documents-used-in",
    method: "GET",
    path: "/api/v1/documents/{documentId}/used-in",
    handler: getDocumentUsedIn,
  },
]);
