import { randomUUID } from "node:crypto";
import { json, logSafely } from "../http.mjs";
import { defineRoutes } from "./table.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import { NEW_CHART_BLOCK_MESSAGE } from "../block-kinds.mjs";
import { StoreError } from "../store-errors.mjs";
import {
  UUID,
  domainError,
  invalid,
  parseQuery,
  protectedDelete,
  queryValue,
  writeError,
} from "./domain.mjs";

/**
 * DG-165: a Markdown document's Blocks over HTTP, contract operations
 * `listBlocks`, `createBlock`, `getBlock`, `updateBlock`, `renameBlock` and
 * `deleteBlock` (schema/managed-api.v1.json; docs/managed-platform-contract.md,
 * Document Blocks). Mounted from `routes/index.mjs` over `dependencies.blocks`;
 * while the composition provides no block services every route answers 503
 * after the session check. Nothing here evaluates policy: the services
 * (block-services.mjs) decide `document.read` (list, get) and
 * `document.write` (every write) in their own transactions, and validate
 * every body.
 *
 * The service interface, which `blockAdapter` checks is complete
 * (block-services.d.mts has the types):
 *
 * - `list({actor, documentId})` → `{value: BlockListing}`.
 * - `get({actor, documentId, blockId, revisionId?})` →
 *   `{value: BlockDetail & {revisionId}, etag?}`; `etag` only for a writer's
 *   live block.
 * - `create({actor, documentId, input, requestId})` → `{value, etag}`;
 *   `input` the raw JSON body (`CreateBlock`: `{kind, title, definition}`).
 * - `update({actor, documentId, blockId, input, ifMatch, requestId})` →
 *   `{value, etag}`; `input` is `UpdateBlock` (`{definition}`).
 * - `rename({actor, documentId, blockId, input, ifMatch, requestId})` →
 *   `{value, etag}`; `input` is `RenameBlock` (`{title}`).
 * - `remove({actor, documentId, blockId, ifMatch, requestId})` → nothing.
 *
 * Every method throws `StoreError` codes, mapped by `blockError` (else as
 * `writeError`/`domainError`): `authentication-required` 401; `not-found`
 * 404 for an unknown, trashed or unreadable document, a caller without the
 * method's permission (a reader's write included) and a block that is
 * unknown, deleted (for a write) or of another document; `invalid-input`
 * 400 (a body that fails its shape, a title that is not a `BlockTitle`, a
 * malformed `If-Match`, a document not of kind `doc`); `block-invalid` 422
 * `validation-failed` with `problems`; `block-title-taken`, `blocks-full`
 * and `block-in-use` 409 under their own codes; `precondition-failed` 412;
 * `conflict` 409; `capacity-exceeded` 429. An `IdentityError` (for example
 * `session-read-only`) passes through; anything else, `forbidden`
 * included, fails closed as 503.
 *
 * `requestId` is a fresh server-generated audit request ID, never the
 * client's `X-Request-Id`; `ifMatch` is the raw header, whose format and
 * freshness the service checks.
 */

/** A rename body: a title of at most 200 characters (12 bytes each, escaped). */
export const BLOCK_BODY_BYTES = 16 * 1024;

/**
 * A create or update body: a definition of at most 1 MiB (the datatable's
 * bound; block-kinds.mjs) as JSON escapes it, up to three bytes per byte
 * for a client that escapes every non-ASCII character, plus the title and
 * framing.
 */
export const BLOCK_DEFINITION_BODY_BYTES = 3 * 1024 * 1024 + 64 * 1024;

/** The problems a refused definition shows (the Error schema's bound). */
export const BLOCK_SHOWN_PROBLEMS = 16;

/** The warnings a saved definition's answer carries at most. */
export const BLOCK_SHOWN_WARNINGS = 50;

export const BLOCK_SERVICE_METHODS = Object.freeze([
  "list",
  "get",
  "create",
  "update",
  "rename",
  "remove",
]);

/**
 * The composition's seam: block services with every method of the interface
 * above, frozen. An incomplete service fails composition.
 */
export function blockAdapter(blocks) {
  if (
    !blocks ||
    BLOCK_SERVICE_METHODS.some((name) => typeof blocks[name] !== "function")
  )
    throw new Error("Block routes require complete block services.");
  return Object.freeze(
    Object.fromEntries(
      BLOCK_SERVICE_METHODS.map((name) => [
        name,
        (input) => blocks[name](input),
      ]),
    ),
  );
}

const anonymous = () =>
  new TransportError(
    401,
    "authentication-required",
    "Authentication is required.",
  );
const unavailable = () =>
  new TransportError(
    503,
    "service-unavailable",
    "Managed services are unavailable.",
  );

// eslint-disable-next-line no-control-regex -- control characters are what is removed
const CONTROLS = /[\u0000-\u001f\u007f-\u009f]/g;
/** A text fit for an error body: control characters as spaces, at most `max` code points. */
const shown = (value, max) =>
  [...String(value ?? "").replace(CONTROLS, " ")].slice(0, max).join("");

