import { StoreError } from "../store-errors.mjs";
import { requireUuid } from "../facts.mjs";

/**
 * DG-245: the rows of the search index (`document_search_text`, migration
 * 044). The texts arrive folded (server/managed/search-text.mjs computes
 * them with the content engine); this module only stores them. At most one
 * row per document and source ('head' or 'publication').
 *
 * DG-479 (migration 111): a row also carries its vectors and its part rows
 * (`document_search_parts`), and every word it holds joins the lexicon
 * (`search_lexicon`). A row's `index` says which:
 *
 * - `undefined`: a database before 111 (an upgrade suite's); the 044 row only;
 * - `null`: a row stored without the content engine; its vectors are NULL
 *   (not built) and it has no part rows;
 * - `{ title, labels, identifiers, bodies, truncated, parts, words }`: the
 *   folded texts of the vectors (title A, labels B, identifiers C, bodies D;
 *   `head_tsv` holds the first three, `tsv` all four), the part rows and the
 *   lexicon words. Each text enters a vector as exact tokens (`simple`) and
 *   as word forms of the search language.
 *
 * Every row write replaces the part rows of its document and source in the
 * same transaction, the delete before the insert, so a superseded revision's
 * parts never outlive it. The lexicon only grows (ON CONFLICT DO NOTHING, in
 * word order). A save, creation or publication adds one statement to the 044
 * row's (the part rows and words; the delete rides in the upsert's CTE).
 */
const SOURCES = new Set(["head", "publication"]);
/** The search language (contract 1, section 3; a built-in text search configuration). */
export const SEARCH_LANGUAGE = "english";
/** The vector weights: title, labels, identifiers, bodies. */
const WEIGHTS = ["A", "B", "C", "D"];
const PART_TYPES = new Set([
  "element",
  "flow",
  "step",
  "root",
  "section",
  "lead",
  "slide",
  "scene",
  "route",
  "card",
]);
const PART_ROWS_MAX = 2000;
/**
 * DG-498: the most text one flush statement carries, in characters: the part
 * rows' texts, or the words. A save stays within it and flushes in one
 * statement; a larger flush (a backfill batch of large documents) is split
 * into statements of at most this much, plus one part or word past it at
 * most.
 */
export const SEARCH_FLUSH_TEXT_MAX = 4_000_000;

const partText = (part) =>
  (part.id?.length ?? 0) +
  part.label.length +
  part.body.length +
  part.foldedLabel.length +
  part.foldedIdentifiers.length +
  part.foldedBody.length;

/** `items` in order, cut into runs of at most `SEARCH_FLUSH_TEXT_MAX` characters (each run holds one at least). */
function chunked(items, size) {
  const chunks = [];
  let chunk = [];
  let total = 0;
  for (const item of items) {
    const n = size(item);
    if (chunk.length && total + n > SEARCH_FLUSH_TEXT_MAX) {
      chunks.push(chunk);
      chunk = [];
      total = 0;
    }
    chunk.push(item);
    total += n;
  }
  if (chunk.length) chunks.push(chunk);
  return chunks;
}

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

/**
 * DG-479: the vectors of a row from folded texts. `$8` title, `$9` labels,
 * `$10` identifiers, `$11` bodies (all NULL for a row without the engine, so
 * both vectors are NULL), `$13` 'simple', `$14` the search language, `$15`
 * to `$18` the weights. No literal in it: the roles test reads the columns an
 * upsert sets up to the first quote.
 */
const VECTORS =
  "(SELECT setweight(to_tsvector($13::regconfig,$8::text)||to_tsvector($14::regconfig,$8::text),$15)||setweight(to_tsvector($13::regconfig,$9::text)||to_tsvector($14::regconfig,$9::text),$16)||setweight(to_tsvector($13::regconfig,$10::text)||to_tsvector($14::regconfig,$10::text),$17) AS head,setweight(to_tsvector($13::regconfig,$11::text)||to_tsvector($14::regconfig,$11::text),$18) AS bodies) v";
