import { randomUUID } from "node:crypto";
import { defineRoutes } from "./table.mjs";
import { json, logSafely } from "../http.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import {
  UUID,
  idempotencyError,
  invalid,
  optionalKey,
  parseQuery,
  writeError,
} from "./domain.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import { readBodyBytes } from "./multipart.mjs";
import { assetResponseHeaders } from "../asset-validation.mjs";
import { COMMENT_LIMITS } from "../comment-services.mjs";

/**
 * DG-203 comment routes over server/managed/comment-services.mjs. Browser
 * session only, exactly like the document read and write routes
 * (`protectedRead`/`protectedWrite`): no `/api` route accepts a personal API
 * key, and DG-211's MCP tools will call the services directly. An unsafe
 * route logs `command-audited` linking the response and audit request IDs,
 * as a document write does. Order, every route: the session cookie (401), the adapter
 * (503), for an unsafe method exact Origin plus the session-bound
 * `X-CSRF-Token` (403 `csrf-invalid`), the identity recheck (401/503),
 * canonical UUID path parameters and the exact query (400), `Idempotency-Key`
 * refused (400) except where the route takes it optionally (a new thread and
 * a reply, DG-504: one UUID, passed on as `idempotencyKey`), `If-Match`
 * refused (400), then for a JSON body `Content-Type: application/json` and
 * at most the route's `maxBodyBytes` (400/413).
 *
 * Failures: an unknown or unreadable document, thread or entry is the 404
 * `not-found` of reading the document (existence never leaks); a visible
 * thread or entry the caller may not change is 403 `forbidden`; invalid
 * input (a 4,001-character body, an anchor whose element is not there, a
 * mention of an unknown or suspended person) is 400; a picture the validator
 * refuses keeps its 400/413/422; accepting a suggestion whose words are no
 * longer in the draft as plain words is 409 `suggestion-stale` (DG-209);
 * an anchor on a part of a story inside one of its linked sections is 409
 * `comment-on-source`, naming the source story (DG-229);
 * then `writeError`. The service writes `via: null` for every entry made
 * here.
 */
const ADAPTER_METHODS = Object.freeze([
  "listThreads",
  "createThread",
  "getThread",
  "reply",
  // DG-504 milestone 3: the MCP comment_reply's key check before a resolve.
  "earlierReply",
  "updateThread",
  "markRead",
  "setMute",
  "editEntry",
  "deleteEntry",
  "myThreads",
  "people",
  "uploadPicture",
  "readPicture",
  "acceptSuggestion",
  "rejectSuggestion",
]);
export const JSON_BODY_BYTES = 64 * 1024;

/** - `comments`: `createCommentServices(catalogConfig)`. */
export function commentsAdapter({ comments } = {}) {
  if (ADAPTER_METHODS.some((name) => typeof comments?.[name] !== "function"))
    throw new Error("Comment routes require the comment services.");
  return Object.freeze(
    Object.fromEntries(
      ADAPTER_METHODS.map((name) => [name, (input) => comments[name](input)]),
    ),
  );
}

const unavailable = () =>
  new TransportError(
    503,
    "service-unavailable",
    "Managed services are unavailable.",
  );
const anonymous = () =>
  new TransportError(
    401,
    "authentication-required",
    "Authentication is required.",
  );

/**
 * DG-229: the answer to a comment on a part of a linked section, naming the
 * source story and section as the consumer's own text links them.
 */
export function commentOnSourceMessage(error) {
  const where = error.source
    ? ` Comment on the source story, ${error.source}${error.sectionId ? `#${error.sectionId}` : ""}.`
    : " Comment on the source story.";
  return `This part belongs to a section this story links from another story.${where}`;
}

/** The comment failure mapping (see the module comment). */
export function commentError(error) {
  if (error?.name === "StoreError" && error.code === "forbidden")
    return new TransportError(
      403,
      "forbidden",
      "You may not change this comment.",
    );
  if (error?.name === "StoreError" && error.code === "suggestion-stale")
    return new TransportError(
      409,
      "suggestion-stale",
      "The suggested words are no longer in the draft. Reply to the suggestion or reject it.",
    );
  // DG-229: a story part inside a linked section is the source story's.
  if (error?.name === "StoreError" && error.code === "comment-on-source")
    return new TransportError(
      409,
      "comment-on-source",
      commentOnSourceMessage(error),
    );
  if (error?.name === "StoreError" && error.code === "invalid-upload") {
    const { status, code, message } = error.upload ?? {};
    if ([400, 413, 422].includes(status) && code && message)
      return new TransportError(status, code, message);
  }
  return writeError(error);
}

/** `commentError` plus the Idempotency-Key refusals (DG-504): HTTP only. */
function keyedCommentError(error) {
  return idempotencyError(error) ?? commentError(error);
}

const STATUS = (value) => {
  if (!["open", "resolved", "all"].includes(value)) throw invalid();
  return value;
};
const uuidQuery = (value) => {
  if (!UUID.test(value)) throw invalid();
  return value;
};

