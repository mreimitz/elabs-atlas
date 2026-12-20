import { defineRoutes, MAX_ROUTE_BODY_BYTES } from "./table.mjs";
import { conflict, protectedWrite, writeError } from "./domain.mjs";
import { TransportError } from "./transport.mjs";
import { holdForService } from "../http.mjs";
import {
  CONVERT_RETRY_AFTER_SECONDS,
  fileImportError,
} from "./file-imports.mjs";
import { CONVERT_SETUP_MESSAGES } from "../convert-service-client.mjs";
import { DESIGN_IMPORT_WAIT_MS } from "../design-import.mjs";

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
 * DG-609: an import body carries the file: a DESIGN.md text of at most 1,000,000 characters, or
 * a PowerPoint or PDF of at most 5 MiB as base64 (design-import.mjs `MAX_IMPORT_FILE_BYTES`),
 * so it takes the largest JSON body a route may declare (8 MiB); the service bounds the file.
 */
export const DESIGN_IMPORT_BODY_BYTES = MAX_ROUTE_BODY_BYTES;
/** DG-609: a confirm body names at most 500 marks of two short strings each. */
export const DESIGN_CHECKS_CONFIRM_BODY_BYTES = 256 * 1024;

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
    // DG-609: a design system from an imported file, and the confirm of its marks.
    ...(typeof contentServices.importDesignSystem === "function"
      ? {
          importDesignSystem: ({ actor, input, requestId }) =>
            contentServices.importDesignSystem({ actor, input, requestId }),
        }
      : {}),
    ...(typeof contentServices.confirmDesignChecks === "function"
      ? {
          confirmDesignChecks: ({ actor, documentId, input, requestId }) =>
            contentServices.confirmDesignChecks({
              actor,
              documentId,
              input,
              requestId,
            }),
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
 * DG-609: an import's file refusal (design-import.mjs: past its bound 413 request-too-large, a
 * file its reader cannot read 422 validation-failed) answers with its own status; a PDF's
 * convert service refusal answers as the file import answers it (file-imports.mjs
 * `fileImportError`: no usable service 503 convert-unavailable with the setup sentence, a
 * timeout 503 convert-timeout, a busy service 429, a protected or empty file 422 and a service
 * defect 500 convert-failed); every other failure maps as `copyError`. The one convert answer
 * this operation does not declare, 415 (a type the service does not convert), is the file's
 * 422 validation-failed: the request named a PDF and the bytes were one.
 */
export function designImportError(error) {
  if (error?.name === "ConvertError") {
    const mapped = fileImportError(error);
    return mapped.status === 415
      ? new TransportError(
          422,
          "validation-failed",
          "Atlas could not read this file. Check that it opens, then import it again.",
          { cause: error },
        )
      : mapped;
  }
  if (
    error?.name === "StoreError" &&
    error.code === "invalid-upload" &&
    error.upload
  ) {
    const { status, code, message } = error.upload;
    return new TransportError(status, code, message);
  }
  return copyError(error);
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

/**
 * POST /api/v1/design-systems/imports (DG-609): ImportDesignSystem, answered 201
 * DesignSystemImport `{ system, report }`. Starts a design system as "Empty, from Base" does
 * (`newPackage` of CreateDesignDraft: the same name, label, folderId and basedOn, with the same
 * refusals and the same `copy.create` and `document.create` decisions), with the values of a
 * DESIGN.md text, or of a PowerPoint or PDF (base64), written in. The file is not stored. A
 * format whose reader is not there yet is 422 validation-failed with rule
 * `import-format-unavailable`, and nothing is written. Checks as `createCopy`.
 */
const importDesignSystem = protectedWrite(
  { status: 201, mapError: designImportError },
  async ({ actor, body, requestId, writes }) => {
    const { value } = await writes.importDesignSystem({
      actor,
      input: body,
      requestId,
    });
    return { body: value };
  },
);
const importDesignSystemHandler = (context) => {
  const copies = context.dependencies?.copies;
  // DG-609 D5: a PDF is converted while the request waits; the socket may stay quiet as long as
  // the import's own wait (its convert deadline plus room), not the server's idle limit.
  if (context.req && context.res)
    holdForService(context.req, context.res, DESIGN_IMPORT_WAIT_MS);
  return importDesignSystem({
    ...context,
    dependencies: {
      ...context.dependencies,
      writes:
        typeof copies?.importDesignSystem === "function" ? copies : undefined,
    },
  }).catch((error) => {
    // A retryable convert failure (a timeout, a busy or unreachable service) says when to try
    // again, exactly as the file import does (fileImportError); only a setup refusal (no service
    // configured, or its settings not valid) is not retryable and says nothing.
    const cause = error?.cause;
    if (
      cause?.name === "ConvertError" &&
      cause.retryable === true &&
      !Object.hasOwn(CONVERT_SETUP_MESSAGES, cause.reason ?? "") &&
      context.res &&
      !context.res.headersSent
    )
      context.res.setHeader("Retry-After", String(CONVERT_RETRY_AFTER_SECONDS));
    throw error;
  });
};

/**
 * POST /api/v1/design-drafts/{documentId}/checks/confirm (DG-609): ConfirmDesignChecks
 * `{ keys: [{ part, key }] | "all", expectedRevisionId? }`, answered 200
 * DesignChecksConfirmation with the document's new ETag. Removes the named "check this" marks
 * from the design system's package text as a new revision, for whoever may edit it
 * (`document.write`; anyone else, and an unknown document, 404), audited as
 * `design.checks.confirm`. A mark the text does not hold, or a document that is no design system,
 * is 400 invalid-request; an `expectedRevisionId` that is not the head is 409 conflict. No
 * If-Match: the confirm names its marks, and a stale one is refused by name.
 */
const confirmDesignChecks = protectedWrite(
  { mapError: copyError },
  async ({ actor, params, body, requestId, writes }) => {
    const { value, etag } = await writes.confirmDesignChecks({
      actor,
      documentId: params.documentId,
      input: body,
      requestId,
    });
    return { body: value, ...(etag === undefined ? {} : { etag }) };
  },
);
const confirmDesignChecksHandler = (context) => {
  const copies = context.dependencies?.copies;
  return confirmDesignChecks({
    ...context,
    dependencies: {
      ...context.dependencies,
      writes:
        typeof copies?.confirmDesignChecks === "function" ? copies : undefined,
    },
  });
};

/** A new draft of a design (DG-326), an imported design system and its confirm (DG-609). */
export const designDraftRoutes = defineRoutes([
  {
    name: "design-drafts-create",
    method: "POST",
    path: "/api/v1/design-drafts",
    maxBodyBytes: COPY_BODY_BYTES,
    handler: createDesignDraftHandler,
  },
  {
    name: "design-systems-import",
    method: "POST",
    path: "/api/v1/design-systems/imports",
    maxBodyBytes: DESIGN_IMPORT_BODY_BYTES,
    handler: importDesignSystemHandler,
  },
  {
    name: "design-drafts-checks-confirm",
    method: "POST",
    path: "/api/v1/design-drafts/{documentId}/checks/confirm",
    maxBodyBytes: DESIGN_CHECKS_CONFIRM_BODY_BYTES,
    handler: confirmDesignChecksHandler,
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
