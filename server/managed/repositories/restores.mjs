import { StoreError } from "../store-errors.mjs";
import { requireUuid } from "../facts.mjs";

/**
 * DG-80 operator restore (owner decision 2026-11-24, Q2): reads the restore
 * plans need and the lock that serializes restores of one backed-up document.
 * Internal and unfiltered: only the operator restore CLI's service
 * (`restore-services.mjs`) calls these, after it has proved the actor is an
 * administrator. The audit rows a restore writes are its receipts; no schema
 * change is required.
 */
export const RESTORE_CREATE_ACTION = "operator.restore.create";
export const RESTORE_APPEND_ACTION = "operator.restore.append";
// DG-572: one restore test and how it ended; its resource is the tenant.
export const RESTORE_TEST_ACTION = "operator.restore.test";
// Advisory lock class of a restore of one backed-up document (by its id).
export const RESTORE_LOCK_CLASS = 742913047;
// One read names at most this many documents.
const MAX_IDS = 1000;
const ids = (values) => {
  if (!Array.isArray(values) || values.length > MAX_IDS)
    throw new StoreError("invalid-input");
  for (const v of values) requireUuid(v);
  return values;
};

export function restoreRepositories(tx) {
  return {
    restores: {
      /** Serializes restores of one backed-up document; released at commit or rollback. */
      async lockSource(documentId) {
        requireUuid(documentId);
        tx.write();
        await tx.query("SELECT pg_advisory_xact_lock($1, hashtext($2))", [
          RESTORE_LOCK_CLASS,
          documentId,
        ]);
      },
      /**
       * The stored state of each named document that exists (live or in the Trash):
       * its folder, owner, kind, visibility, version, head revision and that head's
       * content hash, the document it belongs to (an owned chart), its author (who wrote its first version: the only person a
       * private draft is readable by), and whether the paired backed-up revision is one of its own.
       * A document whose owner belongs to another tenant is reported as `foreign`.
       */
      async documentStates({ tenantId, pairs }) {
        requireUuid(tenantId);
        if (!Array.isArray(pairs) || pairs.length > MAX_IDS)
          throw new StoreError("invalid-input");
        if (!pairs.length) return [];
        const documentIds = ids(pairs.map((p) => p.documentId)),
          revisionIds = ids(pairs.map((p) => p.revisionId));
        return (
          await tx.query(
            `SELECT d.id, d.folder_id, d.owner_id, d.kind, d.visibility, d.version, d.head_revision_id,
               d.parent_document_id, d.deleted_at, h.content_hash AS head_content_hash, s.tenant_id<>$3 AS foreign_tenant,
               (SELECT r.actor_id FROM revisions r WHERE r.document_id=d.id AND r.parent_revision_id IS NULL) AS author_id,
               EXISTS(SELECT 1 FROM revisions r WHERE r.document_id=d.id AND r.id=q.revision_id) AS source_revision_present
             FROM unnest($1::uuid[], $2::uuid[]) AS q(document_id, revision_id)
             JOIN documents d ON d.id=q.document_id
             JOIN revisions h ON h.id=d.head_revision_id AND h.document_id=d.id
             JOIN subjects s ON s.id=d.owner_id`,
            [documentIds, revisionIds, tenantId],
          )
        ).rows.map((r) => ({
          documentId: r.id,
          folderId: r.folder_id,
          ownerId: r.owner_id,
          authorId: r.author_id,
          kind: r.kind,
          visibility: r.visibility,
          version: String(r.version),
          headRevisionId: r.head_revision_id,
          parentDocumentId: r.parent_document_id,
          deletedAt: r.deleted_at,
          headContentHash: r.head_content_hash,
          sourceRevisionPresent: r.source_revision_present === true,
          foreign: r.foreign_tenant === true,
        }));
      },
      /**
       * The stored, validated picture with these exact bytes, by content hash: its id and
       * media type, or null. An image asset's text names its picture by that hash.
       */
      async imageObject(contentHash) {
        if (!/^sha256:[a-f0-9]{64}$/.test(contentHash ?? ""))
          throw new StoreError("invalid-input");
        const found = (
          await tx.query(
            "SELECT id, content_type FROM asset_objects WHERE content_hash=$1 AND status='validated' AND content_type LIKE 'image/%' ORDER BY created_at, id LIMIT 1",
            [contentHash],
          )
        ).rows[0];
        return found ? { id: found.id, contentType: found.content_type } : null;
      },
      /**
       * DG-572: the stored objects with these ids, by id: their bytes' hash, media type, whether
       * the upload check passed, and whether a comment or an imported document already holds the
       * object alone (`taken`).
       */
      async assetObjects(assetIds) {
        const out = new Map();
        for (let at = 0; at < assetIds.length; at += MAX_IDS)
          for (const r of (
            await tx.query(
              `SELECT o.id, o.content_hash, o.content_type, o.status,
                 EXISTS(SELECT 1 FROM comment_pictures p WHERE p.asset_id=o.id)
                   OR EXISTS(SELECT 1 FROM document_import_sources s WHERE s.asset_id=o.id) AS taken
               FROM asset_objects o WHERE o.id=ANY($1::uuid[])`,
              [ids(assetIds.slice(at, at + MAX_IDS))],
            )
          ).rows)
            out.set(r.id, {
              contentHash: r.content_hash,
              contentType: r.content_type,
              validated: r.status === "validated",
              taken: r.taken === true,
            });
        return out;
      },
      /**
       * DG-572: the validated pictures each of `pairs` (`{documentId, revisionId}`) links, by
       * `<documentId>/<revisionId>`; a pair that is not stored has no entry.
       */
      async revisionPictures(pairs) {
        const out = new Map();
        for (let at = 0; at < pairs.length; at += MAX_IDS) {
          const part = pairs.slice(at, at + MAX_IDS);
          for (const r of (
            await tx.query(
              `SELECT r.document_id, r.id, a.asset_id
               FROM unnest($1::uuid[], $2::uuid[]) AS q(document_id, revision_id)
               JOIN revisions r ON r.document_id=q.document_id AND r.id=q.revision_id
               JOIN revision_assets a ON a.revision_id=r.id
               JOIN asset_objects o ON o.id=a.asset_id AND o.status='validated'
               ORDER BY r.id, a.asset_id`,
              [
                ids(part.map((p) => p.documentId)),
                ids(part.map((p) => p.revisionId)),
              ],
            )
          ).rows) {
            const key = `${r.document_id}/${r.id}`;
            if (!out.has(key)) out.set(key, []);
            out.get(key).push(r.asset_id);
          }
        }
        return out;
      },
      /**
       * DG-572: the blocks of `documentId` with these ids, deleted ones included, by id, and the
       * lower-case titles its live blocks hold.
       */
      async blocks(documentId, blockIds) {
        requireUuid(documentId);
        const held = (
          await tx.query(
            `SELECT b.id, b.kind, b.title, b.version, b.deleted_at, r.definition_yaml
             FROM document_blocks b JOIN document_block_revisions r ON r.id=b.head_revision_id
             WHERE b.document_id=$1 AND b.id=ANY($2::uuid[])`,
            [documentId, ids(blockIds)],
          )
        ).rows;
        const titles = (
          await tx.query(
            "SELECT lower(title) AS title FROM document_blocks WHERE document_id=$1 AND deleted_at IS NULL",
            [documentId],
          )
        ).rows;
        return {
          held: new Map(
            held.map((r) => [
              r.id,
              {
                kind: r.kind,
                title: r.title,
                version: String(r.version),
                deleted: r.deleted_at !== null,
                definition: r.definition_yaml,
              },
            ]),
          ),
          titles: new Set(titles.map((r) => r.title)),
        };
      },
      /** DG-572: makes a deleted block live again under `title`; its new version. */
      async returnBlock({ documentId, blockId, title }) {
        tx.write();
        requireUuid(documentId);
        requireUuid(blockId);
        const found = (
          await tx.query(
            "UPDATE document_blocks SET deleted_at=NULL,deleted_by=NULL,title=$3,version=version+1 WHERE id=$1 AND document_id=$2 AND deleted_at IS NOT NULL RETURNING version",
            [blockId, documentId, title],
          )
        ).rows[0];
        if (!found) throw new StoreError("precondition-failed");
        return String(found.version);
      },
      /**
       * DG-572: one comment thread as the backup has it, on `revisionId`, the created document's
       * first version. It names no publication: those are not restored with it, and a thread
       * without one is read by fewer people, never more. `proposalId` is the proposal it was made
       * while reviewing, null for most; the restore names one only when it is here (C3c).
       */
      async commentThread(t) {
        tx.write();
        await tx.query(
          `INSERT INTO comment_threads
             (id, document_id, anchor, anchor_label, revision_id, mode, patch, status, created_by, created_at,
              resolved_by, resolved_at, resolved_note, resolved_revision_id, orphaned, orphaned_revision_id,
              proposal_id)
           VALUES($1,$2,$3::jsonb,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$13,
                  CASE WHEN $11::uuid IS NULL THEN NULL ELSE $5::uuid END,$14,
                  CASE WHEN $14::boolean THEN $5::uuid ELSE NULL END,$15)`,
          [
            t.id,
            t.documentId,
            JSON.stringify(t.anchor),
            t.anchorLabel,
            t.revisionId,
            t.mode,
            t.patch ? JSON.stringify(t.patch) : null,
            t.status,
            t.createdBy,
            t.createdAt,
            t.resolvedBy,
            t.resolvedAt,
            t.resolvedNote,
            t.orphaned,
            t.proposalId ?? null,
          ],
        );
      },
      async commentPicture({ assetId, documentId, uploadedBy, createdAt }) {
        tx.write();
        await tx.query(
          "INSERT INTO comment_pictures(asset_id, document_id, uploaded_by, created_at) VALUES($1,$2,$3,$4)",
          [assetId, documentId, uploadedBy, createdAt],
        );
      },
      async commentEntry(e) {
        tx.write();
        await tx.query(
          `INSERT INTO comment_entries
             (id, thread_id, author_id, body, mentions, mention_groups, picture_id, via, created_at, edited_at, deleted_at)
           VALUES($1,$2,$3,$4,$5::uuid[],$6::text[],$7,$8,$9,$10,$11)`,
          [
            e.id,
            e.threadId,
            e.authorId,
            e.body,
            e.mentions,
            e.mentionGroups,
            e.pictureId,
            e.via,
            e.createdAt,
            e.editedAt,
            e.deletedAt,
          ],
        );
      },
      async commentParticipant({ threadId, subjectId, lastReadAt, muted }) {
        tx.write();
        await tx.query(
          "INSERT INTO comment_participants(thread_id, subject_id, last_read_at, muted) VALUES($1,$2,$3,$4)",
          [threadId, subjectId, lastReadAt, muted],
        );
      },
      /**
       * Where a folder sits: null when it does not exist or its chain is deeper than
       * `maxDepth` (or broken) or its owners are not all of `tenantId`; otherwise whether it or an ancestor is in the Trash,
       * whether it lies in a curated area (Public, Catalog or Design: any area slot
       * that is not a Personal one), and the owner of the Personal area it lies in.
       */
      async folderPlace({ tenantId, folderId, maxDepth }) {
        requireUuid(tenantId);
        requireUuid(folderId);
        if (!Number.isSafeInteger(maxDepth) || maxDepth < 0 || maxDepth > 256)
          throw new StoreError("invalid-input");
        const rows = (
          await tx.query(
            `WITH RECURSIVE w AS (
               SELECT id, parent_id, slot, personal_owner_id, deleted_at, 0 AS depth, ARRAY[id] AS path
               FROM folders WHERE id=$1
               UNION ALL
               SELECT f.id, f.parent_id, f.slot, f.personal_owner_id, f.deleted_at, w.depth+1, w.path||f.id
               FROM folders f JOIN w ON f.id=w.parent_id
               WHERE NOT f.id=ANY(w.path) AND w.depth<$2
             ) SELECT parent_id, slot, personal_owner_id, deleted_at IS NOT NULL AS trashed,
                 (SELECT bool_and(s.tenant_id=$3) FROM folder_owners o JOIN subjects s ON s.id=o.subject_id WHERE o.folder_id=$1) AS same_tenant
               FROM w ORDER BY depth`,
            [folderId, maxDepth + 1, tenantId],
          )
        ).rows;
        if (!rows.length || rows.length > maxDepth + 1) return null;
        if (rows[rows.length - 1].parent_id !== null) return null;
        if (rows[0].same_tenant !== true) return null;
        return {
          trashed: rows.some((r) => r.trashed),
          curated: rows.some(
            (r) => r.slot !== null && !r.slot.startsWith("personal-"),
          ),
          personalOwnerId:
            rows.find((r) => r.personal_owner_id !== null)?.personal_owner_id ??
            null,
        };
      },
      /**
       * Earlier restores that created a document from one of the named backed-up
       * documents, oldest first, with the created document's state. Read whole:
       * a restore names the backed-up document only in the receipt's details.
       */
      async priorCreates({ tenantId, sourceDocumentIds }) {
        requireUuid(tenantId);
        ids(sourceDocumentIds);
        if (!sourceDocumentIds.length) return [];
        return (
          await tx.query(
            `SELECT a.resource_id, a.details->>'sourceDocumentId' AS source_document_id,
               a.details->>'contentHash' AS content_hash, d.deleted_at
             FROM audit a JOIN subjects s ON s.id=a.actor_id JOIN documents d ON d.id=a.resource_id
             WHERE a.action=$1 AND s.tenant_id=$2 AND a.details->>'sourceDocumentId'=ANY($3::text[])
             ORDER BY a.created_at, a.id`,
            [RESTORE_CREATE_ACTION, tenantId, sourceDocumentIds],
          )
        ).rows.map((r) => ({
          documentId: r.resource_id,
          sourceDocumentId: r.source_document_id,
          contentHash: r.content_hash,
          deletedAt: r.deleted_at,
        }));
      },
    },
  };
}
