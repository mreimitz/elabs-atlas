import { defineRoutes } from "./table.mjs";
import { TransportError } from "./transport.mjs";
import { domainError, protectedRead, queryValue } from "./domain.mjs";

/**
 * DG-288 scope 4: the story session manifest. One read resolves a story for the caller into
 * the StoryManifest (schema/managed-api.v1.json; consumer contract
 * src/story-player/manifest.ts): readable scenes and sections, three-key placeholders for
 * everything the caller may not read, routes, connections and the resolution's diagnostics.
 *
 * Authorized as the story's own read: `publication.read` of its current publication in the
 * `publication-*` views (default `publication-live`), authoring of its head revision in the
 * `revision-*` views. An unknown id, a document of another kind, a story in the Trash, an
 * unpublished story in a publication view and a story the caller may not read are all 404
 * `not-found`, identical. A story whose own envelope cannot be read is 422
 * `validation-failed`; a resolution over the read budget is 429. Reads only: no CSRF, If-Match,
 * audit or ETag; `Cache-Control: no-store` like every API response (S16: no session is
 * stored, a re-fetch resolves again).
 */
const ADAPTER_METHODS = Object.freeze(["manifest"]);

export function storyManifestAdapter({ resolution } = {}) {
  if (ADAPTER_METHODS.some((name) => typeof resolution?.[name] !== "function"))
    throw new Error("Story manifest routes require the story resolution.");
  return Object.freeze({
    // `revisionId` is internal (DG-226 thumbnails, the render grant's pin); the route never sends it.
    manifest: ({ actor, documentId, view, mode, revisionId }) =>
      resolution.manifest({
        actor,
        documentId,
        view,
        ...(mode === undefined ? {} : { mode }),
        ...(revisionId === undefined ? {} : { revisionId }),
      }),
  });
}

/** Presents `dependencies.storyManifests` as the read service. */
function withStoryManifests(handler) {
  return (context) => {
    const manifests = context.dependencies?.storyManifests;
    const usable =
      manifests &&
      ADAPTER_METHODS.every((name) => typeof manifests[name] === "function");
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        reads: usable ? manifests : undefined,
      },
    });
  };
}

/** The story's own envelope cannot be read: 422, never a partial manifest. */
function manifestError(error) {
  if (error?.name === "StoreError" && error.code === "invalid-content")
    return new TransportError(
      422,
      "validation-failed",
      "Content failed validation.",
    );
  return domainError(error);
}

/**
 * GET /api/v1/stories/{documentId}/manifest (getStoryManifest): `StoryManifest`; `view` is
 * `publication-live` (default), `publication-approved`, `revision-live` or `revision-pinned`;
 * `mode` (DG-292) is `explore` (no presenter notes in any scene) or `present` (notes for
 * anyone who can read the scene, S15); without `mode` the payload carries notes as `present`
 * does. Any other value or key is 400. The route never caches, so nothing varies by mode.
 */
const getStoryManifest = withStoryManifests(
  protectedRead(
    {
      query: {
        view: queryValue.oneOf(
          "publication-live",
          "publication-approved",
          "revision-live",
          "revision-pinned",
        ),
        mode: queryValue.oneOf("explore", "present"),
      },
      mapError: manifestError,
    },
    async ({ actor, params, query, reads }) => ({
      body: await reads.manifest({
        actor,
        documentId: params.documentId,
        view: query.view ?? "publication-live",
        ...(query.mode === undefined ? {} : { mode: query.mode }),
      }),
    }),
  ),
);

/** DG-288 fragment; mounted through `routes/index.mjs`. */
export const storyManifestRoutes = defineRoutes([
  {
    name: "stories-manifest",
    method: "GET",
    path: "/api/v1/stories/{documentId}/manifest",
    handler: getStoryManifest,
  },
]);