/**
 * The upsert of an indexed row. Its CTE first deletes the part rows of the
 * document and source (W2: the part insert, the next statement, sees the
 * delete), so a write adds no statement for the delete.
 */
const UPSERT_INDEXED = `WITH gone AS (DELETE FROM document_search_parts WHERE document_id=$1::uuid AND source=$2::text) INSERT INTO document_search_text(document_id,source,revision_id,publication_id,title_text,body_text,extracted,head_tsv,tsv,truncated) SELECT $1::uuid,$2::text,$3::uuid,$4::uuid,$5::text,$6::text,$7::boolean,v.head,v.head||v.bodies,$12::boolean FROM ${VECTORS} ON CONFLICT (document_id,source) DO UPDATE SET revision_id=EXCLUDED.revision_id,publication_id=EXCLUDED.publication_id,title_text=EXCLUDED.title_text,body_text=EXCLUDED.body_text,extracted=EXCLUDED.extracted,head_tsv=EXCLUDED.head_tsv,tsv=EXCLUDED.tsv,truncated=EXCLUDED.truncated,updated_at=clock_timestamp()`;
const INSERT_MISSING_INDEXED = `INSERT INTO document_search_text(document_id,source,revision_id,publication_id,title_text,body_text,extracted,head_tsv,tsv,truncated) SELECT $1::uuid,$2::text,$3::uuid,$4::uuid,$5::text,$6::text,$7::boolean,v.head,v.head||v.bodies,$12::boolean FROM ${VECTORS} ON CONFLICT (document_id,source) DO NOTHING`;
/**
 * The repair, while the row still names the revision (`$3`) and publication
 * (`$4`) it was read with: `$5` title text, `$6` body text, the rest as VECTORS.
 */
const REPAIR_INDEXED = `UPDATE document_search_text SET title_text=$5::text,body_text=$6::text,extracted=$7::boolean,head_tsv=v.head,tsv=v.head||v.bodies,truncated=$12::boolean,updated_at=clock_timestamp() FROM ${VECTORS} WHERE document_id=$1::uuid AND source=$2::text AND revision_id=$3::uuid AND publication_id IS NOT DISTINCT FROM $4::uuid AND (NOT extracted OR tsv IS NULL)`;
const DELETE_PARTS =
  "DELETE FROM document_search_parts WHERE document_id=$1 AND source=$2";
/**
 * The part rows of every row this transaction wrote and their lexicon words,
 * in one statement just before COMMIT (`tx.beforeCommit`). A part's vector:
 * label B, identifiers C, body D (contract 1, section 4). Only parts whose
 * search row still names their revision are inserted (a row deleted later in
 * the transaction takes none). The CTE adds the words (`$17`): new words
 * only, the transaction's words in one sorted statement, so two transactions
 * adding the same words take their locks in the same order and never
 * deadlock; the lexicon only grows. A data-modifying CTE runs to completion
 * whether or not the outer statement reads it.
 */
const INSERT_PARTS_AND_WORDS =
  "WITH words AS (INSERT INTO search_lexicon(word) SELECT w.word FROM unnest($17::text[]) AS w(word) WHERE NOT EXISTS (SELECT 1 FROM search_lexicon l WHERE l.word=w.word) ORDER BY w.word ON CONFLICT DO NOTHING) INSERT INTO document_search_parts(document_id,source,ordinal,revision_id,part_type,part_id,label,body,tsv) SELECT p.document_id,p.source,p.ordinal,p.revision_id,p.part_type,p.part_id,p.label,p.body,setweight(to_tsvector($12::regconfig,p.flabel)||to_tsvector($13::regconfig,p.flabel),$14)||setweight(to_tsvector($12::regconfig,p.fids)||to_tsvector($13::regconfig,p.fids),$15)||setweight(to_tsvector($12::regconfig,p.fbody)||to_tsvector($13::regconfig,p.fbody),$16) FROM unnest($1::uuid[],$2::text[],$3::integer[],$4::uuid[],$5::text[],$6::text[],$7::text[],$8::text[],$9::text[],$10::text[],$11::text[]) AS p(document_id,source,ordinal,revision_id,part_type,part_id,label,body,flabel,fids,fbody) JOIN document_search_text t ON t.document_id=p.document_id AND t.source=p.source AND t.revision_id=p.revision_id";

