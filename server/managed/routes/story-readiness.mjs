import { defineRoutes } from "./table.mjs";
import { TransportError } from "./transport.mjs";
import { domainError, protectedRead, queryValue } from "./domain.mjs";

/**
 * DG-295: the story readiness report (server/managed/story-readiness.mjs). One read checks a
 * story for the caller, per route with the default route first: what will not work before a
 * session (unavailable, restricted, demo cannot be framed, media missing, unreachable stop,
 * source changed, over budget), each row with its place and a fix.
 *
 * Authorized exactly as the manifest (routes/story-manifest.mjs): `publication.read` of the
 * current publication in the `publication-*` views (default `publication-live`), authoring of
 * the head revision in the `revision-*` views; an unknown id, another kind, a trashed story, an
 * unpublished story in a publication view and an unreadable one are the identical 404
 * `not-found`. An unreadable envelope is 422 `validation-failed`; a resolution over the read
 * budget is 429. Computed on request and stored nowhere: no session, audit, cache or ETag;
 * `Cache-Control: no-store` like every API response. Reads only: no CSRF or If-Match.
 */
const ADAPTER_METHODS = Object.freeze(["check"]);

export function storyReadinessAdapter({ readiness } = {}) {
  if (ADAPTER_METHODS.some((name) => typeof readiness?.[name] !== "function"))
    throw new Error("Story readiness routes require the readiness service.");
  return Object.freeze({
    check: ({ actor, documentId, view }) =>
      readiness.check({ actor, documentId, view }),
  });
}

/** Presents `dependencies.storyReadiness` as the read service. */
function withStoryReadiness(handler) {
  return (context) => {
    const service = context.dependencies?.storyReadiness;
    const usable =
      service &&
      ADAPTER_METHODS.every((name) => typeof service[name] === "function");
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        reads: usable ? service : undefined,
      },
    });
  };
}

export function readinessError(error) {
  if (error?.name === "StoreError" && error.code === "invalid-content")
    return new TransportError(
      422,
      "validation-failed",
      "Content failed validation.",
    );
  return domainError(error);
}

/**
 * GET /api/v1/stories/{documentId}/readiness (getStoryReadiness): `StoryReadiness`; `view` as
 * the manifest's. Any other value or key is 400.
 */
const getStoryReadiness = withStoryReadiness(
  protectedRead(
    {
      query: {
        view: queryValue.oneOf(
          "publication-live",
          "publication-approved",
          "revision-live",
          "revision-pinned",
        ),
      },
      mapError: readinessError,
    },
    async ({ actor, params, query, reads }) => ({
      body: await reads.check({
        actor,
        documentId: params.documentId,
        view: query.view ?? "publication-live",
      }),
    }),
  ),
);

/** DG-295 fragment; mounted through `routes/index.mjs`. */
export const storyReadinessRoutes = defineRoutes([
  {
    name: "stories-readiness",
    method: "GET",
    path: "/api/v1/stories/{documentId}/readiness",
    handler: getStoryReadiness,
  },
]);