/** The bounded public form of a refused definition's problems. */
export function blockProblems(problems) {
  return (Array.isArray(problems) ? problems : [])
    .filter((p) => typeof p?.message === "string" && p.message.length)
    .slice(0, BLOCK_SHOWN_PROBLEMS)
    .map((p) => ({
      path: shown(p.path, 256),
      message: shown(p.message, 2000),
    }));
}

/** The block refusals' sentences; none names anything the caller cannot read. */
export const BLOCK_MESSAGES = Object.freeze({
  invalid: "This block's definition is not valid for its kind.",
  titleTaken:
    "Another block of this document already has this title. Choose another title.",
  full: "This document cannot hold more blocks. Delete blocks it no longer needs, then try again.",
  inUse:
    "This block is used in the document's saved text. Remove it from the text and save, then delete it.",
});

/**
 * Block command failures: a definition its kind refuses (422
 * `validation-failed` with the first problems as `{path, message}`), the
 * three block refusals under their own 409 codes, then `writeError`.
 */
export function blockError(error) {
  if (error?.name === "StoreError")
    switch (error.code) {
      case "block-invalid": {
        const problems = blockProblems(error.problems);
        return Object.assign(
          new TransportError(422, "validation-failed", BLOCK_MESSAGES.invalid),
          problems.length ? { problems } : {},
        );
      }
      case "block-title-taken":
        return new TransportError(
          409,
          "block-title-taken",
          BLOCK_MESSAGES.titleTaken,
        );
      case "blocks-full":
        return new TransportError(409, "blocks-full", BLOCK_MESSAGES.full);
      case "block-in-use":
        return new TransportError(409, "block-in-use", BLOCK_MESSAGES.inUse);
    }
  return writeError(error);
}

const clearOn401 = (res, mapped) => {
  if (publicError(mapped).status === 401)
    res.setHeader("Set-Cookie", clearedSessionCookies());
  return mapped;
};

/** A saved definition's answer with its warnings bounded. */
const boundedWarnings = (value) =>
  Array.isArray(value?.warnings) && value.warnings.length > BLOCK_SHOWN_WARNINGS
    ? { ...value, warnings: value.warnings.slice(0, BLOCK_SHOWN_WARNINGS) }
    : value;

function canonical(params) {
  for (const value of Object.values(params))
    if (!UUID.test(value)) throw invalid();
}

/**
 * A block read: session (401), identity and the service method (503),
 * identity recheck, canonical UUIDs and the query (400), then the service's
 * `document.read`. No CSRF: a read.
 */
function blockRead(method, query, run) {
  return async ({ req, res, params = {}, dependencies }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const { identity, blocks } = dependencies ?? {};
    if (
      typeof identity?.authenticate !== "function" ||
      typeof blocks?.[method] !== "function"
    )
      throw unavailable();
    try {
      const actor = await identity.authenticate({
        sessionToken: cookies.session,
      });
      canonical(params);
      const asked = parseQuery(req.url, query);
      const { value, etag } = await run({ blocks, actor, params, asked });
      if (etag) res.setHeader("ETag", etag);
      json(req, res, 200, value);
    } catch (error) {
      throw clearOn401(res, domainError(error));
    }
  };
}

/** GET .../blocks (listBlocks): 200 BlockListing, no response ETag. */
const listBlocks = blockRead("list", {}, ({ blocks, actor, params }) =>
  blocks.list({ actor, documentId: params.documentId }),
);

/**
 * GET .../blocks/{blockId} (getBlock), optionally `?revisionId=` (a revision
 * of this document): 200 BlockDetail, with the block's ETag when the service
 * gives one (a writer's live block).
 */
const getBlock = blockRead(
  "get",
  { revisionId: queryValue.uuid },
  ({ blocks, actor, params, asked }) =>
    blocks.get({
      actor,
      documentId: params.documentId,
      blockId: params.blockId,
      ...(asked.revisionId === undefined
        ? {}
        : { revisionId: asked.revisionId }),
    }),
);

/**
 * A block JSON command, the Media commands' order (routes/media.mjs) over
 * `dependencies.blocks`: session (401), identity, the service method and the
 * body limit (503), exact Origin plus session-bound CSRF (403), identity
 * recheck, canonical UUIDs and an empty query (400), `Idempotency-Key`
 * refused (400), `If-Match` required (428 when absent) or refused (400), a
 * JSON Content-Type (400) and the byte-bounded body (413), then the
 * service, which validates the body and decides `document.write` in its
 * transaction. The answer carries the block's ETag.
 */
