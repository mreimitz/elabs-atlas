import { randomUUID } from "node:crypto";
import { historySchema, row } from "./common.mjs";
import { StoreError } from "../store-errors.mjs";
import { requireUuid } from "../facts.mjs";
import { LAST_CHECK, NOT_INELIGIBLE } from "./subject-eligibility.mjs";
import { ENGINE_USER } from "./administration.mjs";
// Registers the element re-anchoring revision hook (DG-203) wherever the
// repositories are attached, which is every managed write transaction.
import "../comment-anchors.mjs";
import { DOCUMENT_ANCHOR_KINDS } from "../comment-anchors-document.mjs";
import "../comment-anchors-whiteboard.mjs";
// DG-584: comments on a row of a table.
import "../comment-anchors-table.mjs";
// DG-229: comments on a story's slides, scenes and connections.
import "../comment-anchors-story.mjs";

/**
 * DG-203 comments (threads, entries, participants, pictures). Every statement
 * is parameterized and bounded; the comment services decide who may do what
 * and which threads a caller may see, and pass that down as plain filters.
 */
// The advisory lock key of the marker colour rotation (an arbitrary,
// fixed 63-bit value: "atlas comment markers").
const MARKER_COLOR_LOCK = "4702815550212341003";
const THREAD_COLUMNS = `t.id, t.document_id, t.anchor, t.anchor_label, t.revision_id,
  t.publication_id, p.number AS publication_number, t.proposal_id, t.mode, t.patch, t.status,
  t.created_by, t.created_at, t.resolved_by, t.resolved_at, t.resolved_note,
  t.resolved_revision_id, t.orphaned, t.orphaned_revision_id, t.published_anchor,
  t.published_anchor_label`;
/**
 * An active person of tenant `$1`: not suspended and not ineligible by stored
 * evidence (needs `LAST_CHECK` in the FROM list). The mention list's other
 * people and the table people search (DG-585) share it.
 */
const ACTIVE_PERSON = `s.tenant_id=$1 AND s.suspended_at IS NULL AND ${NOT_INELIGIBLE}`;
const THREAD_FROM = `public.comment_threads t
  LEFT JOIN public.publications p ON p.id = t.publication_id`;

const thread = (r) => {
  const t = row(r);
  return (
    t && {
      ...t,
      publicationNumber:
        t.publicationNumber === null ? null : Number(t.publicationNumber),
    }
  );
};
const entry = (r) => row(r);

/**
 * `scope` is what the caller may see on one document: `{ draft: true }`
 * (every thread) or `{ draft: false, maxPublicationNumber }` (threads made on
 * that publication or an earlier one).
 */
function visible(scope, params) {
  if (scope.draft === true) return "TRUE";
  if (!Number.isSafeInteger(scope.maxPublicationNumber))
    throw new StoreError("invalid-input");
  params.push(scope.maxPublicationNumber);
  return `(t.publication_id IS NOT NULL AND p.number <= $${params.length})`;
}

