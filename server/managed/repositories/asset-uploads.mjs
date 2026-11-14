import { row } from "./common.mjs";
import { StoreError } from "../store-errors.mjs";
import { requireUuid } from "../facts.mjs";

const MAX_STAGED_LOOKUP = 500;
const time = (value) => {
  const at = new Date(value);
  if (!Number.isFinite(at.getTime())) throw new StoreError("invalid-input");
  return at;
};

/**
 * DG-139 step 5: staged document images (asset_uploads) and the database
 * byte store (asset_bytes), both append-only (migration 028). Authorization
 * belongs to the services; these statements only bind the exact rows.
 */
export function assetUploadRepositories(tx) {
  return {
    assetUploads: {
      async stage(v) {
        tx.write();
        for (const k of [
          "assetId",
          "documentId",
          "subjectId",
          "expectedRevisionId",
        ])
          requireUuid(v[k]);
        return row(
          (
            await tx.query(
              "INSERT INTO asset_uploads(asset_id,document_id,subject_id,expected_revision_id,created_at,expires_at) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",
              [
                v.assetId,
                v.documentId,
                v.subjectId,
                v.expectedRevisionId,
                time(v.createdAt),
                time(v.expiresAt),
              ],
            )
          ).rows[0],
        );
      },
      /** The ids of `assetIds` this person staged for this document that have not expired at `now`. */
      async listUsable({ documentId, subjectId, assetIds, now }) {
        requireUuid(documentId);
        requireUuid(subjectId);
        if (!Array.isArray(assetIds) || assetIds.length > MAX_STAGED_LOOKUP)
          throw new StoreError("invalid-input");
        for (const id of assetIds) requireUuid(id);
        if (!assetIds.length) return [];
        return (
          await tx.query(
            "SELECT u.asset_id FROM asset_uploads u JOIN asset_objects a ON a.id=u.asset_id WHERE u.document_id=$1 AND u.subject_id=$2 AND u.asset_id=ANY($3::uuid[]) AND u.expires_at>$4 AND a.status='validated' ORDER BY u.asset_id",
            [documentId, subjectId, assetIds, time(now)],
          )
        ).rows.map((r) => r.asset_id);
      },
      /** The staging of one image by this person, while it has not expired; else null. */
      async getUsable({ assetId, subjectId, now }) {
        requireUuid(assetId);
        requireUuid(subjectId);
        const found = (
          await tx.query(
            "SELECT * FROM asset_uploads WHERE asset_id=$1 AND subject_id=$2 AND expires_at>$3",
            [assetId, subjectId, time(now)],
          )
        ).rows[0];
        return found ? row(found) : null;
      },
      /** `{ [assetId]: byteLength }` (bigint text) of existing asset ids. */
      async byteLengths(assetIds) {
        if (!Array.isArray(assetIds) || assetIds.length > MAX_STAGED_LOOKUP)
          throw new StoreError("invalid-input");
        for (const id of assetIds) requireUuid(id);
        if (!assetIds.length) return {};
        return Object.fromEntries(
          (
            await tx.query(
              "SELECT id,byte_length::text AS n FROM asset_objects WHERE id=ANY($1::uuid[])",
              [assetIds],
            )
          ).rows.map((r) => [r.id, r.n]),
        );
      },
      /**
       * The ids of `assetIds` that some revision of this document links, in
       * one statement: an id no revision of the document links can be linked
       * from no earlier revision either (content-services' `assets` check
       * refuses it), so the save reports it without a per-id check.
       */
      async linkedInDocument({ documentId, assetIds }) {
        requireUuid(documentId);
        if (!Array.isArray(assetIds) || assetIds.length > MAX_STAGED_LOOKUP)
          throw new StoreError("invalid-input");
        for (const id of assetIds) requireUuid(id);
        if (!assetIds.length) return [];
        return (
          await tx.query(
            "SELECT DISTINCT a.asset_id FROM revision_assets a JOIN revisions r ON r.id=a.revision_id WHERE r.document_id=$1 AND a.asset_id=ANY($2::uuid[]) ORDER BY a.asset_id",
            [documentId, assetIds],
          )
        ).rows.map((r) => r.asset_id);
      },
      /**
       * DG-157: the ids of `assetIds` this document's Media files (one
       * statement on the Media's unique (document, object) index).
       */
      async filedInMedia({ documentId, assetIds }) {
        requireUuid(documentId);
        if (!Array.isArray(assetIds) || assetIds.length > MAX_STAGED_LOOKUP)
          throw new StoreError("invalid-input");
        for (const id of assetIds) requireUuid(id);
        if (!assetIds.length) return [];
        return (
          await tx.query(
            "SELECT i.asset_id FROM document_media_items i JOIN asset_objects a ON a.id=i.asset_id WHERE i.document_id=$1 AND i.asset_id=ANY($2::uuid[]) AND a.status='validated' ORDER BY i.asset_id",
            [documentId, assetIds],
          )
        ).rows.map((r) => r.asset_id);
      },
      /**
       * DG-157 (owner decision 9): at most `max` documents, not trashed,
       * whose Media files `assetId`, found by at most three lookups that each
       * stop at `max` rows and sort nothing: the document the picture was
       * uploaded for (its `asset_uploads` row, then that document's Media row
       * by the `(document_id, asset_id)` key), then documents `ownerId` owns
       * (a private copy), then any others, the last two in no particular
       * order. A lookup may pass over Media rows of other documents that file
       * the same picture (one per copy) and of trashed ones before it has its
       * rows, but it never reads or sorts all of them. The content route
       * decides each.
       */
      async mediaDocuments({ assetId, ownerId, max }) {
        requireUuid(assetId);
        requireUuid(ownerId);
        if (!Number.isSafeInteger(max) || max < 1 || max > 10)
          throw new StoreError("invalid-input");
        const found = (
          await tx.query(
            "SELECT u.document_id AS id FROM asset_uploads u JOIN documents d ON d.id=u.document_id AND d.deleted_at IS NULL JOIN document_media_items i ON i.document_id=u.document_id AND i.asset_id=u.asset_id WHERE u.asset_id=$1",
            [assetId],
          )
        ).rows.map((r) => r.id);
        for (const owner of ["d.owner_id=$2", "d.owner_id<>$2"]) {
          if (found.length >= max) break;
          found.push(
            ...(
              await tx.query(
                `SELECT d.id FROM document_media_items i JOIN documents d ON d.id=i.document_id WHERE i.asset_id=$1 AND d.deleted_at IS NULL AND ${owner} AND NOT d.id=ANY($3::uuid[]) LIMIT $4`,
                [assetId, ownerId, found, max - found.length],
              )
            ).rows.map((r) => r.id),
          );
        }
        return found;
      },
      /** The document of revision `revisionId`, or null for an unknown id. */
      async revisionDocument(revisionId) {
        requireUuid(revisionId);
        return (
          (
            await tx.query("SELECT document_id FROM revisions WHERE id=$1", [
              revisionId,
            ])
          ).rows[0]?.document_id ?? null
        );
      },
      /**
       * The document `assetId` was uploaded for, its head when the head links
       * the image, and its newest published revision of its own that links
       * it; null when the image was not uploaded for a document.
       */
      async homeRevisions(assetId) {
        requireUuid(assetId);
        const found = (
          await tx.query(
            "SELECT u.document_id,(SELECT d.head_revision_id FROM documents d JOIN revision_assets a ON a.revision_id=d.head_revision_id AND a.asset_id=u.asset_id WHERE d.id=u.document_id) AS head,(SELECT p.revision_id FROM publications p JOIN revision_assets a ON a.revision_id=p.revision_id AND a.asset_id=u.asset_id WHERE p.document_id=u.document_id AND p.revision_document_id=u.document_id ORDER BY p.number DESC LIMIT 1) AS published FROM asset_uploads u WHERE u.asset_id=$1 LIMIT 1",
            [assetId],
          )
        ).rows[0];
        return found
          ? {
              documentId: found.document_id,
              head: found.head ?? null,
              published: found.published ?? null,
            }
          : null;
      },
    },
    assetBytes: {
      async put(objectKey, bytes) {
        tx.write();
        if (typeof objectKey !== "string" || !objectKey.length)
          throw new StoreError("invalid-input");
        if (!(bytes instanceof Uint8Array) || !bytes.length)
          throw new StoreError("invalid-input");
        await tx.query(
          "INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)",
          [
            objectKey,
            Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length),
          ],
        );
      },
      async get(objectKey) {
        if (typeof objectKey !== "string" || !objectKey.length)
          throw new StoreError("invalid-input");
        const found = (
          await tx.query("SELECT bytes FROM asset_bytes WHERE object_key=$1", [
            objectKey,
          ])
        ).rows[0];
        if (!found) throw new StoreError("not-found");
        return found.bytes;
      },
      /** DG-151: `length` bytes from `offset` (0-based) and the stored total. */
      async chunk(objectKey, offset, length) {
        if (typeof objectKey !== "string" || !objectKey.length)
          throw new StoreError("invalid-input");
        if (
          !Number.isSafeInteger(offset) ||
          offset < 0 ||
          !Number.isSafeInteger(length) ||
          length < 1
        )
          throw new StoreError("invalid-input");
        const found = (
          await tx.query(
            "SELECT substring(bytes FROM $2::int + 1 FOR $3::int) AS part,octet_length(bytes) AS total FROM asset_bytes WHERE object_key=$1",
            [objectKey, offset, length],
          )
        ).rows[0];
        if (!found) throw new StoreError("not-found");
        return { bytes: found.part, total: Number(found.total) };
      },
    },
  };
}
