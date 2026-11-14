import { defineRoutes } from "./table.mjs";
import { TransportError } from "./transport.mjs";
import {
  domainError,
  invalid,
  protectedRead,
  protectedWrite,
  writeError,
} from "./domain.mjs";

/**
 * DG-319 tags on documents and folders (server/managed/tag-services.mjs):
 *
 * - `GET /api/v1/documents/{documentId}/tags` → `ItemTags {tags, editable}`
 *   for a document the caller may read (its head or its current
 *   publication); `editable` says whether the caller may change them.
 * - `PATCH /api/v1/documents/{documentId}/tags` with `SetTags` (`{tags}`
 *   replaces the list; `{add?, remove?}` changes it) → `ItemTags`.
 * - `GET` / `PATCH /api/v1/folders/{folderId}/tags`, the same for a folder.
 * - `GET /api/v1/tags?query=` → `TagSuggestions {tags: [{label, uses}]}`:
 *   tags in use on items the caller may read, most used first.
 *
 * Browser session routes. A PATCH refuses `If-Match` (400): tags are
 * metadata, no revision is written and no version advances. A caller who
 * may read the item but not edit it is 403 `forbidden`; an item the caller
 * may not read is 404. An area folder or a Personal root is 409 `conflict`
 * (they carry no tags). Tag text is user data and returned as stored.
 */
export const TAG_ADAPTER_METHODS = Object.freeze([
  "getDocumentTags",
  "setDocumentTags",
  "getFolderTags",
  "setFolderTags",
  "tagSuggestions",
]);

/** - `tags`: `createTagServices(config)`; `reads`: the managed read services. */
export function tagsAdapter({ tags, reads } = {}) {
  if (
    TAG_ADAPTER_METHODS.slice(0, 4).some(
      (name) => typeof tags?.[name] !== "function",
    ) ||
    typeof reads?.tagSuggestions !== "function"
  )
    throw new Error("Tag routes require the tag and read services.");
  return Object.freeze({
    getDocumentTags: (input) => tags.getDocumentTags(input),
    setDocumentTags: (input) => tags.setDocumentTags(input),
    getFolderTags: (input) => tags.getFolderTags(input),
    setFolderTags: (input) => tags.setFolderTags(input),
    tagSuggestions: (input) => reads.tagSuggestions(input),
  });
}

/** Presents `dependencies.tags` as both the read and the write service. */
function withTags(handler) {
  return (context) => {
    const tags = context.dependencies?.tags;
    const usable =
      tags &&
      TAG_ADAPTER_METHODS.every((name) => typeof tags[name] === "function");
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        reads: usable ? tags : undefined,
        writes: usable ? tags : undefined,
      },
    });
  };
}

const forbidden = () =>
  new TransportError(403, "forbidden", "This action is not permitted.");
/** A refused tag change: 403 for a reader, 409 for an area or Personal folder. */
export function tagError(error) {
  if (error?.name === "StoreError" && error.code === "forbidden")
    return forbidden();
  if (error?.name === "StoreError" && error.code === "fixed-folder")
    return new TransportError(
      409,
      "conflict",
      "A fixed area folder carries no tags.",
    );
  if (error?.name === "StoreError" && error.code === "personal-root")
    return new TransportError(
      409,
      "conflict",
      "A Personal folder carries no tags.",
    );
  return writeError(error);
}

const queryText = (value) => {
  if (value.length > 200) throw invalid();
  return value;
};

const getDocumentTags = withTags(
  protectedRead(
    { mapError: domainError },
    async ({ actor, params, reads }) => ({
      body: await reads.getDocumentTags({
        actor,
        documentId: params.documentId,
      }),
    }),
  ),
);
const setDocumentTags = withTags(
  protectedWrite(
    { mapError: tagError },
    async ({ actor, params, body, requestId, writes }) => ({
      body: await writes.setDocumentTags({
        actor,
        documentId: params.documentId,
        change: body,
        requestId,
      }),
    }),
  ),
);
const getFolderTags = withTags(
  protectedRead(
    { mapError: domainError },
    async ({ actor, params, reads }) => ({
      body: await reads.getFolderTags({ actor, folderId: params.folderId }),
    }),
  ),
);
const setFolderTags = withTags(
  protectedWrite(
    { mapError: tagError },
    async ({ actor, params, body, requestId, writes }) => ({
      body: await writes.setFolderTags({
        actor,
        folderId: params.folderId,
        change: body,
        requestId,
      }),
    }),
  ),
);
const listTagSuggestions = withTags(
  protectedRead(
    { query: { query: queryText } },
    async ({ actor, query, reads }) => ({
      body: await reads.tagSuggestions({
        actor,
        ...(query.query !== undefined ? { query: query.query } : {}),
      }),
    }),
  ),
);

/** DG-319 fragment; mounted through `routes/index.mjs`. */
export const tagRoutes = defineRoutes([
  {
    name: "documents-tags",
    method: "GET",
    path: "/api/v1/documents/{documentId}/tags",
    handler: getDocumentTags,
  },
  {
    name: "documents-tags-set",
    method: "PATCH",
    path: "/api/v1/documents/{documentId}/tags",
    maxBodyBytes: 8 * 1024,
    handler: setDocumentTags,
  },
  {
    name: "folders-tags",
    method: "GET",
    path: "/api/v1/folders/{folderId}/tags",
    handler: getFolderTags,
  },
  {
    name: "folders-tags-set",
    method: "PATCH",
    path: "/api/v1/folders/{folderId}/tags",
    maxBodyBytes: 8 * 1024,
    handler: setFolderTags,
  },
  {
    name: "tags-suggestions",
    method: "GET",
    path: "/api/v1/tags",
    handler: listTagSuggestions,
  },
]);
