import { json } from "../http.mjs";
import { IMPORT_PART_BYTES } from "../table-import-limits.mjs";
import { domainError, parseQuery } from "./domain.mjs";
import { readBodyBytes } from "./multipart.mjs";
import { defineRoutes } from "./table.mjs";
import { TransportError } from "./transport.mjs";

/**
 * DG-592: the parts of an Excel or CSV import over a link (table-import-links.mjs). The only
 * credential is the link's token in the path: no cookie is read, so a browser's session adds
 * nothing and there is nothing to forge. Every refused link is the same 404. There is this one
 * method: a link reads, lists, finishes and stops nothing.
 */
export function tableImportTransfersAdapter({ imports } = {}) {
  if (typeof imports?.openPart !== "function")
    throw new Error("Table import links require the import services.");
  return Object.freeze({ openPart: (input) => imports.openPart(input) });
}

/** A refusal in the words of someone who holds a link, not of a signed-in person. */
function linkError(error, res) {
  if (error?.name !== "StoreError") return domainError(error);
  if (error.code === "not-found")
    return new TransportError(
      404,
      "not-found",
      "This link is not valid or has expired. Ask for a new one.",
    );
  if (error.code !== "invalid-upload") return domainError(error);
  const { status, code, message, details } = error.upload;
  if (details?.retryAfterSeconds)
    res.setHeader("Retry-After", String(details.retryAfterSeconds));
  return new TransportError(status, code, message);
}

/**
 * PUT /api/v1/table-import-transfers/{token}/{number}: the bytes of one part. Everything about
 * the link is decided before the body is read, and no more of it is read than the part is long,
 * whatever Content-Length says.
 */
async function putTableImportPart({ req, res, params = {}, dependencies }) {
  const transfers = dependencies?.tableImportTransfers;
  if (!transfers)
    throw new TransportError(
      503,
      "service-unavailable",
      "Managed services are unavailable.",
    );
  const { token, number } = params;
  let open;
  try {
    try {
      parseQuery(req.url);
      open = await transfers.openPart({ token, number });
    } catch (error) {
      // The rest of a body nobody reads, so the refusal still reaches the client.
      req.on("error", () => {});
      req.resume();
      throw error;
    }
    const bytes = await readBodyBytes(req, open.bytes);
    json(req, res, 200, await open.receive(bytes));
  } catch (error) {
    throw linkError(error, res);
  } finally {
    open?.close();
  }
}

export const tableImportTransferRoutes = defineRoutes([
  {
    name: "table-import-transfer-part",
    method: "PUT",
    path: "/api/v1/table-import-transfers/{token}/{number}",
    maxBodyBytes: IMPORT_PART_BYTES,
    handler: putTableImportPart,
  },
]);
