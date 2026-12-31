import { StoreError } from "../store-errors.mjs";
import { requireUuid } from "../facts.mjs";
import { historySchema, row } from "./common.mjs";

/**
 * DG-557: the records of the one-time chart conversion (migration 148):
 * which revisions it wrote (`revision_conversions`) and which charts it made,
 * from what (`chart_conversions`). chart-conversion-services.mjs writes them;
 * a schema before migration 148 has neither, and every read answers as if
 * nothing had been converted.
 */
const CHART_COLUMNS = `m.chart_id,m.chart_revision_id,m.document_id,m.source_revision_id,m.block_id,m.source_name,m.source_title,m.source_hash,m.occurrence,m.changed_from_publication,m.created_at`;

/**
 * SQL: whether a person saved revision `revision` (a table alias of
 * `revisions`), not the conversion. For a statement that only runs on this
 * build's schema.
 */
export const savedByPersonSql = (revision) =>
  `NOT EXISTS (SELECT 1 FROM public.revision_conversions conversion WHERE conversion.revision_id=${revision}.id)`;

/**
 * The next documents by id, and whether the draft or published text of each may
 * hold an older chart: it has a `:::` fence or a block's placement, or the
 * document owns a chart block. Never too few; whoever reads one finds out.
 * The limit bounds the texts searched, not the documents found: a transaction
 * holds the policy row until it ends, so it must not read the whole table.
 */
const CANDIDATES = `SELECT d.id,d.kind,(p.id IS NOT NULL AND d.deleted_at IS NULL) AS published,
  (position(convert_to(':::','UTF8') IN r.source_bytes)>0 OR position(convert_to('::block','UTF8') IN r.source_bytes)>0
   OR position(convert_to(':::','UTF8') IN pr.source_bytes)>0 OR position(convert_to('::block','UTF8') IN pr.source_bytes)>0
   OR EXISTS(SELECT 1 FROM public.document_blocks b WHERE b.document_id=d.id AND b.kind='chart' AND b.deleted_at IS NULL)) IS TRUE AS may_hold
  FROM (SELECT id,kind,head_revision_id,publication_id,deleted_at FROM public.documents
         WHERE kind=ANY($1::text[]) AND ($2::uuid IS NULL OR id>$2::uuid) ORDER BY id LIMIT $3) d
  LEFT JOIN public.revisions r ON r.document_id=d.id AND r.id=d.head_revision_id
  LEFT JOIN public.publications p ON p.document_id=d.id AND p.id=d.publication_id
  LEFT JOIN public.revisions pr ON pr.document_id=d.id AND pr.id=p.revision_id
 ORDER BY d.id`;