const isText = (value) => typeof value === "string";

/** A row's `index` checked: undefined, null, or every text and part well formed. */
function checkedIndex(index) {
  if (index === undefined || index === null) return index;
  if (
    typeof index !== "object" ||
    !["title", "labels", "identifiers", "bodies"].every((key) =>
      isText(index[key]),
    ) ||
    typeof index.truncated !== "boolean" ||
    !Array.isArray(index.parts) ||
    index.parts.length > PART_ROWS_MAX ||
    !Array.isArray(index.words) ||
    !index.words.every((word) => isText(word) && /^\p{L}{4,40}$/u.test(word))
  )
    throw new StoreError("invalid-input");
  index.parts.forEach((part, ordinal) => {
    if (
      part?.ordinal !== ordinal ||
      !PART_TYPES.has(part.type) ||
      !(part.id === null || isText(part.id)) ||
      ![
        "label",
        "body",
        "foldedLabel",
        "foldedIdentifiers",
        "foldedBody",
      ].every((key) => isText(part[key]))
    )
      throw new StoreError("invalid-input");
  });
  return index;
}

/** The parameters `$8` to `$18` of VECTORS (NULL texts without an index). */
function vectorParams(index) {
  return [
    index?.title ?? null,
    index?.labels ?? null,
    index?.identifiers ?? null,
    index?.bodies ?? null,
    index?.truncated ?? false,
    "simple",
    SEARCH_LANGUAGE,
    ...WEIGHTS,
  ];
}

