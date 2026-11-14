import { defineRoutes } from "./table.mjs";
import { conflict, protectedWrite, writeError } from "./domain.mjs";

/**
 * Private copy creation (DG-75 steps 1 and 5, DG-109 step 1):
 * `POST /api/v1/copies`, contract operation `createPrivateCopy`.
 *
 * Mounted on every hosted server (`routes/index.mjs`) over
 * `dependencies.copies`, which the composition builds from the write
 * adapter's content services. G-CAPACITY copy part (Business Owner,
 * 2026-10-10): there is no per-person copy limit; storage growth is watched
 * by operations, not blocked. Every copy lands in the copier's Personal area
 * (DG-75 owner decision, batch 5): the Personal root, or the contract's
 * optional `CreateCopy.destinationFolderId`, which `copyAdapter` maps to the
 * service's destination and the `copy.create` policy restricts to a folder
 * of the copier's own Personal tree that the copier owns.
 *
 * Copy bodies are at most 16 KiB. A CreateCopy body is two UUIDs plus an
 * optional title of at most 512 characters (about 3 KiB fully escaped); it
 * carries no YAML. The copied revision is the publication's exact stored
 * source, already bounded at 2,000,000 bytes, which the service re-checks.
 */
export const COPY_BODY_BYTES = 16 * 1024;

/**
 * The body's `destinationFolderId`, when the body is a JSON object that has
 * one, as the service's destination argument; otherwise nothing, and the
 * service uses the copier's Personal root. The value is passed through
 * as-is: the service validates it (strict CreateCopy model, UUID) and the
 * policy decides it.
 */
function bodyDestination(input) {
  if (
    input === null ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    !Object.hasOwn(input, "destinationFolderId")
  )
    return {};
  return { destinationFolderId: input.destinationFolderId };
}

/**
 * Transport-facing command adapter for copy creation. It delegates to the
 * policy-checked content service, which authenticates the session row,
 * validates the strict CreateCopy model, authorizes `publication.read` and
 * `copy.create` (with full source lineage and the destination) and audits
 * `copy.create` in its own transaction. Nothing here evaluates policy.
 *
 * The contract's optional `CreateCopy.destinationFolderId` becomes the
 * service's `destinationFolderId` argument, and the body is passed on
 * unchanged. It is not a client hint: the service refuses a body destination
 * that does not match that argument, and the `copy.create` policy admits only
 * a folder of the caller's own Personal tree that the caller owns. Anything
 * else (another person's folder, a team folder, a missing folder) is the
 * same 404 `not-found` and writes nothing.
 */
export function copyAdapter({ contentServices }) {
  if (typeof contentServices?.copy !== "function")
    throw new Error("Copy adapter requires content services.");
  return Object.freeze({
    createCopy: ({ actor, input, requestId }) =>
      contentServices.copy({
        actor,
        input,
        requestId,
        ...bodyDestination(input),
      }),
    // DG-326: a new draft of a design; the service evaluates who may make one.
    ...(typeof contentServices.designDraft === "function"
      ? {
          createDesignDraft: ({ actor, input, requestId }) =>
            contentServices.designDraft({ actor, input, requestId }),
        }
      : {}),
  });
}

/**
 * Copy failures map as other commands (`writeError`) except that the
 * contract declares no 412/428 for copy creation: the service raises
 * `precondition-failed` only when the source publication's folder, revision
 * or dependency set changed between its read and its locked transaction,
 * which is a concurrent change, 409 `conflict`. Retrying re-reads the source.
 */
export function copyError(error) {
  if (
    error?.name === "StoreError" &&
    ["precondition-failed", "precondition-required"].includes(error.code)
  )
    return conflict();
  return writeError(error);
}

/**
 * POST /api/v1/copies: CreateCopy, answered 201 Copy.
 *
 * Session, exact Origin plus X-CSRF-Token, identity recheck, an empty query,
 * no If-Match or Idempotency-Key, JSON content type and the byte-bounded body
 * come from `protectedWrite`. The service's strict schema refuses every field
 * other than `sourcePublicationId`, `title` and `destinationFolderId`, so no
 * request can ask for a component to be detached (G-PROTECTED-DETACH): such a
 * body is 400 `invalid-request` and nothing is written. The copy keeps the
 * publication's exact dependency pins and manifest. An unreadable, missing or
 * revoked source publication, and a destination outside the caller's own
 * Personal tree, are the same 404 `not-found`.
 *
 * The contract declares no response ETag for this operation, so the
 * service's document ETag is not sent; a client fetches the new document to
 * obtain the If-Match for its first save.
 */
const createCopy = protectedWrite(
  { status: 201, mapError: copyError },
  async ({ actor, body, requestId, writes }) => {
    const { value } = await writes.createCopy({
      actor,
      input: body,
      requestId,
    });
    return { body: value };
  },
);

/**
 * The copy command runs over its own adapter (`dependencies.copies`), so the
 * shared write adapter does not grow an operation and a missing copy adapter
 * is 503 `service-unavailable` before any Origin, CSRF or body work.
 */
const createCopyHandler = (context) =>
  createCopy({
    ...context,
    dependencies: {
      ...context.dependencies,
      writes: context.dependencies?.copies,
    },
  });

/**
 * POST /api/v1/design-drafts (DG-326): CreateDesignDraft, answered 201 DesignDraft. A private
 * draft of a design, from a version `sourcePublicationId` names, for whoever may change the
 * design's section; anyone else, and a publication outside the Design area, is the same 404
 * `not-found` and writes nothing. Checks as `createCopy`.
 */
const createDesignDraft = protectedWrite(
  { status: 201, mapError: copyError },
  async ({ actor, body, requestId, writes }) => {
    const { value } = await writes.createDesignDraft({
      actor,
      input: body,
      requestId,
    });
    return { body: value };
  },
);
const createDesignDraftHandler = (context) => {
  const copies = context.dependencies?.copies;
  return createDesignDraft({
    ...context,
    dependencies: {
      ...context.dependencies,
      writes:
        typeof copies?.createDesignDraft === "function" ? copies : undefined,
    },
  });
};

/** A new draft of a design (DG-326). */
export const designDraftRoutes = defineRoutes([
  {
    name: "design-drafts-create",
    method: "POST",
    path: "/api/v1/design-drafts",
    maxBodyBytes: COPY_BODY_BYTES,
    handler: createDesignDraftHandler,
  },
]);

/** Private copy commands (DG-75). */
export const copyRoutes = defineRoutes([
  {
    name: "copies-create",
    method: "POST",
    path: "/api/v1/copies",
    maxBodyBytes: COPY_BODY_BYTES,
    handler: createCopyHandler,
  },
]);
