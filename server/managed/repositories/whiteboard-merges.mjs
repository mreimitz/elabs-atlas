import { StoreError } from "../store-errors.mjs";
import { requireUuid } from "../facts.mjs";
import { historySchema } from "./common.mjs";

/**
 * DG-543: the record of a whiteboard merged into another (migration 156).
 * whiteboard-merge-services.mjs writes it; a schema before migration 156 has
 * no table, and every read answers as if no board had ever been merged.
 */
const COLUMNS = `id,source_document_id,target_document_id,actor_id,status,stages,id_map,area_map,frame_id,offset_x,offset_y,blocker,consumers,created_at,updated_at`;

const STATUSES = new Set(["running", "waiting", "done", "abandoned"]);

const record = (r) =>
  r
    ? Object.freeze({
        id: r.id,
        sourceDocumentId: r.source_document_id,
        targetDocumentId: r.target_document_id,
        actorId: r.actor_id,
        status: r.status,
        stages: r.stages ?? {},
        idMap: r.id_map ?? {},
        areaMap: r.area_map ?? {},
        frameId: r.frame_id ?? null,
        offset: { dx: Number(r.offset_x), dy: Number(r.offset_y) },
        blocker: r.blocker ?? null,
        consumers: r.consumers ?? [],
        createdAt: new Date(r.created_at).toISOString(),
        updatedAt: new Date(r.updated_at).toISOString(),
      })
    : null;

