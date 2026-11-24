import { StoreError } from "../store-errors.mjs";

/**
 * File import sources (migration 100, DG-388, RS-34 decision D2): the file a draft was imported
 * from, one immutable row per document naming the asset_objects row that holds its bytes. The
 * file import service writes it in the import's own transaction and decides who may read it;
 * this module stores and reads the row.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MEDIA_TYPES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);
// eslint-disable-next-line no-control-regex
const NAME_REFUSED = /[/\\\u0000-\u001f\u007f]/;

const bad = () => {
  throw new StoreError("invalid-input");
};
const uuid = (value) =>
  typeof value === "string" && UUID.test(value) ? value : bad();
const fileName = (value) =>
  typeof value === "string" &&
  value.length >= 1 &&
  value.length <= 255 &&
  value === value.trim() &&
  !NAME_REFUSED.test(value)
    ? value
    : bad();

export function importSourceRepositories(tx) {
  return {
    importSources: Object.freeze({
      /** Records `assetId` as the source of the new draft `documentId`. */
      async put({ documentId, assetId, fileName: name, mediaType, createdBy }) {
        tx.write();
        uuid(documentId);
        uuid(assetId);
        uuid(createdBy);
        fileName(name);
        if (!MEDIA_TYPES.has(mediaType)) bad();
        await tx.query(
          "INSERT INTO document_import_sources(document_id,asset_id,file_name,media_type,created_by) VALUES($1,$2,$3,$4,$5)",
          [documentId, assetId, name, mediaType, createdBy],
        );
      },
      /** `{ documentId, assetId, fileName, mediaType }` of `documentId`'s source, or null. */
      async get(documentId) {
        uuid(documentId);
        const row = (
          await tx.query(
            "SELECT asset_id,file_name,media_type FROM document_import_sources WHERE document_id=$1",
            [documentId],
          )
        ).rows[0];
        return row
          ? {
              documentId,
              assetId: row.asset_id,
              fileName: row.file_name,
              mediaType: row.media_type,
            }
          : null;
      },
    }),
  };
}