export function commentRepositories(tx) {
  // A schema before migration 040 has no comments (the upgrade suites run
  // the services, and so the revision hook, against older schemas).
  let tables;
  // The anchor kinds a revision re-anchors by name, each with the anchor field
  // that holds the name: a diagram's element ids (DG-203) and a catalog
  // file's entry keys (DG-218).
  const NAMED = { element: "elementId", entry: "key" };
  function namedKind(kind) {
    if (!Object.hasOwn(NAMED, kind)) throw new StoreError("invalid-input");
    return NAMED[kind];
  }
  async function commentTables() {
    tables ??= (await historySchema(tx)).comments;
    return tables;
  }
  async function hasElementThreads(documentId, kind = "element") {
    namedKind(kind);
    if (!(await commentTables())) return false;
    const { rows } = await tx.query(
      "SELECT 1 FROM public.comment_threads WHERE document_id=$1 AND anchor->>'kind'=$2 LIMIT 1",
      [documentId, kind],
    );
    return rows.length > 0;
  }
  return {
    comments: {
      /** The document of a thread, or null. */
      async threadDocument(threadId) {
        requireUuid(threadId);
        const { rows } = await tx.query(
          "SELECT document_id FROM public.comment_threads WHERE id=$1",
          [threadId],
        );
        return rows[0]?.document_id ?? null;
      },
      /** An entry with its thread and document, or null. */
      async entryContext(entryId) {
        requireUuid(entryId);
        const { rows } = await tx.query(
          `SELECT e.id, e.thread_id, e.author_id, e.created_at, e.deleted_at,
                  e.picture_id, t.document_id
             FROM public.comment_entries e
             JOIN public.comment_threads t ON t.id = e.thread_id
            WHERE e.id=$1`,
          [entryId],
        );
        return row(rows[0]);
      },
      async revisionSource(documentId, revisionId) {
        const { rows } = await tx.query(
          "SELECT source_bytes FROM public.revisions WHERE document_id=$1 AND id=$2",
          [documentId, revisionId],
        );
        return rows[0]?.source_bytes ?? null;
      },
      async publication(documentId, publicationId) {
        const { rows } = await tx.query(
          "SELECT id, number, revision_id FROM public.publications WHERE document_id=$1 AND id=$2",
          [documentId, publicationId],
        );
        const p = row(rows[0]);
        return p && { ...p, number: Number(p.number) };
      },
      async proposalTargets(proposalId, documentId) {
        const { rows } = await tx.query(
          "SELECT 1 FROM public.proposals WHERE id=$1 AND target_document_id=$2",
          [proposalId, documentId],
        );
        return rows.length === 1;
      },
      /** Active subjects of this tenant among `ids`, with their object IDs. */
      async subjects(tenantId, ids) {
        if (!ids.length) return [];
        const { rows } = await tx.query(
          `SELECT s.id, s.object_id, s.display_name FROM public.subjects s ${LAST_CHECK}
            WHERE s.tenant_id=$1 AND s.id = ANY($2::uuid[])
              AND s.suspended_at IS NULL AND ${NOT_INELIGIBLE}`,
          [tenantId, ids],
        );
        return rows.map(row);
      },
      /** Display names of any subjects (suspended ones stay attributed). */
      async people(ids) {
        if (!ids.length) return [];
        const { rows } = await tx.query(
          "SELECT id, display_name, marker_color FROM public.subjects WHERE id = ANY($1::uuid[]) ORDER BY id",
          [[...new Set(ids)]],
        );
        return rows.map(row);
      },
      /**
       * Mention candidates of a folder chain: its owners and the user grants
       * on `folderIds` (or every active person of the tenant when the chain
       * grants everyone signed in), matched on `q` (a case-insensitive
       * substring of the display name). The services re-check each candidate
       * with the policy.
       */
      async candidates({ tenantId, folderIds, everyone, q, limit }) {
        const { rows } = await tx.query(
          `SELECT DISTINCT s.id, s.object_id, s.display_name, s.marker_color
             FROM public.subjects s ${LAST_CHECK}
            WHERE s.tenant_id=$1 AND s.suspended_at IS NULL AND ${NOT_INELIGIBLE}
              AND ($5::boolean OR s.id IN (SELECT subject_id FROM public.folder_owners WHERE folder_id = ANY($2::uuid[]))
                OR s.object_id IN (
                  SELECT g.object_id FROM public.folder_grants g
                   WHERE g.folder_id = ANY($2::uuid[]) AND g.principal_type='user'
                     AND g.tenant_id=$1))
              AND ($3 = '' OR strpos(lower(s.display_name), lower($3)) > 0)
            ORDER BY s.display_name, s.id
            LIMIT $4`,
          [tenantId, folderIds, q, limit, everyone === true],
        );
        return rows.map(row);
      },
      /**
       * Known active people of the tenant matching `q` (a case-insensitive
       * substring of the display name), except `excludeIds`; at most `limit`.
       */
      async activePeople({ tenantId, q, excludeIds, limit }) {
        const { rows } = await tx.query(
          `SELECT s.id, s.object_id, s.display_name, s.marker_color
             FROM public.subjects s ${LAST_CHECK}
            WHERE ${ACTIVE_PERSON}
              AND strpos(lower(s.display_name), lower($2)) > 0
              AND NOT (s.id = ANY($3::uuid[]))
            ORDER BY s.display_name, s.id
            LIMIT $4`,
          [tenantId, q, excludeIds, limit],
        );
        return rows.map(row);
      },
      /**
       * DG-585: the people a person cell offers. Active people of the tenant
       * (`ACTIVE_PERSON`) whose display name, or stored sign-in address,
       * contains `q` (case-insensitive), at most `limit`, by name then id.
       * `email` is the identity engine's stored address (administration.mjs
       * `ENGINE_USER`), null where the deployment's sign-in keeps none. No
       * directory is asked.
       */
      async searchPeople({ tenantId, q, limit }) {
        requireUuid(tenantId);
        const { rows } = await tx.query(
          `SELECT s.id, s.display_name, u.email AS email
             FROM public.subjects s ${LAST_CHECK} ${ENGINE_USER}
            WHERE ${ACTIVE_PERSON}
              AND (strpos(lower(s.display_name), lower($2)) > 0
                OR (u.email IS NOT NULL AND strpos(lower(u.email), lower($2)) > 0))
            ORDER BY s.display_name, s.id
            LIMIT $3`,
          [tenantId, q, limit],
        );
        return rows.map((r) => ({
          id: r.id,
          displayName: r.display_name,
          email: typeof r.email === "string" ? r.email : null,
        }));
      },
      /**
       * DG-585: the display names of the people the person cells of one
       * rows answer name, by subject id: the tenant's subjects among `ids`,
       * `[{ id, displayName }]`, in one statement. Unlike `searchPeople` it
       * keeps suspended and ineligible people: those rules decide who may
       * be picked anew, while a cell that already names someone shows who
       * it names (as `people` keeps suspended authors attributed). An id of
       * another tenant, or one no subject has, is left out. Never the
       * sign-in address.
       */
      async peopleNames({ tenantId, ids }) {
        requireUuid(tenantId);
        if (!Array.isArray(ids) || !ids.length) return [];
        ids.forEach((id) => requireUuid(id));
        const { rows } = await tx.query(
          `SELECT s.id, s.display_name FROM public.subjects s
            WHERE s.tenant_id=$1 AND s.id = ANY($2::uuid[])`,
          [tenantId, [...new Set(ids)]],
        );
        return rows.map((r) => ({ id: r.id, displayName: r.display_name }));
      },
      async pictureOf(assetId) {
        const { rows } = await tx.query(
          `SELECT c.asset_id, c.document_id, c.uploaded_by, a.object_key, a.content_type,
                  a.byte_length, a.content_hash,
                  EXISTS (SELECT 1 FROM public.comment_entries e WHERE e.picture_id=c.asset_id) AS used
             FROM public.comment_pictures c JOIN public.asset_objects a ON a.id=c.asset_id
            WHERE c.asset_id=$1`,
          [assetId],
        );
        return row(rows[0]);
      },
      async addPicture({ assetId, documentId, uploadedBy }) {
        tx.write();
        await tx.query(
          "INSERT INTO public.comment_pictures(asset_id, document_id, uploaded_by) VALUES($1,$2,$3)",
          [assetId, documentId, uploadedBy],
        );
      },
      /**
       * `publishedAnchor`: the reader copy of a publication thread whose place
       * in the draft is another one (DG-557); else it is `anchor`.
       */
      async createThread(input) {
        tx.write();
        const id = randomUUID();
        await tx.query(
          `INSERT INTO public.comment_threads
             (id, document_id, anchor, anchor_label, revision_id, publication_id,
              proposal_id, mode, created_by, published_anchor, published_anchor_label,
              patch)
           VALUES($1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9,
                  CASE WHEN $6::uuid IS NULL THEN NULL ELSE COALESCE($11::jsonb, $3::jsonb) END,
                  CASE WHEN $6::uuid IS NULL THEN NULL ELSE $4 END,
                  $10::jsonb)`,
          [
            id,
            input.documentId,
            JSON.stringify(input.anchor),
            input.anchorLabel,
            input.revisionId,
            input.publicationId,
            input.proposalId,
            input.mode,
            input.createdBy,
            input.patch ? JSON.stringify(input.patch) : null,
            input.publishedAnchor
              ? JSON.stringify(input.publishedAnchor)
              : null,
          ],
        );
        return id;
      },
      async addEntry(input) {
        tx.write();
        const id = randomUUID();
        const { rows } = await tx.query(
          `INSERT INTO public.comment_entries
             (id, thread_id, author_id, body, mentions, mention_groups, picture_id, via)
           VALUES($1,$2,$3,$4,$5::uuid[],$6::text[],$7,$8) RETURNING *`,
          [
            id,
            input.threadId,
            input.authorId,
            input.body,
            input.mentions,
            input.mentionGroups,
            input.pictureId,
            input.via,
          ],
        );
        return entry(rows[0]);
      },
      /**
       * The author marker colour (owner design 2026-10-24): set once, the
       * first time a person writes a thread or an entry, to the next value
       * of the 0..5 rotation in order of first comment (the number of
       * people who already have one, modulo 6); never changed after. First
       * comments of different people are serialized by a transaction
       * advisory lock, so two never take the same turn.
       */
      async assignMarkerColor(subjectId) {
        const { rows } = await tx.query(
          "SELECT marker_color FROM public.subjects WHERE id=$1",
          [subjectId],
        );
        if (!rows.length || rows[0].marker_color !== null) return;
        tx.write();
        await tx.query("SELECT pg_advisory_xact_lock($1::bigint)", [
          MARKER_COLOR_LOCK,
        ]);
        await tx.query(
          `UPDATE public.subjects
              SET marker_color = ((SELECT count(*) FROM public.subjects
                                    WHERE marker_color IS NOT NULL) % 6)::smallint
            WHERE id=$1 AND marker_color IS NULL`,
          [subjectId],
        );
      },
      async addParticipants(threadId, subjectIds) {
        if (!subjectIds.length) return;
        tx.write();
        await tx.query(
          `INSERT INTO public.comment_participants(thread_id, subject_id)
           SELECT $1, s FROM unnest($2::uuid[]) AS s ORDER BY s
           ON CONFLICT DO NOTHING`,
          [threadId, [...new Set(subjectIds)]],
        );
      },
      /** One thread, locked for a change when `lock` is set. */
      async thread(threadId, lock = false) {
        const { rows } = await tx.query(
          lock
            ? `SELECT ${THREAD_COLUMNS} FROM public.comment_threads t
                 LEFT JOIN public.publications p ON p.id = t.publication_id
                WHERE t.id=$1 FOR UPDATE OF t`
            : `SELECT ${THREAD_COLUMNS} FROM ${THREAD_FROM} WHERE t.id=$1`,
          [threadId],
        );
        return thread(rows[0]);
      },
      /** DG-216: several threads at once (comment search), unordered. */
      async threads(threadIds) {
        if (threadIds.length === 0) return [];
        const { rows } = await tx.query(
          `SELECT ${THREAD_COLUMNS} FROM ${THREAD_FROM} WHERE t.id = ANY($1::uuid[])`,
          [threadIds],
        );
        return rows.map(thread);
      },
      async entries(threadId, limit) {
        const { rows } = await tx.query(
          `SELECT * FROM public.comment_entries WHERE thread_id=$1
            ORDER BY created_at, id LIMIT $2`,
          [threadId, limit],
        );
        return rows.map(entry);
      },
      async participant(threadId, subjectId) {
        const { rows } = await tx.query(
          "SELECT last_read_at, muted FROM public.comment_participants WHERE thread_id=$1 AND subject_id=$2",
          [threadId, subjectId],
        );
        return row(rows[0]);
      },
      /**
       * The threads of one document the scope admits, newest first. DG-273: with each, the
       * first five people who wrote in it (by their first entry) and how many did, read from
       * its first `entryWindow` entries (the ones its thread view returns).
       */
      async list({
        documentId,
        scope,
        status,
        anchorKind,
        proposalId,
        subjectId,
        limit,
        entryWindow,
      }) {
        const params = [documentId, subjectId];
        const where = [`t.document_id=$1`, visible(scope, params)];
        if (status !== "all") {
          params.push(status);
          where.push(`t.status=$${params.length}`);
        }
        if (anchorKind) {
          // Readers filter on the anchor they are shown (the reader copy).
          params.push(anchorKind);
          where.push(
            `${scope.draft === true ? "t.anchor" : "t.published_anchor"}->>'kind'=$${params.length}`,
          );
        }
        if (proposalId) {
          params.push(proposalId);
          where.push(`t.proposal_id=$${params.length}`);
        }
        params.push(entryWindow);
        const windowParam = params.length;
        params.push(limit + 1);
        const { rows } = await tx.query(
          `SELECT ${THREAD_COLUMNS},
                  (SELECT count(*) FROM public.comment_entries e WHERE e.thread_id=t.id) AS entry_count,
                  first.id AS first_entry_id,
                  coalesce(writers.ids[1:5], '{}') AS participant_ids,
                  coalesce(writers.n, 0) AS participant_count,
                  me.last_read_at, coalesce(me.muted, false) AS muted
             FROM ${THREAD_FROM}
             LEFT JOIN LATERAL (SELECT id FROM public.comment_entries e
                                 WHERE e.thread_id=t.id ORDER BY created_at, id LIMIT 1) first ON TRUE
             LEFT JOIN LATERAL (
               SELECT array_agg(w.author_id ORDER BY w.created_at, w.id) AS ids, count(*) AS n
                 FROM (SELECT DISTINCT ON (s.author_id) s.author_id, s.created_at, s.id
                         FROM (SELECT author_id, created_at, id FROM public.comment_entries e
                                WHERE e.thread_id=t.id ORDER BY created_at, id
                                LIMIT $${windowParam}) s
                        ORDER BY s.author_id, s.created_at, s.id) w) writers ON TRUE
             LEFT JOIN public.comment_participants me ON me.thread_id=t.id AND me.subject_id=$2
            WHERE ${where.join(" AND ")}
            ORDER BY t.created_at DESC, t.id DESC
            LIMIT $${params.length}`,
          params,
        );
        return rows.map((r) => ({
          ...thread(r),
          entryCount: Number(r.entry_count),
          firstEntryId: r.first_entry_id,
          participantIds: r.participant_ids,
          participantCount: Number(r.participant_count),
          lastReadAt: r.last_read_at?.toISOString?.() ?? null,
          muted: r.muted,
        }));
      },
      async entriesById(ids) {
        if (!ids.length) return [];
        const { rows } = await tx.query(
          "SELECT * FROM public.comment_entries WHERE id = ANY($1::uuid[])",
          [ids],
        );
        return rows.map(entry);
      },
      /**
       * Candidate threads for "mine": on documents the subject owns, in
       * folders the subject owns, or that the subject takes part in, newest
       * first. The services keep only those the caller may still see.
       */
      async mineCandidates({ subjectId, status, limit }) {
        const params = [subjectId, limit];
        let filter = "";
        if (status !== "all") {
          params.push(status);
          filter = `AND t.status=$3`;
        }
        const { rows } = await tx.query(
          `SELECT t.id, t.document_id FROM public.comment_threads t
             JOIN public.documents d ON d.id = t.document_id
            WHERE d.deleted_at IS NULL ${filter}
              AND (d.owner_id=$1
                OR EXISTS (SELECT 1 FROM public.folder_owners o WHERE o.folder_id=d.folder_id AND o.subject_id=$1)
                OR EXISTS (SELECT 1 FROM public.comment_participants c WHERE c.thread_id=t.id AND c.subject_id=$1))
            ORDER BY t.created_at DESC, t.id DESC
            LIMIT $2`,
          params,
        );
        return rows.map(row);
      },
      async resolve({ threadId, actorId, note, revisionId }) {
        tx.write();
        await tx.query(
          `UPDATE public.comment_threads
              SET status=$5, resolved_by=$2, resolved_at=clock_timestamp(),
                  resolved_note=$3, resolved_revision_id=$4
            WHERE id=$1`,
          [threadId, actorId, note, revisionId, "resolved"],
        );
      },
      async reopen(threadId) {
        tx.write();
        await tx.query(
          `UPDATE public.comment_threads
              SET status=$2, resolved_by=NULL, resolved_at=NULL,
                  resolved_note=NULL, resolved_revision_id=NULL
            WHERE id=$1`,
          [threadId, "open"],
        );
      },
      /**
       * Re-attaching sets the draft anchor and its orphan state; `published`
       * (`{ anchor, label }`, or null to keep it) moves the reader copy of a
       * publication thread to that anchor (the same target as the publication
       * places it) with that label. The services
       * decide when it may move.
       */
      async reattach({
        threadId,
        anchor,
        anchorLabel,
        orphanedRevisionId,
        published,
      }) {
        tx.write();
        await tx.query(
          `UPDATE public.comment_threads
              SET anchor=$2::jsonb, anchor_label=$3,
                  orphaned=($4::uuid IS NOT NULL), orphaned_revision_id=$4,
                  published_anchor=CASE WHEN $5 AND publication_id IS NOT NULL
                                        THEN $7::jsonb ELSE published_anchor END,
                  published_anchor_label=CASE WHEN $5 AND publication_id IS NOT NULL
                                              THEN $6 ELSE published_anchor_label END
            WHERE id=$1`,
          [
            threadId,
            JSON.stringify(anchor),
            anchorLabel,
            orphanedRevisionId ?? null,
            published !== null && published !== undefined,
            published?.label ?? null,
            published ? JSON.stringify(published.anchor) : null,
          ],
        );
      },
      async setRead(threadId, subjectId) {
        tx.write();
        const { rows } = await tx.query(
          `INSERT INTO public.comment_participants(thread_id, subject_id, last_read_at)
           VALUES($1,$2,clock_timestamp())
           ON CONFLICT (thread_id, subject_id) DO UPDATE SET last_read_at=clock_timestamp()
           RETURNING last_read_at, muted`,
          [threadId, subjectId],
        );
        return row(rows[0]);
      },
      async setMuted(threadId, subjectId, muted) {
        tx.write();
        const { rows } = await tx.query(
          `INSERT INTO public.comment_participants(thread_id, subject_id, muted)
           VALUES($1,$2,$3)
           ON CONFLICT (thread_id, subject_id) DO UPDATE SET muted=$3
           RETURNING last_read_at, muted`,
          [threadId, subjectId, muted],
        );
        return row(rows[0]);
      },
      async lockEntry(entryId) {
        const { rows } = await tx.query(
          "SELECT * FROM public.comment_entries WHERE id=$1 FOR UPDATE",
          [entryId],
        );
        return entry(rows[0]);
      },
      async editEntry({ entryId, body, mentions, mentionGroups }) {
        tx.write();
        const { rows } = await tx.query(
          `UPDATE public.comment_entries
              SET body=$2, mentions=$3::uuid[], mention_groups=$4::text[], edited_at=clock_timestamp()
            WHERE id=$1 RETURNING *`,
          [entryId, body, mentions, mentionGroups],
        );
        return entry(rows[0]);
      },
      async deleteEntry(entryId) {
        tx.write();
        await tx.query(
          `UPDATE public.comment_entries
              SET body=$2, mentions=$3::uuid[], mention_groups=$4::text[], picture_id=NULL,
                  deleted_at=clock_timestamp()
            WHERE id=$1`,
          [entryId, "", [], []],
        );
      },
      /**
       * Whether the document has any thread anchored by name: on an element
       * (the default) or, with `kind: "entry"`, on a catalog entry.
       */
      hasElementThreads,
      /**
       * The re-anchoring of the named threads of one document after a
       * revision (comment-anchors.mjs): open, unorphaned threads whose
       * element (or, with `kind: "entry"`, entry key) is not in `elementIds`
       * become orphaned at `revisionId`; orphaned threads whose name is back
       * are restored.
       */
      async reanchorElements({
        documentId,
        revisionId,
        elementIds,
        kind = "element",
      }) {
        const field = namedKind(kind);
        if (!(await hasElementThreads(documentId, kind))) return;
        tx.write();
        await tx.query(
          `UPDATE public.comment_threads
              SET orphaned=true, orphaned_revision_id=$2
            WHERE document_id=$1 AND anchor->>'kind'=$4 AND status='open'
              AND NOT orphaned AND NOT (anchor->>$5 = ANY($3::text[]))`,
          [documentId, revisionId, elementIds, kind, field],
        );
        await tx.query(
          `UPDATE public.comment_threads
              SET orphaned=false, orphaned_revision_id=NULL
            WHERE document_id=$1 AND anchor->>'kind'=$3 AND orphaned
              AND anchor->>$4 = ANY($2::text[])`,
          [documentId, elementIds, kind, field],
        );
      },
      /**
       * DG-208: the threads of one document anchored in its Markdown (text,
       * block, chart and embed anchors), open or orphaned, for the re-anchor
       * hook (comment-anchors-document.mjs): `{ id, anchor, status, orphaned,
       * revisionId }`, `revisionId` the version it was made on (DG-557).
       * DG-541: or, with `kinds`, the threads of those anchor kinds.
       */
      async documentAnchorThreads(documentId, kinds = DOCUMENT_ANCHOR_KINDS) {
        if (!(await commentTables())) return [];
        const { rows } = await tx.query(
          `SELECT id, anchor, status, orphaned, revision_id AS "revisionId"
             FROM public.comment_threads
            WHERE document_id=$1 AND anchor->>'kind' = ANY($2::text[])
              AND (status='open' OR orphaned)
            ORDER BY created_at, id`,
          [documentId, kinds],
        );
        return rows;
      },
      /**
       * DG-557: every thread of the document on a chart written in its text,
       * resolved ones too, for the conversion that moves them with their
       * chart: `{ id, anchor, orphaned }`.
       */
      async chartAnchorThreads(documentId) {
        if (!(await commentTables())) return [];
        const { rows } = await tx.query(
          `SELECT id, anchor, orphaned FROM public.comment_threads
            WHERE document_id=$1 AND anchor->>'kind'='chart'
            ORDER BY created_at, id`,
          [documentId],
        );
        return rows;
      },
      /**
       * DG-208: applies the re-anchor hook's decisions after a document
       * revision: each `{ threadId, anchor, orphaned }` sets the draft anchor
       * and its orphan state (orphaned at `revisionId`). The reader copy
       * (`published_anchor`) is the publication's and stays as it is.
       */
      async reanchorDocumentThreads({ revisionId, changes }) {
        if (changes.length === 0) return;
        tx.write();
        await tx.query(
          `UPDATE public.comment_threads AS t
              SET anchor=c.anchor, orphaned=c.orphaned,
                  orphaned_revision_id=CASE WHEN c.orphaned THEN $2::uuid END
             FROM jsonb_to_recordset($1::jsonb) AS c(id uuid, anchor jsonb, orphaned boolean)
            WHERE t.id=c.id`,
          [
            JSON.stringify(
              changes.map(({ threadId, anchor, orphaned }) => ({
                id: threadId,
                anchor,
                orphaned,
              })),
            ),
            revisionId,
          ],
        );
      },
      /**
       * DG-238: the distinct current anchors of the document's publication
       * threads whose reader anchor differs from the current anchor
       * (comment-anchors.mjs, `followPublicationAnchors`).
       */
      async readerAnchorsBehind(documentId) {
        if (!(await commentTables())) return [];
        const { rows } = await tx.query(
          `SELECT DISTINCT anchor FROM public.comment_threads
            WHERE document_id=$1 AND publication_id IS NOT NULL
              AND published_anchor IS DISTINCT FROM anchor`,
          [documentId],
        );
        return rows.map((r) => r.anchor);
      },
      /**
       * DG-238: the reader copy of each publication thread whose current
       * anchor is the `anchor` of one of `anchors` (checked against the new
       * publication by the caller) takes its `published` form, the anchor as
       * that publication places it, and its reader label becomes the
       * empty string, as on a draft-access re-attach: the editor's label
       * may name or describe a draft. The match is on the row as updated,
       * so a re-attach committed meanwhile to another anchor is never
       * copied unchecked.
       */
      async followPublication({ documentId, anchors }) {
        if (!anchors.length) return;
        tx.write();
        await tx.query(
          `UPDATE public.comment_threads AS t
              SET published_anchor=c.published, published_anchor_label=''
             FROM jsonb_to_recordset($2::jsonb) AS c(anchor jsonb, published jsonb)
            WHERE t.document_id=$1 AND t.publication_id IS NOT NULL
              AND t.anchor=c.anchor
              AND t.published_anchor IS DISTINCT FROM c.published`,
          [documentId, JSON.stringify(anchors)],
        );
      },
    },
  };
}
