import { createHash } from "node:crypto";
import { requireUuid } from "./facts.mjs";
import { StoreError } from "./store-errors.mjs";
function version(v) {
  if (
    typeof v !== "string" ||
    !/^[1-9][0-9]{0,18}$/.test(v) ||
    BigInt(v) > 9223372036854775807n
  )
    throw new StoreError("invalid-input");
  return v;
}
/**
 * Aggregate kinds with a strong ETag. `media-folder` and `media-item`
 * (DG-157) are the rows of a document's Media; each row has its own version,
 * so an ETag never matches across kinds or rows. `folder-publication`
 * (DG-181) is a request to publish a whole folder to Public.
 * `shared-folder` (DG-300) is one of a person's own folders in Shared with
 * me, visible to that person only. `asset-access` (DG-301) is one
 * document's own sharing (asset grants), versioned apart from the document
 * so a sharing change never conflicts with an edit. `document-block`
 * (DG-165) is one block of a document's Blocks, versioned per block.
 */
export const ETAG_KINDS = Object.freeze([
  "folder",
  "document",
  "proposal",
  "media-folder",
  "media-item",
  "folder-publication",
  "shared-folder",
  "asset-access",
  "document-block",
]);
export function aggregateEtag({ tenantId, kind, id, version: v }) {
  requireUuid(tenantId);
  requireUuid(id);
  if (!ETAG_KINDS.includes(kind)) throw new StoreError("invalid-input");
  return `"${createHash("sha256")
    .update(
      JSON.stringify([
        "atlas.aggregate.etag.v1",
        tenantId,
        kind,
        id,
        version(v),
      ]),
    )
    .digest("base64url")}"`;
}
export function validateIfMatch(ifMatch) {
  if (ifMatch === undefined || ifMatch === null || ifMatch === "")
    throw new StoreError("precondition-required");
  if (typeof ifMatch !== "string" || !/^"[A-Za-z0-9_-]{43}"$/.test(ifMatch))
    throw new StoreError("invalid-input");
  return ifMatch;
}
export function requireIfMatch({ ifMatch, tenantId, kind, id, lockedVersion }) {
  validateIfMatch(ifMatch);
  if (ifMatch !== aggregateEtag({ tenantId, kind, id, version: lockedVersion }))
    throw new StoreError("precondition-failed");
  return version(lockedVersion);
}
