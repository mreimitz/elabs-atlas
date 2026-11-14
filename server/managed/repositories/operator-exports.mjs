import { StoreError } from "../store-errors.mjs";
import { requireUuid } from "../facts.mjs";
import { row } from "./common.mjs";

// Operator export receipts are immutable rows in the existing append-only audit
// table, written before any exported byte leaves the service. No schema change.
// These are distinct from the user-facing export.create/export.download jobs.
export const OPERATOR_EXPORT_RUN_ACTION = "operator-export.run";
export const OPERATOR_EXPORT_DOCUMENT_ACTION = "operator-export.document";
export const OPERATOR_EXPORT_MAX_DOCUMENTS = 1000;
const MAX_DETAILS_BYTES = 8192;

function details(value) {
  if (
    !value ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Buffer.byteLength(JSON.stringify(value)) > MAX_DETAILS_BYTES
  )
    throw new StoreError("invalid-input");
  return value;
}

export function operatorExportRepositories(tx) {
  return {
    operatorExports: {
      /**
       * Internal, unfiltered: the exact current head identity of already authorized
       * documents, without materializing YAML. Missing or deleted rows are returned
       * as absent so the caller can refuse a changed plan.
       */
      async currentHeads({ documentIds }) {
        if (
          !Array.isArray(documentIds) ||
          documentIds.length > OPERATOR_EXPORT_MAX_DOCUMENTS ||
          new Set(documentIds).size !== documentIds.length
        )
          throw new StoreError("invalid-input");
        documentIds.forEach(requireUuid);
        if (!documentIds.length) return [];
        return (
          await tx.query(
            `SELECT d.id, d.head_revision_id, r.content_hash, octet_length(r.source_bytes)::bigint AS byte_length
               FROM documents d JOIN revisions r ON r.id=d.head_revision_id AND r.document_id=d.id
              WHERE d.id=ANY($1::uuid[]) AND d.deleted_at IS NULL ORDER BY d.id`,
            [documentIds],
          )
        ).rows.map(row);
      },
      /** One immutable row for the export run; resourceId is the export ID. */
      async recordRun({ actorId, exportId, requestId, details: value }) {
        requireUuid(exportId);
        return tx.audit.append({
          actorId,
          action: OPERATOR_EXPORT_RUN_ACTION,
          resourceId: exportId,
          requestId,
          details: details(value),
        });
      },
      /** One immutable row per exported document; contains no YAML. */
      async recordDocument({ actorId, documentId, requestId, details: value }) {
        requireUuid(documentId);
        return tx.audit.append({
          actorId,
          action: OPERATOR_EXPORT_DOCUMENT_ACTION,
          resourceId: documentId,
          requestId,
          details: details(value),
        });
      },
    },
  };
}