export function whiteboardMergeRepositories(tx) {
  const present = async () => (await historySchema(tx)).whiteboardMerges;
  const one = async (sql, values) =>
    record((await tx.query(sql, values)).rows[0]);
  return {
    whiteboardMerges: {
      present,
      async get(id) {
        requireUuid(id);
        if (!(await present())) return null;
        return one(
          `SELECT ${COLUMNS} FROM public.whiteboard_merges WHERE id=$1`,
          [id],
        );
      },
      /** Merge `id`, its row held until the transaction ends, or null. */
      async lock(id) {
        tx.write();
        requireUuid(id);
        if (!(await present())) return null;
        return one(
          `SELECT ${COLUMNS} FROM public.whiteboard_merges WHERE id=$1 FOR UPDATE`,
          [id],
        );
      },
      /**
       * The live documents whose references name board `sourceId` or one of its own charts (the
       * charts themselves left out), at most `limit`: each row's metadata, whether its head
       * (`head`) or its current publication (`publication`) names them, whether its head names
       * one of the charts (`viaChart`, which a merge cannot rewrite), and whether it has an
       * approval request not yet decided (`held`). Metadata only: the service decides what the
       * caller may see of each.
       */
      async consumers(sourceId, limit) {
        requireUuid(sourceId);
        const { rows } = await tx.query(
          `SELECT d.id, d.kind, d.title, d.head_revision_id, d.publication_id,
                  d.folder_id, d.visibility,
                  (SELECT r.actor_id FROM public.revisions r
                    WHERE r.document_id=d.id AND r.parent_revision_id IS NULL
                    ORDER BY r.id LIMIT 1) AS author_id,
                  bool_or(e.role='head' AND e.revision_id=d.head_revision_id) AS head,
                  bool_or(e.role='publication' AND e.publication_id=d.publication_id) AS publication,
                  bool_or(e.role='head' AND e.revision_id=d.head_revision_id
                          AND e.target_document_id<>$1) AS via_chart,
                  EXISTS(SELECT 1 FROM public.proposals p
                          WHERE p.status='submitted'
                            AND (p.target_document_id=d.id OR p.submitted_document_id=d.id)) AS held
             FROM public.reference_edges e
             JOIN public.documents d ON d.id=e.source_document_id
            WHERE (e.target_document_id=$1
                   OR e.target_document_id IN (SELECT c.id FROM public.documents c
                                                WHERE c.parent_document_id=$1))
              AND d.deleted_at IS NULL
              AND d.id<>$1
              AND d.parent_document_id IS DISTINCT FROM $1
            GROUP BY d.id
            ORDER BY lower(left(d.title, 512)), d.id
            LIMIT $2`,
          [sourceId, limit],
        );
        return rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          title: r.title,
          head_revision_id: r.head_revision_id,
          publication_id: r.publication_id,
          folder_id: r.folder_id,
          visibility: r.visibility,
          author_id: r.author_id,
          head: r.head === true,
          publication: r.publication === true,
          viaChart: r.via_chart === true,
          held: r.held === true,
        }));
      },
      /** Whether document `documentId` has an approval request not yet decided. */
      async held(documentId) {
        requireUuid(documentId);
        return (
          await tx.query(
            `SELECT EXISTS(SELECT 1 FROM public.proposals
                            WHERE status='submitted'
                              AND (target_document_id=$1 OR submitted_document_id=$1)) AS found`,
            [documentId],
          )
        ).rows[0].found;
      },
      /** The comment threads on board `documentId`: `{ id, anchor }` each. */
      async threads(documentId) {
        requireUuid(documentId);
        return (
          await tx.query(
            `SELECT id, anchor FROM public.comment_threads WHERE document_id=$1 ORDER BY created_at, id`,
            [documentId],
          )
        ).rows.map((r) => ({ id: r.id, anchor: r.anchor }));
      },
      /**
       * Moves thread `threadId` to board `documentId` at its revision `revisionId` with `anchor`,
       * and the pictures of its entries with it. A thread on the reader copy of a publication
       * becomes a thread on the board (the publication is the source's); a resolved one stays
       * resolved, at the revision it moved to.
       */
      async moveThread({ threadId, documentId, revisionId, anchor }) {
        tx.write();
        [threadId, documentId, revisionId].forEach(requireUuid);
        await tx.query(
          `UPDATE public.comment_threads
              SET document_id=$2, revision_id=$3, anchor=$4::jsonb,
                  publication_id=NULL, published_anchor=NULL, published_anchor_label=NULL,
                  proposal_id=NULL, orphaned=false, orphaned_revision_id=NULL,
                  resolved_revision_id=CASE WHEN status='resolved' THEN $3::uuid END
            WHERE id=$1`,
          [threadId, documentId, revisionId, JSON.stringify(anchor)],
        );
        await tx.query(
          `UPDATE public.comment_pictures SET document_id=$2
            WHERE asset_id IN (SELECT picture_id FROM public.comment_entries
                                WHERE thread_id=$1 AND picture_id IS NOT NULL)`,
          [threadId, documentId],
        );
      },
      /** The unfinished (running or waiting) merge of board `sourceId`, or null. */
      async active(sourceId) {
        requireUuid(sourceId);
        if (!(await present())) return null;
        return one(
          `SELECT ${COLUMNS} FROM public.whiteboard_merges WHERE source_document_id=$1 AND status IN ('running','waiting')`,
          [sourceId],
        );
      },
      /** The done merge that retired board `sourceId` (the newest), or null. */
      async retiredInto(sourceId) {
        requireUuid(sourceId);
        if (!(await present())) return null;
        return one(
          `SELECT ${COLUMNS} FROM public.whiteboard_merges WHERE source_document_id=$1 AND status='done' ORDER BY updated_at DESC LIMIT 1`,
          [sourceId],
        );
      },
      /** The unfinished merges that take from or add to board `documentId`, oldest first. */
      async unfinishedOf(documentId) {
        requireUuid(documentId);
        if (!(await present())) return [];
        return (
          await tx.query(
            `SELECT ${COLUMNS} FROM public.whiteboard_merges WHERE (source_document_id=$1 OR target_document_id=$1) AND status IN ('running','waiting') ORDER BY created_at, id`,
            [documentId],
          )
        ).rows.map(record);
      },
      async create({ id, sourceDocumentId, targetDocumentId, actorId, now }) {
        tx.write();
        [id, sourceDocumentId, targetDocumentId, actorId].forEach(requireUuid);
        if (!(await present())) throw new StoreError("store-unavailable");
        // Null when the source already has an unfinished merge (whiteboard_merges_active).
        return one(
          `INSERT INTO public.whiteboard_merges(id,source_document_id,target_document_id,actor_id,status,created_at,updated_at)
           VALUES($1,$2,$3,$4,'running',$5,$5)
           ON CONFLICT (source_document_id) WHERE status IN ('running','waiting') DO NOTHING
           RETURNING ${COLUMNS}`,
          [id, sourceDocumentId, targetDocumentId, actorId, now],
        );
      },
      /**
       * Writes the fields `patch` names (status, stages, idMap, areaMap, frameId, offset, blocker,
       * consumers) of merge `id` and answers the record.
       */
      async update(id, patch, now) {
        tx.write();
        requireUuid(id);
        if (patch.status !== undefined && !STATUSES.has(patch.status))
          throw new StoreError("invalid-input");
        const sets = [],
          values = [id, now];
        const set = (column, value) => {
          values.push(value);
          sets.push(`${column}=$${values.length}`);
        };
        if (patch.status !== undefined) set("status", patch.status);
        if (patch.stages !== undefined)
          set("stages", JSON.stringify(patch.stages));
        if (patch.idMap !== undefined)
          set("id_map", JSON.stringify(patch.idMap));
        if (patch.areaMap !== undefined)
          set("area_map", JSON.stringify(patch.areaMap));
        if (patch.frameId !== undefined) set("frame_id", patch.frameId);
        if (patch.offset !== undefined) {
          set("offset_x", patch.offset.dx);
          set("offset_y", patch.offset.dy);
        }
        if (patch.blocker !== undefined)
          set(
            "blocker",
            patch.blocker === null ? null : JSON.stringify(patch.blocker),
          );
        if (patch.consumers !== undefined)
          set("consumers", JSON.stringify(patch.consumers));
        const found = await one(
          `UPDATE public.whiteboard_merges SET updated_at=$2${sets.length ? "," : ""}${sets.join(",")} WHERE id=$1 RETURNING ${COLUMNS}`,
          values,
        );
        if (!found) throw new StoreError("not-found");
        return found;
      },
    },
  };
}
