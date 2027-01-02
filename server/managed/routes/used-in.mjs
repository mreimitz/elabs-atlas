import { defineRoutes } from "./table.mjs";
import { invalid, paginate, protectedRead, queryValue } from "./domain.mjs";
import { USED_IN_PART } from "../used-in-services.mjs";

/**
 * DG-143 "Used in" route: the documents whose head revision or current
 * publication pins a document, filtered for the caller
 * (server/managed/used-in-services.mjs).
 *
 * The handler reads the transport-facing `dependencies.usedIn` adapter built
 * by the composition. The target is authorized as reading the document (its
 * head or its current publication); an unknown, trashed or unreadable target
 * is 404 `not-found`. Sources the caller may not read are neither listed nor
 * counted; a whiteboard's answer counts them (`unreadableCount`, DG-541), and
 * a table's may as well (its charts, for who may trash it, DG-593). A
 * whiteboard's takes `part`, one frame, layout, step or object of it (`frame:<id>`).
 * Sealed cursor pages (`cursor`, `limit`, `part` only; any other key is
 * 400, and `part` on another kind too). Reads only, so no CSRF, If-Match or audit; no ETag.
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
    usedIn: ({ actor, documentId, part, position, limit }) =>
      usedIn.usedIn({ actor, documentId, part, position, limit }),
  });
}

/** What a Used in page is about, bound into its cursor (the MCP read shares it). */
export const usedInFilters = (documentId, part) => ({
  documentId,
  ...(part === undefined ? {} : { part }),
});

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
    {
      query: {
        cursor: queryValue.cursor,
        limit: queryValue.limit,
        part: (value) => {
          if (!USED_IN_PART.test(value)) throw invalid();
          return value;
        },
      },
    },
    async ({ actor, params, query, reads }) => {
      const filters = usedInFilters(params.documentId, query.part);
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
              ...filters,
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
