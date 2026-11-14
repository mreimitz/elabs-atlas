import { StoreError } from "../store-errors.mjs";
import { requireUuid } from "../facts.mjs";

/**
 * DG-245: the rows of the search index (`document_search_text`, migration
 * 044). The texts arrive folded (server/managed/search-text.mjs computes
 * them with the content engine); this module only stores them. At most one
 * row per document and source ('head' or 'publication').
 */
const SOURCES = new Set(["head", "publication"]);

function checked({
  documentId,
  source,
  revisionId,
  publicationId,
  titleText,
  bodyText,
  extracted,
}) {
  requireUuid(documentId);
  requireUuid(revisionId);
  if (
    !SOURCES.has(source) ||
    (source === "publication") !== (publicationId != null) ||
    typeof titleText !== "string" ||
    typeof bodyText !== "string" ||
    typeof extracted !== "boolean"
  )
    throw new StoreError("invalid-input");
  if (publicationId != null) requireUuid(publicationId);
  return [
    documentId,
    source,
    revisionId,
    publicationId ?? null,
    titleText,
    bodyText,
    extracted,
  ];
}

const INSERT_MISSING =
  "INSERT INTO document_search_text(document_id,source,revision_id,publication_id,title_text,body_text,extracted) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (document_id,source) DO NOTHING";

export function searchTextRepositories(tx) {
  return {
    searchText: {
      /** The row of a save, publication or republication: always the newest. */
      async upsert(row) {
        tx.write();
        // One literal statement: managed-db-roles.test.mjs reads each column
        // this upsert sets from it.
        await tx.query(
          "INSERT INTO document_search_text(document_id,source,revision_id,publication_id,title_text,body_text,extracted) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (document_id,source) DO UPDATE SET revision_id=EXCLUDED.revision_id,publication_id=EXCLUDED.publication_id,title_text=EXCLUDED.title_text,body_text=EXCLUDED.body_text,extracted=EXCLUDED.extracted,updated_at=clock_timestamp()",
          checked(row),
        );
      },
      /**
       * The backfill's row: written only where none exists, so a row a
       * concurrent save or publication wrote wins. 1 when inserted, else 0.
       */
      async insertMissing(row) {
        tx.write();
        return (await tx.query(INSERT_MISSING, checked(row))).rowCount;
      },
      /**
       * A rename: the head row's title. A row that lacked the engine stays
       * unextracted until the backfill rewrites it.
       */
      async retitle({ documentId, titleText, extracted }) {
        tx.write();
        requireUuid(documentId);
        if (typeof titleText !== "string" || typeof extracted !== "boolean")
          throw new StoreError("invalid-input");
        await tx.query(
          "UPDATE document_search_text SET title_text=$2,extracted=extracted AND $3,updated_at=clock_timestamp() WHERE document_id=$1 AND source='head'",
          [documentId, titleText, extracted],
        );
      },
      /**
       * An unextracted row rewritten with the engine's text, only while it
       * still names `revisionId` and is still unextracted. 1 when rewritten.
       */
      async repair({ documentId, source, revisionId, titleText, bodyText }) {
        tx.write();
        requireUuid(documentId);
        requireUuid(revisionId);
        if (
          !SOURCES.has(source) ||
          typeof titleText !== "string" ||
          typeof bodyText !== "string"
        )
          throw new StoreError("invalid-input");
        return (
          await tx.query(
            "UPDATE document_search_text SET title_text=$4,body_text=$5,extracted=true,updated_at=clock_timestamp() WHERE document_id=$1 AND source=$2 AND revision_id=$3 AND NOT extracted",
            [documentId, source, revisionId, titleText, bodyText],
          )
        ).rowCount;
      },
      /** Every row of these documents, by document then source (tests, diagnostics). */
      async rowsFor(documentIds) {
        if (!Array.isArray(documentIds) || documentIds.length > 1000)
          throw new StoreError("invalid-input");
        documentIds.forEach(requireUuid);
        return (
          await tx.query(
            "SELECT document_id,source,revision_id,publication_id,title_text,body_text,extracted,search_text FROM document_search_text WHERE document_id=ANY($1::uuid[]) ORDER BY document_id,source",
            [documentIds],
          )
        ).rows.map((r) => ({
          documentId: r.document_id,
          source: r.source,
          revisionId: r.revision_id,
          publicationId: r.publication_id,
          titleText: r.title_text,
          bodyText: r.body_text,
          extracted: r.extracted,
          searchText: r.search_text,
        }));
      },
    },
  };
}
