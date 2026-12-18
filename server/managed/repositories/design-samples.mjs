import { StoreError } from "../store-errors.mjs";

/**
 * DG-552 (schema 145): the documents a design is tried out on, `design_samples`. A design here is
 * a theme package's document, the document of a design that is in no package, or the draft of one
 * nobody published yet (design-samples.mjs says which). Nothing here decides who may read or
 * change a set.
 */
export const MAX_DESIGN_SAMPLES = 12;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const uuid = (value) => {
  if (typeof value !== "string" || !UUID.test(value))
    throw new StoreError("invalid-input");
  return value;
};
const LOCK = "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))";

export function designSampleRepositories(tx) {
  return {
    designSamples: {
      /**
       * The chosen documents of design `designDocumentId`, in order: `[{ documentId, kind, title,
       * live, headRevisionId, publicationId }]`, one in the Trash included (`live: false`).
       */
      async list(designDocumentId) {
        return (
          await tx.query(
            "SELECT d.id,d.kind,d.title,(d.deleted_at IS NULL) AS live,d.head_revision_id,d.publication_id FROM design_samples s JOIN documents d ON d.id=s.document_id WHERE s.design_document_id=$1 ORDER BY s.position",
            [uuid(designDocumentId)],
          )
        ).rows.map((row) => ({
          documentId: row.id,
          kind: row.kind,
          title: row.title,
          live: row.live === true,
          headRevisionId: row.head_revision_id,
          publicationId: row.publication_id,
        }));
      },
      /** Serializes the writes of one design's set until the transaction ends. */
      async lock(designDocumentId) {
        await tx.query(LOCK, [`design-samples:${uuid(designDocumentId)}`]);
      },
      /** Replaces the whole set of `designDocumentId` with `documentIds`, in this order. */
      async replace(designDocumentId, documentIds) {
        if (
          !Array.isArray(documentIds) ||
          documentIds.length > MAX_DESIGN_SAMPLES ||
          new Set(documentIds).size !== documentIds.length
        )
          throw new StoreError("invalid-input");
        documentIds.forEach(uuid);
        tx.write();
        await tx.query(
          "DELETE FROM design_samples WHERE design_document_id=$1",
          [uuid(designDocumentId)],
        );
        if (documentIds.length)
          await tx.query(
            "INSERT INTO design_samples(design_document_id,position,document_id) SELECT $1,(s.at-1)::smallint,s.id FROM unnest($2::uuid[]) WITH ORDINALITY AS s(id,at)",
            [designDocumentId, documentIds],
          );
      },
      /**
       * Gives the set of the draft `from` to `to`, the document its first approval published. A
       * published document that has a set keeps it.
       */
      async move({ from, to }) {
        tx.write();
        await tx.query(
          "INSERT INTO design_samples(design_document_id,position,document_id) SELECT $2,position,document_id FROM design_samples WHERE design_document_id=$1 AND document_id<>$2 AND NOT EXISTS (SELECT 1 FROM design_samples WHERE design_document_id=$2)",
          [uuid(from), uuid(to)],
        );
        await tx.query(
          "DELETE FROM design_samples WHERE design_document_id=$1",
          [from],
        );
      },
    },
  };
}
