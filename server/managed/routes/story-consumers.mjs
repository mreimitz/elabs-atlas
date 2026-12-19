import { defineRoutes } from "./table.mjs";
import { TransportError } from "./transport.mjs";
import { domainError, protectedRead } from "./domain.mjs";

/**
 * DG-294 "Used by": GET /api/v1/stories/{documentId}/consumers (getStoryConsumers) answers
 * `StoryConsumers` (server/managed/story-consumers.mjs): the stories linking a section of
 * this one that the caller may read, each with its instance count and the exits it maps, and
 * the count of the others, never named.
 *
 * Only a person who may author the source story sees its impact: one who may read it only
 * through its publication is 403 `forbidden`; an unknown id, a document of another kind, a
 * story in the Trash and a story the caller may not read are all 404 `not-found`, identical.
 * A read over the budget is 429. Reads only: no CSRF, If-Match, audit or ETag; no query keys
 * (any is 400).
 */
const ADAPTER_METHODS = Object.freeze(["consumers"]);

export function storyConsumersAdapter({ consumers } = {}) {
  if (ADAPTER_METHODS.some((name) => typeof consumers?.[name] !== "function"))
    throw new Error("Story consumer routes require the story consumers.");
  return Object.freeze({
    consumers: ({ actor, documentId }) =>
      consumers.consumers({ actor, documentId }),
  });
}

/** Presents `dependencies.storyConsumers` as the read service. */
function withStoryConsumers(handler) {
  return (context) => {
    const service = context.dependencies?.storyConsumers;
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

/** The source may be read but not authored: 403 (also the MCP story verb used-by). */
export function consumersError(error) {
  if (error?.name === "StoreError" && error.code === "forbidden")
    return new TransportError(
      403,
      "forbidden",
      "Only a person who may edit this story sees which stories use its sections.",
    );
  return domainError(error);
}

const getStoryConsumers = withStoryConsumers(
  protectedRead(
    { mapError: consumersError },
    async ({ actor, params, reads }) => ({
      body: await reads.consumers({ actor, documentId: params.documentId }),
    }),
  ),
);

/** DG-294 fragment; mounted through `routes/index.mjs`. */
export const storyConsumerRoutes = defineRoutes([
  {
    name: "stories-consumers",
    method: "GET",
    path: "/api/v1/stories/{documentId}/consumers",
    handler: getStoryConsumers,
  },
]);