export function chartConversionRepositories(tx) {
  const present = async () => (await historySchema(tx)).chartConversions;
  return {
    chartConversions: {
      /**
       * Records that revision `revisionId` of `documentId`, written earlier in
       * this transaction, was written by the conversion. `authoredRevisionId`
       * is the revision whose content it carries (null for a chart's first);
       * one that is itself a conversion stands for the one that names.
       */
      async recordRevision({
        revisionId,
        documentId,
        authoredRevisionId = null,
      }) {
        tx.write();
        [revisionId, documentId].forEach(requireUuid);
        if (authoredRevisionId !== null) requireUuid(authoredRevisionId);
        const { rowCount } = await tx.query(
          `INSERT INTO public.revision_conversions(revision_id,document_id,authored_revision_id,saved_at)
           SELECT r.id,r.document_id,CASE WHEN a.revision_id IS NULL THEN $3::uuid ELSE a.authored_revision_id END,r.created_at
             FROM public.revisions r LEFT JOIN public.revision_conversions a ON a.revision_id=$3::uuid
            WHERE r.id=$1 AND r.document_id=$2`,
          [revisionId, documentId, authoredRevisionId],
        );
        if (rowCount !== 1) throw new StoreError("not-found");
      },
      /**
       * Records chart `chartId` (new in this transaction, its first revision
       * already recorded) as made from `source` ({ name, title, hash,
       * occurrence }, chart-conversion.mjs) in revision `sourceRevisionId` of
       * `documentId`, from its block `blockId` when it was one.
       */
      async recordChart({
        chartId,
        chartRevisionId,
        documentId,
        sourceRevisionId,
        blockId = null,
        source,
        changedFromPublication,
      }) {
        tx.write();
        [chartId, chartRevisionId, documentId, sourceRevisionId].forEach(
          requireUuid,
        );
        if (blockId !== null) requireUuid(blockId);
        if (typeof changedFromPublication !== "boolean")
          throw new StoreError("invalid-input");
        await tx.query(
          "INSERT INTO public.chart_conversions(chart_id,chart_revision_id,document_id,source_revision_id,block_id,source_name,source_title,source_hash,occurrence,changed_from_publication) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
          [
            chartId,
            chartRevisionId,
            documentId,
            sourceRevisionId,
            blockId,
            source.name,
            source.title,
            source.hash,
            source.occurrence,
            changedFromPublication,
          ],
        );
      },
      /**
       * The charts the conversion made in `documentId`, newest first, each
       * with how the chart is now: `owned` (still the document's own, not moved
       * to the library), `deleted`, `unchanged` (its head is what the
       * conversion wrote), `publishedAs`, `publicationId`, `visibility`,
       * `version` and `headRevisionId`.
       */
      async list(documentId) {
        requireUuid(documentId);
        if (!(await present())) return [];
        const { rows } = await tx.query(
          `SELECT ${CHART_COLUMNS},d.deleted_at IS NOT NULL AS deleted,d.parent_document_id IS NOT DISTINCT FROM m.document_id AS owned,
                  d.head_revision_id=m.chart_revision_id AS unchanged,d.published_as,d.publication_id,d.visibility,d.version,d.head_revision_id
             FROM public.chart_conversions m JOIN public.documents d ON d.id=m.chart_id
            WHERE m.document_id=$1 ORDER BY m.created_at DESC,m.chart_id`,
          [documentId],
        );
        return rows.map((r) => {
          const value = row(r);
          return { ...value, version: String(value.version) };
        });
      },
      /** The record of chart `chartId`, or null when the conversion did not make it. */
      async chart(chartId) {
        requireUuid(chartId);
        if (!(await present())) return null;
        return row(
          (
            await tx.query(
              `SELECT ${CHART_COLUMNS} FROM public.chart_conversions m WHERE m.chart_id=$1`,
              [chartId],
            )
          ).rows[0],
        );
      },
      /**
       * Which of `revisionIds` the conversion wrote: a Map from each to the
       * revision a person made that it carries, or to null for a chart's
       * first revision. A revision not in the Map is a person's.
       */
      async authored(revisionIds) {
        if (!Array.isArray(revisionIds) || revisionIds.length > 1000)
          throw new StoreError("invalid-input");
        revisionIds.forEach(requireUuid);
        if (!revisionIds.length || !(await present())) return new Map();
        const { rows } = await tx.query(
          "SELECT revision_id,authored_revision_id FROM public.revision_conversions WHERE revision_id=ANY($1::uuid[])",
          [revisionIds],
        );
        return new Map(
          rows.map((r) => [r.revision_id, r.authored_revision_id]),
        );
      },
      /**
       * The documents that are a private copy of `documentId` or are
       * published as it, with charts the conversion made, by id.
       */
      async counterparts(documentId) {
        requireUuid(documentId);
        if (!(await present())) return [];
        const { rows } = await tx.query(
          `SELECT d.id FROM public.documents d
            WHERE (d.published_as=$1 OR EXISTS(SELECT 1 FROM public.copy_origins o WHERE o.document_id=d.id AND o.source_document_id=$1))
              AND EXISTS(SELECT 1 FROM public.chart_conversions m WHERE m.document_id=d.id)
            ORDER BY d.id`,
          [documentId],
        );
        return rows.map((r) => r.id);
      },
      /**
       * The chart blocks of these documents, by document in the order they
       * were made: `[{ id, title, definition, deleted, headNumber,
       * pinnedNumber }]`, each with its newest definition and the block
       * revision the document's head shows. A deleted block counts only while
       * the head still shows it.
       */
      async blocks(documentIds) {
        if (!Array.isArray(documentIds) || documentIds.length > 1000)
          throw new StoreError("invalid-input");
        documentIds.forEach(requireUuid);
        const { rows } = await tx.query(
          `SELECT b.document_id,b.id,b.title,b.deleted_at,h.number AS head_number,h.definition_yaml,pinned.number AS pinned_number
             FROM public.document_blocks b JOIN public.documents d ON d.id=b.document_id
             JOIN public.document_block_revisions h ON h.document_id=b.document_id AND h.block_id=b.id AND h.id=b.head_revision_id
             LEFT JOIN public.revision_block_pins rp ON rp.revision_id=d.head_revision_id AND rp.block_id=b.id
             LEFT JOIN public.document_block_revisions pinned ON pinned.id=rp.block_revision_id
            WHERE b.kind='chart' AND b.document_id=ANY($1::uuid[]) AND (b.deleted_at IS NULL OR rp.block_id IS NOT NULL)
            ORDER BY b.document_id,b.created_at,b.id`,
          [documentIds],
        );
        const found = new Map();
        for (const r of rows) {
          const list = found.get(r.document_id) ?? [];
          list.push({
            id: r.id,
            title: r.title,
            definition: r.definition_yaml,
            deleted: r.deleted_at !== null,
            headNumber: r.head_number,
            pinnedNumber: r.pinned_number ?? null,
          });
          found.set(r.document_id, list);
        }
        return found;
      },
      /**
       * Looks at the next `limit` documents of `kinds` after id `after` (null:
       * from the start), in the order of their ids. Answers those whose text may
       * hold an older chart, `documents: [{ id, kind, published }]`, which can be
       * none of them, and `next`: the last id looked at, null at the end.
       */
      async candidates({ kinds, after = null, limit }) {
        if (after !== null) requireUuid(after);
        if (!Number.isInteger(limit) || limit < 1 || limit > 1000)
          throw new StoreError("invalid-input");
        const { rows } = await tx.query(CANDIDATES, [[...kinds], after, limit]);
        return {
          documents: rows
            .filter((r) => r.may_hold)
            .map(({ id, kind, published }) => ({ id, kind, published })),
          next: rows.length === limit ? rows.at(-1).id : null,
        };
      },
      /**
       * Why `documentId` must be left alone now: `editing`, `proposal`, or null.
       * `editing: false` does not ask who edits it.
       */
      async busy(documentId, { editing = true } = {}) {
        requireUuid(documentId);
        const schema = await historySchema(tx);
        if (
          editing &&
          schema.editingLocks &&
          (
            await tx.query(
              "SELECT 1 FROM public.editing_locks WHERE document_id=$1 AND expires_at>now()",
              [documentId],
            )
          ).rows.length
        )
          return "editing";
        return (
          await tx.query(
            "SELECT 1 FROM public.proposals WHERE status='submitted' AND (target_document_id=$1 OR submitted_document_id=$1) LIMIT 1",
            [documentId],
          )
        ).rows.length
          ? "proposal"
          : null;
      },
    },
  };
}
