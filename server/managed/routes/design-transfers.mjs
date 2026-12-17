import { randomUUID } from "node:crypto";
import { json, logSafely } from "../http.mjs";
import { MAX_DESIGN_BUNDLE_BYTES } from "../design-bundle.mjs";
import { MAX_THEME_ARTWORK_BYTES } from "../../../src/spec/theme-artwork-rules.mjs";
import { domainError, parseQuery } from "./domain.mjs";
import { readBodyBytes } from "./multipart.mjs";
import { defineRoutes } from "./table.mjs";
import { THEME_ARTWORK_HEADERS, uploadError } from "./theme-artwork.mjs";
import { TransportError } from "./transport.mjs";

/**
 * DG-551: the files of a theme package over a link (design-transfer-services.mjs). The only
 * credential is the link's token in the path: no cookie is read, so a browser's session adds
 * nothing and there is nothing to forge. Every refused link is the same 404.
 */
const ADAPTER_METHODS = Object.freeze(["authorizeReceive", "receive", "give"]);

export function designTransfersAdapter({ transfers } = {}) {
  if (ADAPTER_METHODS.some((name) => typeof transfers?.[name] !== "function"))
    throw new Error("Design transfer routes require the transfer services.");
  return Object.freeze(
    Object.fromEntries(
      ADAPTER_METHODS.map((name) => [name, (input) => transfers[name](input)]),
    ),
  );
}

/** A refusal in the words of someone who holds a link, not of a signed-in person. */
function linkError(error, mapped) {
  if (error?.name === "StoreError" && error.code === "not-found")
    return new TransportError(
      404,
      "not-found",
      "This link is not valid or has expired. Ask for a new one.",
    );
  if (error?.name === "StoreError" && error.code === "conflict")
    return new TransportError(
      409,
      "conflict",
      "This file was already transferred over this link. Ask for a new link to transfer it again.",
    );
  return mapped(error);
}
function service(dependencies) {
  if (!dependencies?.designTransfers)
    throw new TransportError(
      503,
      "service-unavailable",
      "Managed services are unavailable.",
    );
  return dependencies.designTransfers;
}

/**
 * PUT /api/v1/design-transfers/{token}/{file}: `file` is `bundle` (the description, JSON, at
 * most 4 MiB) or a picture's SHA-256 (its bytes, at most 8 MiB). The link is decided before the
 * body is read, so only its holder sends one.
 */
async function putDesignTransfer({
  req,
  res,
  params = {},
  dependencies,
  requestId,
  logger,
}) {
  const transfers = service(dependencies);
  const { token, file } = params;
  try {
    try {
      parseQuery(req.url);
      await transfers.authorizeReceive({ token, file });
    } catch (error) {
      req.on("error", () => {});
      req.resume();
      throw error;
    }
    const bytes = await readBodyBytes(
      req,
      file === "bundle" ? MAX_DESIGN_BUNDLE_BYTES : MAX_THEME_ARTWORK_BYTES,
    );
    const auditRequestId = randomUUID();
    const result = await transfers.receive({
      token,
      file,
      bytes,
      requestId: auditRequestId,
    });
    if (logger)
      logSafely(logger, {
        event: "command-audited",
        requestId,
        auditRequestId,
      });
    json(req, res, 200, result);
  } catch (error) {
    throw linkError(error, uploadError);
  }
}

/** GET /api/v1/design-transfers/{token}/{file}: one file of an export, once. */
async function getDesignTransfer({ req, res, params = {}, dependencies }) {
  const transfers = service(dependencies);
  let given;
  try {
    parseQuery(req.url);
    given = await transfers.give({ token: params.token, file: params.file });
  } catch (error) {
    throw linkError(error, domainError);
  }
  res.writeHead(200, {
    "Content-Type": given.mediaType,
    "Content-Length": given.bytes.length,
    "Content-Disposition": "attachment",
    ...THEME_ARTWORK_HEADERS,
  });
  res.end(given.bytes);
}

export const designTransferRoutes = defineRoutes([
  {
    name: "design-transfer-put",
    method: "PUT",
    path: "/api/v1/design-transfers/{token}/{file}",
    maxBodyBytes: MAX_THEME_ARTWORK_BYTES,
    handler: putDesignTransfer,
  },
  {
    name: "design-transfer-get",
    method: "GET",
    path: "/api/v1/design-transfers/{token}/{file}",
    handler: getDesignTransfer,
  },
]);
