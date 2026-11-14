import { StoreError } from "../store-errors.mjs";
import { requireUuid } from "../facts.mjs";
import { row } from "./common.mjs";

// B7 import receipts are immutable audit rows written in the creating transaction.
// They use the existing append-only audit table, so no schema change is required.
export const IMPORT_RECEIPT_ACTION = "import.receipt";
// One provenance row per revision an --include-history import created.
export const IMPORT_REVISION_RECEIPT_ACTION = "import.revision";
// DG-201: one receipt per Markdown folder import write (a created document or an
// appended revision), keyed by the target folder and the file's path in the upload.
export const MARKDOWN_RECEIPT_ACTION = "import.markdown";
// One Markdown import holds at most 1,000 files: all their keys in one read.
const MAX_MARKDOWN_KEYS = 1000;
const MAX_KEYS = 100;
export const RECEIPTS_PER_KEY = 4;
const MAX_DETAILS_BYTES = 8192;
const keyText = (value) =>
  typeof value === "string" &&
  value.length > 0 &&
  Buffer.byteLength(value) <= 1024 &&
  value.isWellFormed();

export function importRepositories(tx) {
  return {
    imports: {
      /** Serializes concurrent imports of one key; released at commit/rollback. */
      async lockKey({ folderId, importKey }) {
        requireUuid(folderId);
        if (!keyText(importKey)) throw new StoreError("invalid-input");
        tx.write();
        await tx.query(
          "SELECT pg_advisory_xact_lock(742913002, hashtext($1))",
          [`${folderId}\n${importKey}`],
        );
      },
      /**
       * Internal, unfiltered: callers authorize the target folder first. Bounded per
       * key, ranking the actor's own receipt first, then active shared documents,
       * so foreign receipts the actor cannot see can never exhaust or block a key.
       */
      async findReceipts({ tenantId, folderId, importKeys, actorId }) {
        requireUuid(tenantId);
        requireUuid(folderId);
        requireUuid(actorId);
        if (
          !Array.isArray(importKeys) ||
          importKeys.length > MAX_KEYS ||
          !importKeys.every(keyText)
        )
          throw new StoreError("invalid-input");
        if (!importKeys.length) return [];
        return (
          await tx.query(
            `SELECT document_id, actor_id, details, created_at, current_folder_id, deleted_at, visibility FROM (
               SELECT a.resource_id AS document_id, a.actor_id, a.details, a.created_at, d.folder_id AS current_folder_id, d.deleted_at, d.visibility,
                 row_number() OVER (PARTITION BY a.details->>'importKey' ORDER BY (a.actor_id=$6) DESC, (d.visibility='shared' AND d.deleted_at IS NULL) DESC, a.created_at, a.id) AS rank
               FROM audit a JOIN documents d ON d.id=a.resource_id JOIN subjects s ON s.id=a.actor_id
               WHERE a.action=$1 AND s.tenant_id=$2 AND a.details->>'folderId'=$3 AND a.details->>'importKey'=ANY($4::text[])
                 AND octet_length(a.details::text)<=$5
             ) ranked WHERE rank<=$7 ORDER BY details->>'importKey', rank`,
            [
              IMPORT_RECEIPT_ACTION,
              tenantId,
              folderId,
              importKeys,
              MAX_DETAILS_BYTES,
              actorId,
              RECEIPTS_PER_KEY,
            ],
          )
        ).rows.map(row);
      },
      /** Exact stored identity of the created revision, without materializing bytes. */
      async revisionFacts({ documentId, revisionId }) {
        requireUuid(documentId);
        requireUuid(revisionId);
        const value = (
          await tx.query(
            "SELECT content_hash, octet_length(source_bytes)::bigint AS byte_length, valid FROM revisions WHERE id=$1 AND document_id=$2",
            [revisionId, documentId],
          )
        ).rows[0];
        if (!value) throw new StoreError("not-found");
        return row(value);
      },
      async recordReceipt({
        actorId,
        documentId,
        resourceVersion,
        requestId,
        details,
      }) {
        if (
          !details ||
          Object.getPrototypeOf(details) !== Object.prototype ||
          Buffer.byteLength(JSON.stringify(details)) > MAX_DETAILS_BYTES
        )
          throw new StoreError("invalid-input");
        return tx.audit.append({
          actorId,
          action: IMPORT_RECEIPT_ACTION,
          resourceId: documentId,
          resourceVersion,
          requestId,
          details,
        });
      },
      /**
       * DG-201, internal and unfiltered (callers authorize the target folder first): for each
       * path among `importKeys` that a Markdown import into `folderId` wrote before, the
       * document its first receipt names (`documentId`, with that document's `deletedAt`,
       * `visibility` and `ownerId`, and `firstActorId`) and the revision the last receipt for
       * that document recorded (`revisionId`). A later receipt naming another document for
       * the same path (none is written: the key is locked) is ignored.
       */
      async findMarkdownReceipts({ tenantId, folderId, importKeys }) {
        requireUuid(tenantId);
        requireUuid(folderId);
        if (
          !Array.isArray(importKeys) ||
          importKeys.length > MAX_MARKDOWN_KEYS ||
          !importKeys.every(keyText)
        )
          throw new StoreError("invalid-input");
        if (!importKeys.length) return [];
        return (
          await tx.query(
            `WITH r AS (
               SELECT a.id, a.resource_id, a.actor_id, a.details, a.created_at
               FROM audit a JOIN subjects s ON s.id=a.actor_id
               WHERE a.action=$1 AND s.tenant_id=$2 AND a.details->>'folderId'=$3
                 AND a.details->>'importKey'=ANY($4::text[]) AND octet_length(a.details::text)<=$5
             ), first AS (
               SELECT DISTINCT ON (details->>'importKey') details->>'importKey' AS import_key,
                 resource_id AS document_id, actor_id AS first_actor_id
               FROM r ORDER BY details->>'importKey', created_at, id
             ), last AS (
               SELECT DISTINCT ON (r.details->>'importKey') r.details->>'importKey' AS import_key,
                 r.details->>'revisionId' AS revision_id
               FROM r JOIN first f ON f.import_key=r.details->>'importKey' AND f.document_id=r.resource_id
               ORDER BY r.details->>'importKey', r.created_at DESC, r.id DESC
             )
             SELECT f.import_key, f.document_id, f.first_actor_id, l.revision_id,
               d.deleted_at, d.visibility, d.owner_id
             FROM first f JOIN last l ON l.import_key=f.import_key JOIN documents d ON d.id=f.document_id
             ORDER BY f.import_key`,
            [
              MARKDOWN_RECEIPT_ACTION,
              tenantId,
              folderId,
              importKeys,
              MAX_DETAILS_BYTES,
            ],
          )
        ).rows.map(row);
      },
      /** DG-201: an immutable Markdown import receipt; it holds no document text. */
      async recordMarkdownReceipt({
        actorId,
        documentId,
        resourceVersion,
        requestId,
        details,
      }) {
        requireUuid(documentId);
        if (
          !details ||
          Object.getPrototypeOf(details) !== Object.prototype ||
          !keyText(details.importKey) ||
          Buffer.byteLength(JSON.stringify(details)) > MAX_DETAILS_BYTES
        )
          throw new StoreError("invalid-input");
        return tx.audit.append({
          actorId,
          action: MARKDOWN_RECEIPT_ACTION,
          resourceId: documentId,
          resourceVersion,
          requestId,
          details,
        });
      },
      /**
       * DG-201, internal and unfiltered (callers decide folder.read on each row): the child
       * folders of `parentIds` named one of `names`, oldest first.
       */
      async childFoldersNamed({ parentIds, names }) {
        if (
          !Array.isArray(parentIds) ||
          !Array.isArray(names) ||
          parentIds.length > MAX_MARKDOWN_KEYS ||
          names.length > MAX_MARKDOWN_KEYS ||
          !names.every(keyText)
        )
          throw new StoreError("invalid-input");
        parentIds.forEach(requireUuid);
        if (!parentIds.length || !names.length) return [];
        return (
          await tx.query(
            "SELECT id, parent_id, name FROM folders WHERE parent_id=ANY($1::uuid[]) AND name=ANY($2::text[]) ORDER BY created_at NULLS FIRST, id",
            [parentIds, names],
          )
        ).rows.map(row);
      },
      /** Immutable provenance of one imported revision; contains no YAML. */
      async recordRevisionReceipt({
        actorId,
        documentId,
        resourceVersion,
        requestId,
        details,
      }) {
        requireUuid(documentId);
        if (
          !details ||
          Object.getPrototypeOf(details) !== Object.prototype ||
          Buffer.byteLength(JSON.stringify(details)) > MAX_DETAILS_BYTES
        )
          throw new StoreError("invalid-input");
        return tx.audit.append({
          actorId,
          action: IMPORT_REVISION_RECEIPT_ACTION,
          resourceId: documentId,
          resourceVersion,
          requestId,
          details,
        });
      },
    },
  };
}
