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
import { UUID, invalid, parseQuery, writeError } from "./domain.mjs";

/**
 * Image assets over HTTP (DG-145 step 2):
 * `POST /api/v1/documents/{documentId}/image-assets`, contract operation
 * `promoteImage`. Mounted from `routes/index.mjs` over
 * `dependencies.imageAssets`, which the composition builds from the write
 * adapter's content services and the shared read services
 * (image-asset-services.mjs). Nothing here evaluates policy.
 *
 * Bodies are at most 16 KiB, as a copy's: a PromoteImage body is two UUIDs
 * plus a title (500 characters), alt (1,000), caption (2,000) and credit
 * (500), about 12 KiB in the worst case without escapes, and the descriptor
 * the server writes from it is held to 8,000 bytes (413 past that).
 */
export const PROMOTE_BODY_BYTES = 16 * 1024;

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
 * Transport-facing adapter: the promote service with the route's argument
 * names. A missing or incomplete service fails composition. DG-313: with
 * the services' `add`, `addImage` is MCP `image_create`'s (no HTTP route).
 */
export function imageAssetAdapter({ imageAssets }) {
  if (typeof imageAssets?.promote !== "function")
    throw new Error("Image asset adapter requires image asset services.");
  return Object.freeze({
    promoteImage: ({ actor, documentId, input, idempotencyKey, requestId }) =>
      imageAssets.promote({
        actor,
        documentId,
        input,
        idempotencyKey,
        requestId,
      }),
    ...(typeof imageAssets.add === "function"
      ? {
          addImage: ({
            actor,
            folderId,
            input,
            source,
            idempotencyKey,
            requestId,
          }) =>
            imageAssets.add({
              actor,
              folderId,
              input,
              source,
              idempotencyKey,
              requestId,
            }),
        }
      : {}),
  });
}

/**
 * POST /api/v1/documents/{documentId}/image-assets (promoteImage):
 * PromoteImage, answered 201 Document with the new document's ETag.
 *
 * Ordered checks, as approval's: a session cookie (401), then the adapter
 * (503 before any Origin, CSRF or body work), exact Origin plus
 * X-CSRF-Token, the identity recheck, a UUID path parameter, an empty
 * query, no If-Match (400: the promote changes no existing resource), a
 * required canonical-UUID Idempotency-Key (400), a JSON content type (400)
 * and the byte-bounded JSON body (413). The service validates the strict
 * PromoteImage body (400 for an unknown key or an over-long field). An
 * image the source document's next save would not accept, and a source the
 * caller may not write or see, are the same 404 `not-found`; a private copy
 * or private draft as the source is 409 `conflict` naming the reason
 * (`private-source`); a key reused with another body is 409 `conflict`.
 */
async function promoteImage({
  req,
  res,
  params = {},
  dependencies,
  requestId,
  bodyLimit,
  logger,
}) {
  const cookies = managedCookies(req);
  if (!cookies.session) throw anonymous();
  const { identity, imageAssets } = dependencies ?? {};
  if (
    typeof identity?.authenticate !== "function" ||
    typeof identity?.authenticateUnsafe !== "function" ||
    typeof imageAssets?.promoteImage !== "function" ||
    !Number.isSafeInteger(bodyLimit)
  )
    throw unavailable();
  try {
    const actor = await identity.authenticateUnsafe({
      origin: singleHeader(req, "origin"),
      sessionToken: cookies.session,
      csrfToken: singleHeader(req, "x-csrf-token"),
    });
    for (const value of Object.values(params))
      if (!UUID.test(value)) throw invalid();
    parseQuery(req.url);
    if (req.headers["if-match"] !== undefined) throw invalid();
    const idempotencyKey = singleHeader(req, "idempotency-key");
    if (typeof idempotencyKey !== "string" || !UUID.test(idempotencyKey))
      throw invalid();
    requireJsonContentType(req);
    const body = await readJsonBody(req, bodyLimit);
    const auditRequestId = randomUUID();
    const { value, etag } = await imageAssets.promoteImage({
      actor,
      documentId: params.documentId,
      input: body,
      idempotencyKey,
      requestId: auditRequestId,
    });
    if (logger)
      logSafely(logger, {
        event: "command-audited",
        requestId,
        auditRequestId,
      });
    res.setHeader("ETag", etag);
    json(req, res, 201, value);
  } catch (error) {
    const mapped = writeError(error);
    if (publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
}

/** Image asset commands (DG-145). */
export const imageAssetRoutes = defineRoutes([
  {
    name: "image-assets-promote",
    method: "POST",
    path: "/api/v1/documents/{documentId}/image-assets",
    maxBodyBytes: PROMOTE_BODY_BYTES,
    handler: promoteImage,
  },
]);