/**
 * One comment route. `body`: "json" (an object), "bytes" (a raw picture) or
 * none; `query`: the accepted query keys; `idempotency`: "optional" takes
 * the Idempotency-Key header (else refused); `run({ actor, params, query,
 * body, requestId, comments, req, idempotencyKey })` returns `{ status, body
 * }` or `{ image }`.
 */
function commentRoute(
  { unsafe, body, query = {}, idempotency = "forbidden" },
  run,
) {
  const mapError =
    idempotency === "optional" ? keyedCommentError : commentError;
  return async ({
    req,
    res,
    params = {},
    dependencies,
    bodyLimit,
    requestId: responseRequestId,
    logger,
  }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const identity = dependencies?.identity,
      comments = dependencies?.comments;
    if (
      typeof identity?.authenticate !== "function" ||
      typeof identity?.authenticateUnsafe !== "function" ||
      ADAPTER_METHODS.some((name) => typeof comments?.[name] !== "function") ||
      (body && !Number.isSafeInteger(bodyLimit))
    )
      throw unavailable();
    let result;
    try {
      const actor = unsafe
        ? await identity.authenticateUnsafe({
            origin: singleHeader(req, "origin"),
            sessionToken: cookies.session,
            csrfToken: singleHeader(req, "x-csrf-token"),
          })
        : await identity.authenticate({ sessionToken: cookies.session });
      for (const value of Object.values(params))
        if (!UUID.test(value)) throw invalid();
      const values = parseQuery(req.url, query);
      const idempotencyKey = optionalKey(req, idempotency);
      if (singleHeader(req, "if-match") !== undefined) throw invalid();
      let input;
      if (body === "json") {
        requireJsonContentType(req);
        input = await readJsonBody(req, bodyLimit);
        if (input === null || typeof input !== "object" || Array.isArray(input))
          throw invalid();
      } else if (body === "bytes") {
        input = await readBodyBytes(req, bodyLimit);
      }
      const auditRequestId = randomUUID();
      result = await run({
        actor,
        params,
        query: values,
        body: input,
        requestId: auditRequestId,
        comments,
        req,
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      });
      if (unsafe && logger)
        logSafely(logger, {
          event: "command-audited",
          requestId: responseRequestId,
          auditRequestId,
        });
    } catch (error) {
      const mapped = mapError(error);
      // As everywhere: clear cookies only after a definitive 401.
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
    if (result.image) {
      res.writeHead(
        200,
        assetResponseHeaders({
          contentType: result.image.contentType,
          contentHash: result.image.contentHash,
          byteLength: result.image.bytes.length,
        }),
      );
      res.end(result.image.bytes);
      return;
    }
    if (result.status === 204) {
      res.writeHead(204, { "Cache-Control": "no-store" });
      res.end();
      return;
    }
    json(req, res, result.status, result.body);
  };
}

/** Body keys a route forwards to its service; anything else is 400. */
function pick(body, keys) {
  for (const key of Object.keys(body)) if (!keys.includes(key)) throw invalid();
  return Object.fromEntries(
    keys.filter((key) => Object.hasOwn(body, key)).map((k) => [k, body[k]]),
  );
}

const THREAD_KEYS = [
  "anchor",
  "anchorLabel",
  "mode",
  "body",
  "mentions",
  "mentionGroups",
  "pictureId",
  "proposalId",
  "patch",
];
const ENTRY_KEYS = ["body", "mentions", "mentionGroups", "pictureId"];

/** DG-203 fragment; mounted through `routes/index.mjs`. */
export const commentRoutes = defineRoutes([
  {
    name: "comments-list",
    method: "GET",
    path: "/api/v1/documents/{documentId}/comments",
    handler: commentRoute(
      {
        query: { status: STATUS, anchor: (v) => v, proposal: uuidQuery },
      },
      async ({ actor, params, query, comments }) => ({
        status: 200,
        body: await comments.listThreads({
          actor,
          documentId: params.documentId,
          ...(query.status ? { status: query.status } : {}),
          ...(query.anchor !== undefined ? { anchor: query.anchor } : {}),
          ...(query.proposal ? { proposalId: query.proposal } : {}),
        }),
      }),
    ),
  },
  {
    name: "comments-create",
    method: "POST",
    path: "/api/v1/documents/{documentId}/comments",
    maxBodyBytes: JSON_BODY_BYTES,
    handler: commentRoute(
      { unsafe: true, body: "json", idempotency: "optional" },
      async ({ actor, params, body, requestId, comments, idempotencyKey }) => ({
        status: 201,
        body: await comments.createThread({
          actor,
          documentId: params.documentId,
          requestId,
          ...pick(body, THREAD_KEYS),
          ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
        }),
      }),
    ),
  },
  {
    name: "comments-read",
    method: "GET",
    path: "/api/v1/comments/{threadId}",
    handler: commentRoute({}, async ({ actor, params, comments }) => ({
      status: 200,
      body: await comments.getThread({ actor, threadId: params.threadId }),
    })),
  },
  {
    name: "comments-update",
    method: "PATCH",
    path: "/api/v1/comments/{threadId}",
    maxBodyBytes: JSON_BODY_BYTES,
    handler: commentRoute(
      { unsafe: true, body: "json" },
      async ({ actor, params, body, requestId, comments }) => ({
        status: 200,
        body: await comments.updateThread({
          actor,
          threadId: params.threadId,
          requestId,
          ...pick(body, ["status", "note", "anchor", "anchorLabel"]),
        }),
      }),
    ),
  },
  {
    name: "comments-accept",
    method: "POST",
    path: "/api/v1/comments/{threadId}/accept",
    handler: commentRoute(
      { unsafe: true },
      async ({ actor, params, requestId, comments }) => ({
        status: 200,
        body: await comments.acceptSuggestion({
          actor,
          threadId: params.threadId,
          requestId,
        }),
      }),
    ),
  },
  {
    name: "comments-reject",
    method: "POST",
    path: "/api/v1/comments/{threadId}/reject",
    maxBodyBytes: JSON_BODY_BYTES,
    handler: commentRoute(
      { unsafe: true, body: "json" },
      async ({ actor, params, body, requestId, comments }) => ({
        status: 200,
        body: await comments.rejectSuggestion({
          actor,
          threadId: params.threadId,
          requestId,
          ...pick(body, ["note"]),
        }),
      }),
    ),
  },
  {
    name: "comments-reply",
    method: "POST",
    path: "/api/v1/comments/{threadId}/entries",
    maxBodyBytes: JSON_BODY_BYTES,
    handler: commentRoute(
      { unsafe: true, body: "json", idempotency: "optional" },
      async ({ actor, params, body, requestId, comments, idempotencyKey }) => ({
        status: 201,
        body: await comments.reply({
          actor,
          threadId: params.threadId,
          requestId,
          ...pick(body, ENTRY_KEYS),
          ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
        }),
      }),
    ),
  },
  {
    name: "comments-mark-read",
    method: "POST",
    path: "/api/v1/comments/{threadId}/read",
    handler: commentRoute(
      { unsafe: true },
      async ({ actor, params, comments }) => ({
        status: 200,
        body: await comments.markRead({ actor, threadId: params.threadId }),
      }),
    ),
  },
  {
    name: "comments-mute",
    method: "POST",
    path: "/api/v1/comments/{threadId}/mute",
    maxBodyBytes: 1024,
    handler: commentRoute(
      { unsafe: true, body: "json" },
      async ({ actor, params, body, comments }) => ({
        status: 200,
        body: await comments.setMute({
          actor,
          threadId: params.threadId,
          ...pick(body, ["muted"]),
        }),
      }),
    ),
  },
  {
    name: "comment-entries-update",
    method: "PATCH",
    path: "/api/v1/comment-entries/{entryId}",
    maxBodyBytes: JSON_BODY_BYTES,
    handler: commentRoute(
      { unsafe: true, body: "json" },
      async ({ actor, params, body, requestId, comments }) => ({
        status: 200,
        body: await comments.editEntry({
          actor,
          entryId: params.entryId,
          requestId,
          ...pick(body, ["body", "mentions", "mentionGroups"]),
        }),
      }),
    ),
  },
  {
    name: "comment-entries-delete",
    method: "DELETE",
    path: "/api/v1/comment-entries/{entryId}",
    handler: commentRoute(
      { unsafe: true },
      async ({ actor, params, requestId, comments }) => {
        await comments.deleteEntry({
          actor,
          entryId: params.entryId,
          requestId,
        });
        return { status: 204 };
      },
    ),
  },
  {
    name: "comment-entries-picture",
    method: "GET",
    path: "/api/v1/comment-entries/{entryId}/picture",
    handler: commentRoute({}, async ({ actor, params, comments }) => ({
      image: await comments.readPicture({ actor, entryId: params.entryId }),
    })),
  },
  {
    name: "comments-mine",
    method: "GET",
    path: "/api/v1/me/comments",
    handler: commentRoute(
      { query: { status: STATUS } },
      async ({ actor, query, comments }) => ({
        status: 200,
        body: await comments.myThreads({
          actor,
          ...(query.status ? { status: query.status } : {}),
        }),
      }),
    ),
  },
  {
    name: "comments-people",
    method: "GET",
    path: "/api/v1/documents/{documentId}/people",
    handler: commentRoute(
      { query: { q: (v) => v } },
      async ({ actor, params, query, comments }) => ({
        status: 200,
        body: await comments.people({
          actor,
          documentId: params.documentId,
          ...(query.q !== undefined ? { q: query.q } : {}),
        }),
      }),
    ),
  },
  {
    name: "comment-pictures-upload",
    method: "POST",
    path: "/api/v1/documents/{documentId}/comment-pictures",
    maxBodyBytes: COMMENT_LIMITS.pictureBytes,
    handler: commentRoute(
      { unsafe: true, body: "bytes" },
      async ({ actor, params, body, requestId, comments, req }) => ({
        status: 201,
        body: await comments.uploadPicture({
          actor,
          documentId: params.documentId,
          requestId,
          contentType: singleHeader(req, "content-type") ?? "",
          bytes: body,
        }),
      }),
    ),
  },
]);
