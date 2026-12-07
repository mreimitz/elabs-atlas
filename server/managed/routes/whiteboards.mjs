import { defineRoutes } from "./table.mjs";
import { protectedRead } from "./domain.mjs";

/**
 * DG-537: which placements of a whiteboard the caller may see
 * (server/managed/whiteboard-placements.mjs). The board is authorized as
 * reading the document (its head or its current publication); an unknown or
 * unreadable board, and a document of another kind, is 404 `not-found`. The
 * answer names no source: no document ID, title or kind. No query key is
 * accepted. Reads only, so no CSRF, If-Match or audit; no ETag.
 */

/** Presents `dependencies.whiteboards` as the read service. */
function withWhiteboards(handler) {
  return (context) => {
    const whiteboards = context.dependencies?.whiteboards;
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        reads:
          typeof whiteboards?.placements === "function"
            ? whiteboards
            : undefined,
      },
    });
  };
}

/** GET /api/v1/documents/{documentId}/placements (getWhiteboardPlacements). */
const getWhiteboardPlacements = withWhiteboards(
  protectedRead({}, async ({ actor, params, reads }) => ({
    body: await reads.placements({ actor, documentId: params.documentId }),
  })),
);

export const whiteboardRoutes = defineRoutes([
  {
    name: "whiteboard-placements",
    method: "GET",
    path: "/api/v1/documents/{documentId}/placements",
    handler: getWhiteboardPlacements,
  },
]);
