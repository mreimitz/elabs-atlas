import { defineRoutes } from "./table.mjs";
import { keyedWriteError, protectedWrite } from "./domain.mjs";
import { DOCUMENT_BODY_BYTES } from "./documents.mjs";

/**
 * DG-227: POST /api/v1/stories (createStory). The one REST way to create a story: the generic
 * POST /api/v1/documents refuses the story kind (DG-288). The body is CreateStory
 * `{ folderId, title, yaml }`; the server supplies the kind, its schema version and the
 * reference pins, which it derives from the story's own `story:` envelope exactly as a story
 * save does (story-references.mjs). Authorized and audited as `document.create` on the folder,
 * validated by the shared story compiler (an invalid story is 422 `validation-failed` with its
 * diagnostics); a folder the caller may not write, a reader's included, is the same 404 as an
 * unknown one, and an invalid body is 400, like the document create. 201 Document, no ETag. 503 until the
 * composition's write adapter offers `createStory`. DG-504: an optional Idempotency-Key, as the
 * document create's.
 */
function withStoryWrites(handler) {
  return (context) => {
    const createStory = context.dependencies?.writes?.createStory;
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        writes: typeof createStory === "function" ? { createStory } : undefined,
      },
    });
  };
}

const createStory = withStoryWrites(
  protectedWrite(
    { status: 201, idempotency: "optional", mapError: keyedWriteError },
    async ({ actor, body, requestId, writes, idempotencyKey }) => {
      const { value } = await writes.createStory({
        actor,
        input: body,
        requestId,
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      });
      return { body: value };
    },
  ),
);

/** DG-227 fragment; mounted through `routes/index.mjs`. */
export const storyRoutes = defineRoutes([
  {
    name: "stories-create",
    method: "POST",
    path: "/api/v1/stories",
    maxBodyBytes: DOCUMENT_BODY_BYTES,
    handler: createStory,
  },
]);
