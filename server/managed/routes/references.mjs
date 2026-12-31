import { defineRoutes } from "./table.mjs";
import { protectedRead, queryValue } from "./domain.mjs";

/**
 * DG-137 D5 reference routes: a document revision's or publication's parts
 * (its `ws/` embeds) resolved for the caller as statuses and exact
 * identities, never part content (server/managed/document-resolution.mjs).
 *
 * Handlers read the transport-facing `dependencies.references` adapter built
 * by the composition from the resolution services. Each route is authorized
 * exactly as the matching snapshot read: the revision route as
 * getRevisionSnapshot (`history.read`), the publication route as
 * getPublicationSnapshot (`publication.read`). Only a kind whose pins are
 * followed references answers; any other kind, and an unknown or unreadable
 * resource, is 404 `not-found`. Reads only, so no CSRF, If-Match or audit;
 * no ETag.
 */
const ADAPTER_METHODS = Object.freeze([
  "revisionReferences",
  "publicationReferences",
]);

export function referencesAdapter({ resolution } = {}) {
  if (ADAPTER_METHODS.some((name) => typeof resolution?.[name] !== "function"))
    throw new Error("Reference routes require the resolution services.");
  return Object.freeze({
    // `convertCharts` (DG-557) from the routes, whose reader gets a
    // publication's text converted too; an MCP tool reads the stored one.
    revisionReferences: ({
      actor,
      documentId,
      revisionId,
      view,
      convertCharts,
    }) =>
      resolution.revisionReferences({
        actor,
        documentId,
        revisionId,
        view,
        ...(convertCharts === true ? { convertCharts } : {}),
      }),
    publicationReferences: ({ actor, publicationId, view, convertCharts }) =>
      resolution.publicationReferences({
        actor,
        publicationId,
        view,
        ...(convertCharts === true ? { convertCharts } : {}),
      }),
  });
}

/** Presents `dependencies.references` as the read service. */
function withReferences(handler) {
  return (context) => {
    const references = context.dependencies?.references;
    const usable =
      references &&
      ADAPTER_METHODS.every((name) => typeof references[name] === "function");
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        reads: usable ? references : undefined,
      },
    });
  };
}

/**
 * GET /api/v1/documents/{documentId}/revisions/{revisionId}/references
 * (getRevisionReferences): `DocumentReferences`; `view` is `live` (default)
 * or `pinned`, any other value or key is 400.
 */
const getRevisionReferences = withReferences(
  protectedRead(
    { query: { view: queryValue.oneOf("live", "pinned") } },
    async ({ actor, params, query, reads }) => ({
      body: await reads.revisionReferences({
        actor,
        documentId: params.documentId,
        revisionId: params.revisionId,
        view: query.view ?? "live",
        convertCharts: true,
      }),
    }),
  ),
);

/**
 * GET /api/v1/publications/{publicationId}/references
 * (getPublicationReferences): `DocumentReferences`; `view` is `live`
 * (default) or `approved`, any other value or key is 400.
 */
const getPublicationReferences = withReferences(
  protectedRead(
    { query: { view: queryValue.oneOf("live", "approved") } },
    async ({ actor, params, query, reads }) => ({
      body: await reads.publicationReferences({
        actor,
        publicationId: params.publicationId,
        view: query.view ?? "live",
        convertCharts: true,
      }),
    }),
  ),
);

/** DG-137 D5 fragment; mounted through `routes/index.mjs`. */
export const referenceRoutes = defineRoutes([
  {
    name: "revisions-references",
    method: "GET",
    path: "/api/v1/documents/{documentId}/revisions/{revisionId}/references",
    handler: getRevisionReferences,
  },
  {
    name: "publications-references",
    method: "GET",
    path: "/api/v1/publications/{publicationId}/references",
    handler: getPublicationReferences,
  },
]);