export function searchTextRepositories(tx) {
  /**
   * DG-479: the part rows and words of each row this transaction wrote, by
   * document and source; the last write of a row wins. Stored by `flush`
   * just before COMMIT, after every row write, in one statement (DG-498: or
   * in size-bounded statements, `SEARCH_FLUSH_TEXT_MAX`). A flush resets the
   * stage: a row written after it (after a dry run's constraint check runs
   * the flush early) is staged again and stored by a flush of its own.
   */
  const pending = new Map();
  let flushing = false;
  // DG-574: a rolled-back step of the transaction stages nothing.
  tx.onAttempt?.(() => {
    const rows = [...pending],
      queued = flushing;
    return () => {
      pending.clear();
      for (const [key, row] of rows) pending.set(key, row);
      flushing = queued;
    };
  });
  /**
   * `index`'s part rows and words to store for the row `values` names, or
   * none (`index` null). The caller deleted the row's old part rows in this
   * transaction: in UPSERT_INDEXED's CTE, with DELETE_PARTS, or not at all
   * for a row just inserted. DG-498: a write with no index (null, or
   * undefined before schema 111) drops what an earlier write of the row
   * staged.
   */
  function stage(values, index) {
    const [documentId, source, revisionId] = values;
    const key = `${documentId} ${source}`;
    pending.delete(key);
    if (!index || (index.parts.length === 0 && index.words.length === 0))
      return;
    pending.set(key, { documentId, source, revisionId, index });
    if (flushing) return;
    flushing = true;
    tx.beforeCommit(flush);
  }
  async function flush() {
    const rows = [...pending.values()];
    pending.clear();
    flushing = false;
    if (rows.length === 0) return;
    const parts = chunked(
      rows.flatMap((row) => row.index.parts.map((part) => ({ row, part }))),
      ({ part }) => partText(part),
    );
    // The words stay sorted across the statements, so the lexicon locks are
    // still taken in one order and two flushes never deadlock.
    const words = chunked(
      [...new Set(rows.flatMap((row) => row.index.words))].sort(),
      (word) => word.length,
    );
    for (let n = 0; n < Math.max(parts.length, words.length); n++) {
      const some = parts[n] ?? [];
      await tx.query(INSERT_PARTS_AND_WORDS, [
        some.map(({ row }) => row.documentId),
        some.map(({ row }) => row.source),
        some.map(({ part }) => part.ordinal),
        some.map(({ row }) => row.revisionId),
        some.map(({ part }) => part.type),
        some.map(({ part }) => part.id),
        some.map(({ part }) => part.label),
        some.map(({ part }) => part.body),
        some.map(({ part }) => part.foldedLabel),
        some.map(({ part }) => part.foldedIdentifiers),
        some.map(({ part }) => part.foldedBody),
        "simple",
        SEARCH_LANGUAGE,
        ...WEIGHTS.slice(1),
        words[n] ?? [],
      ]);
    }
  }
  return {
    searchText: {
      /** The row of a save, publication or republication: always the newest. */
      async upsert(row) {
        tx.write();
        const values = checked(row);
        const index = checkedIndex(row.index);
        if (index === undefined) {
          // One literal statement: managed-db-roles.test.mjs reads each column
          // this upsert sets from it.
          await tx.query(
            "INSERT INTO document_search_text(document_id,source,revision_id,publication_id,title_text,body_text,extracted) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (document_id,source) DO UPDATE SET revision_id=EXCLUDED.revision_id,publication_id=EXCLUDED.publication_id,title_text=EXCLUDED.title_text,body_text=EXCLUDED.body_text,extracted=EXCLUDED.extracted,updated_at=clock_timestamp()",
            values,
          );
          stage(values, index);
          return;
        }
        // The old part rows go in the upsert's CTE.
        await tx.query(UPSERT_INDEXED, [...values, ...vectorParams(index)]);
        stage(values, index);
      },
      /**
       * The backfill's row: written only where none exists, so a row a
       * concurrent save or publication wrote wins. 1 when inserted, else 0.
       */
      async insertMissing(row) {
        tx.write();
        const values = checked(row);
        const index = checkedIndex(row.index);
        if (index === undefined)
          return (await tx.query(INSERT_MISSING, values)).rowCount;
        const inserted = (
          await tx.query(INSERT_MISSING_INDEXED, [
            ...values,
            ...vectorParams(index),
          ])
        ).rowCount;
        // Just inserted: the row had no part rows to delete.
        if (inserted === 1) stage(values, index);
        return inserted;
      },
      /**
       * DG-479: a rename without the content engine. The head row keeps its
       * text, takes the lower-cased title and waits, unextracted and without
       * vectors or part rows, for the start-up repair.
       */
      async unbuild({ documentId, titleText }) {
        tx.write();
        requireUuid(documentId);
        if (typeof titleText !== "string")
          throw new StoreError("invalid-input");
        await tx.query(
          "UPDATE document_search_text SET title_text=$2,extracted=false,head_tsv=NULL,tsv=NULL,updated_at=clock_timestamp() WHERE document_id=$1 AND source=$3",
          [documentId, titleText, "head"],
        );
        await tx.query(DELETE_PARTS, [documentId, "head"]);
        pending.delete(`${documentId} head`);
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
       * still names `revisionId` and is still unextracted (DG-479: or has no
       * vectors yet). 1 when rewritten.
       */
      async repair({
        documentId,
        source,
        revisionId,
        publicationId = null,
        titleText,
        bodyText,
        index,
      }) {
        tx.write();
        requireUuid(documentId);
        requireUuid(revisionId);
        if (publicationId !== null) requireUuid(publicationId);
        if (
          !SOURCES.has(source) ||
          typeof titleText !== "string" ||
          typeof bodyText !== "string" ||
          index === null
        )
          throw new StoreError("invalid-input");
        if (checkedIndex(index) !== undefined) {
          // DG-479: also a row whose vectors are not built (migration 111).
          const values = [
            documentId,
            source,
            revisionId,
            publicationId,
            titleText,
            bodyText,
            true,
          ];
          const fixed = (
            await tx.query(REPAIR_INDEXED, [...values, ...vectorParams(index)])
          ).rowCount;
          if (fixed === 1) {
            await tx.query(DELETE_PARTS, [documentId, source]);
            stage(values, index);
          }
          return fixed;
        }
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