function blockCommand({ method, status = 200, ifMatch }, run) {
  if (!["required", "forbidden"].includes(ifMatch))
    throw new Error("Invalid block precondition mode.");
  return async ({
    req,
    res,
    params = {},
    dependencies,
    requestId,
    bodyLimit,
    logger,
  }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const { identity, blocks } = dependencies ?? {};
    if (
      typeof identity?.authenticate !== "function" ||
      typeof identity?.authenticateUnsafe !== "function" ||
      typeof blocks?.[method] !== "function" ||
      !Number.isSafeInteger(bodyLimit)
    )
      throw unavailable();
    try {
      const actor = await identity.authenticateUnsafe({
        origin: singleHeader(req, "origin"),
        sessionToken: cookies.session,
        csrfToken: singleHeader(req, "x-csrf-token"),
      });
      canonical(params);
      parseQuery(req.url);
      if (singleHeader(req, "idempotency-key") !== undefined) throw invalid();
      const precondition = singleHeader(req, "if-match");
      if (ifMatch === "forbidden" && precondition !== undefined)
        throw invalid();
      if (ifMatch === "required" && precondition === undefined)
        throw writeError({ name: "StoreError", code: "precondition-required" });
      requireJsonContentType(req);
      const input = await readJsonBody(req, bodyLimit);
      const auditRequestId = randomUUID();
      const { value, etag } = await run({
        blocks,
        actor,
        params,
        input,
        ...(ifMatch === "required" ? { ifMatch: precondition } : {}),
        requestId: auditRequestId,
      });
      if (logger)
        logSafely(logger, {
          event: "command-audited",
          requestId,
          auditRequestId,
        });
      if (etag) res.setHeader("ETag", etag);
      json(req, res, status, boundedWarnings(value));
    } catch (error) {
      throw clearOn401(res, blockError(error));
    }
  };
}

/**
 * DG-557 slice 1 (orchestrator decision 2026-12-20): a new chart is a chart asset, so
 * `createBlock` makes no chart block: 422 `validation-failed` with one problem on `kind` that
 * says what to do instead. Chart blocks that exist are still read, changed, renamed and
 * deleted. The refusal sits at the route, the way people reach the service; MCP refuses the
 * same in its own arguments (`document_block_put`). The services still write a chart block for
 * an in-process caller: the conversion's tests seed old charts through them.
 */
function newChartBlockRefused() {
  const error = new StoreError("block-invalid");
  error.problems = [{ path: "kind", message: NEW_CHART_BLOCK_MESSAGE }];
  return error;
}

/** POST .../blocks (createBlock): 201 BlockSaved + ETag. */
const createBlock = blockCommand(
  { method: "create", status: 201, ifMatch: "forbidden" },
  ({ blocks, actor, params, input, requestId }) => {
    if (input?.kind === "chart") throw newChartBlockRefused();
    return blocks.create({
      actor,
      documentId: params.documentId,
      input,
      requestId,
    });
  },
);

/** PUT .../blocks/{blockId} (updateBlock): a new block revision; 200 BlockSaved + ETag. */
const updateBlock = blockCommand(
  { method: "update", ifMatch: "required" },
  ({ blocks, actor, params, input, ifMatch, requestId }) =>
    blocks.update({
      actor,
      documentId: params.documentId,
      blockId: params.blockId,
      input,
      ifMatch,
      requestId,
    }),
);

/** PATCH .../blocks/{blockId} (renameBlock): the title only; 200 BlockSummary + ETag. */
const renameBlock = blockCommand(
  { method: "rename", ifMatch: "required" },
  ({ blocks, actor, params, input, ifMatch, requestId }) =>
    blocks.rename({
      actor,
      documentId: params.documentId,
      blockId: params.blockId,
      input,
      ifMatch,
      requestId,
    }),
);

/**
 * DELETE .../blocks/{blockId} (deleteBlock): `protectedDelete` over
 * `dependencies.blocks` (If-Match required, 428), 204 without a body or ETag.
 */
const deleteBlock = protectedDelete(
  { service: "blocks", mapError: blockError },
  async ({ blocks, actor, params, ifMatch, requestId }) => {
    if (typeof blocks.remove !== "function") throw unavailable();
    await blocks.remove({
      actor,
      documentId: params.documentId,
      blockId: params.blockId,
      ifMatch,
      requestId,
    });
    return {};
  },
);

/** Document Blocks (DG-165). */
export const blockRoutes = defineRoutes([
  {
    name: "blocks-list",
    method: "GET",
    path: "/api/v1/documents/{documentId}/blocks",
    handler: listBlocks,
  },
  {
    name: "blocks-create",
    method: "POST",
    path: "/api/v1/documents/{documentId}/blocks",
    maxBodyBytes: BLOCK_DEFINITION_BODY_BYTES,
    handler: createBlock,
  },
  {
    name: "blocks-get",
    method: "GET",
    path: "/api/v1/documents/{documentId}/blocks/{blockId}",
    handler: getBlock,
  },
  {
    name: "blocks-update",
    method: "PUT",
    path: "/api/v1/documents/{documentId}/blocks/{blockId}",
    maxBodyBytes: BLOCK_DEFINITION_BODY_BYTES,
    handler: updateBlock,
  },
  {
    name: "blocks-rename",
    method: "PATCH",
    path: "/api/v1/documents/{documentId}/blocks/{blockId}",
    maxBodyBytes: BLOCK_BODY_BYTES,
    handler: renameBlock,
  },
  {
    name: "blocks-delete",
    method: "DELETE",
    path: "/api/v1/documents/{documentId}/blocks/{blockId}",
    handler: deleteBlock,
  },
]);
