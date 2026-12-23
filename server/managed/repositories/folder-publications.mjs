import { historySchema, row, requireRow } from "./common.mjs";
import { StoreError } from "../store-errors.mjs";
import { requireUuid } from "../facts.mjs";
import { inLibrarySql, OWNED_KIND } from "../owned-charts.mjs";

/**
 * DG-181 folder publications (migration 037): a request or direct
 * publication of a whole Personal folder to Public, its folder map and its
 * document snapshot, plus the bounded reads the services plan one with.
 * Every statement is parameterized; the services decide who may do what.
 *
 * DG-341 (migration 078): a publication is published in batches, each its
 * own transaction; `publishing` counts what is done (`foldersDone`,
 * `publishedCount`), `stopped` ends one whose rest was withdrawn. An item
 * counts as published once its publication is approved, or publishing or
 * stopped with the item below `published_count` (`DONE_ITEM`).
 */
const STATUSES = new Set([
  "submitted",
  "publishing",
  "approved",
  "rejected",
  "withdrawn",
  "stopped",
]);
/** The snapshot bounds (migration 078; the services cap below them). */
export const MAX_SNAPSHOT_FOLDERS = 250;
export const MAX_SNAPSHOT_ITEMS = 1000;
const FAILURES = new Set([
  "conflict",
  "locked",
  "project-slug-taken",
  "capacity-exceeded",
]);
// The SQL of "item `i` of publication `f` is published" (migration 078).
const DONE_ITEM = (f, i) =>
  `(${f}.status='approved' OR (${f}.status IN ('publishing','stopped') AND ${i}.position<${f}.published_count))`;
const MODES = new Set(["request", "direct"]);
const FOLDER_ACTIONS = new Set(["create", "existing"]);
const ITEM_ACTIONS = new Set(["create", "update", "unchanged"]);
const HASH = /^sha256:[a-f0-9]{64}$/;

function text(value, chars, bytes, nonempty = false) {
  if (
    typeof value !== "string" ||
    !value.isWellFormed() ||
    value.includes("\0") ||
    [...value].length > chars ||
    Buffer.byteLength(value) > bytes ||
    (nonempty && !value.length)
  )
    throw new StoreError("invalid-input");
  return value;
}
const uuids = (ids, max) => {
  if (!Array.isArray(ids) || ids.length > max)
    throw new StoreError("invalid-input");
  ids.forEach(requireUuid);
  return ids;
};

// A source's (`s`) Public copy `d`: its live state and current publication
// (`pub`, revision `r`), and the source revision a folder publication made
// that one from.
const COPY_COLUMNS = `d.folder_id,d.owner_id,d.kind,d.title,d.version,d.head_revision_id,d.visibility,(d.deleted_at IS NOT NULL) AS deleted,d.publication_id,pub.revision_id AS publication_revision_id,pub.revision_document_id AS publication_revision_document_id,r.content_hash AS publication_content_hash,(SELECT i2.source_revision_id FROM folder_publication_items i2 JOIN folder_publications f2 ON f2.id=i2.folder_publication_id AND ${DONE_ITEM("f2", "i2")} WHERE i2.public_document_id=d.id AND i2.source_document_id=s.id AND i2.content_hash=r.content_hash ORDER BY f2.decision_at DESC,f2.id LIMIT 1) AS published_source_revision_id,to_jsonb(d)->>'parent_document_id' AS parent_document_id`;

export function folderPublicationRepositories(tx) {
  // A schema before migration 037 has no folder publications (the upgrade
  // suites run the services against older schemas).
  let tables;
  const present = async () =>
    (tables ??= (await historySchema(tx)).folderPublications);
  async function children(id) {
    const folders = (
      await tx.query(
        "SELECT source_folder_id,public_folder_id,public_parent_id,action,name,depth FROM folder_publication_folders WHERE folder_publication_id=$1 ORDER BY depth,source_folder_id",
        [id],
      )
    ).rows.map(row);
    const items = (
      await tx.query(
        // DG-574: `source_parent_id` is the document an owned chart belongs to.
        "SELECT i.position,i.source_document_id,i.source_revision_id,i.source_folder_id,i.public_document_id,i.action,i.kind,i.title,i.content_hash,to_jsonb(s)->>'parent_document_id' AS source_parent_id FROM folder_publication_items i LEFT JOIN documents s ON s.id=i.source_document_id WHERE i.folder_publication_id=$1 ORDER BY i.position",
        [id],
      )
    ).rows.map(row);
    return { folders, items };
  }
  return {
    folderPublications: {
      /**
       * A new publication (status `submitted`, version 1) and its whole
       * snapshot, with the audit row the migration requires.
       */
      async insert({
        id,
        tenantId,
        mode,
        requesterId,
        sourceFolderId,
        destinationFolderId,
        publicFolderId,
        summary,
        readerIds = null,
        folders,
        items,
        audit,
      }) {
        tx.write();
        // Migration 075: who may see the folder it creates, null for
        // everyone. Written only when chosen, so the schemas before 075 the
        // upgrade suites run keep working for "everyone".
        if (readerIds !== null) {
          uuids(readerIds, 50);
          if (
            !readerIds.length ||
            new Set(readerIds).size !== readerIds.length ||
            readerIds.includes(requesterId)
          )
            throw new StoreError("invalid-input");
        }
        [
          id,
          tenantId,
          requesterId,
          sourceFolderId,
          destinationFolderId,
          publicFolderId,
        ].forEach(requireUuid);
        if (
          !MODES.has(mode) ||
          !Array.isArray(folders) ||
          !folders.length ||
          folders.length > MAX_SNAPSHOT_FOLDERS ||
          !Array.isArray(items) ||
          items.length > MAX_SNAPSHOT_ITEMS ||
          audit?.actorId !== requesterId
        )
          throw new StoreError("invalid-input");
        text(summary, 4000, 16000);
        await tx.query(
          readerIds === null
            ? "INSERT INTO folder_publications(id,tenant_id,mode,status,requester_id,source_folder_id,destination_folder_id,public_folder_id,summary) VALUES($1,$2,$3,'submitted',$4,$5,$6,$7,$8)"
            : "INSERT INTO folder_publications(id,tenant_id,mode,status,requester_id,source_folder_id,destination_folder_id,public_folder_id,summary,reader_ids) VALUES($1,$2,$3,'submitted',$4,$5,$6,$7,$8,$9::uuid[])",
          [
            id,
            tenantId,
            mode,
            requesterId,
            sourceFolderId,
            destinationFolderId,
            publicFolderId,
            summary,
            ...(readerIds === null ? [] : [readerIds]),
          ],
        );
        // DG-341: one statement per table, however big the snapshot.
        const fc = [[], [], [], [], [], []];
        for (const f of folders) {
          [f.sourceFolderId, f.publicFolderId, f.publicParentId].forEach(
            requireUuid,
          );
          if (
            !FOLDER_ACTIONS.has(f.action) ||
            !Number.isInteger(f.depth) ||
            f.depth < 0 ||
            f.depth > 24
          )
            throw new StoreError("invalid-input");
          text(f.name, 255, 1020, true);
          [
            f.sourceFolderId,
            f.publicFolderId,
            f.publicParentId,
            f.action,
            f.name,
            f.depth,
          ].forEach((v, k) => fc[k].push(v));
        }
        await tx.query(
          "INSERT INTO folder_publication_folders(folder_publication_id,source_folder_id,public_folder_id,public_parent_id,action,name,depth) SELECT $1,s,p,pp,a,n,d FROM unnest($2::uuid[],$3::uuid[],$4::uuid[],$5::text[],$6::text[],$7::int[]) AS t(s,p,pp,a,n,d)",
          [id, ...fc],
        );
        const ic = [[], [], [], [], [], [], [], [], [], []];
        for (const [position, item] of items.entries()) {
          [
            item.sourceDocumentId,
            item.sourceRevisionId,
            item.sourceFolderId,
            item.publicDocumentId,
          ].forEach(requireUuid);
          if (
            !ITEM_ACTIONS.has(item.action) ||
            typeof item.kind !== "string" ||
            !HASH.test(item.contentHash ?? "")
          )
            throw new StoreError("invalid-input");
          text(item.title, 512, 2048, true);
          [
            position,
            item.sourceDocumentId,
            item.sourceRevisionId,
            item.sourceFolderId,
            item.publicDocumentId,
            item.action,
            item.kind,
            item.title,
            item.contentHash,
          ].forEach((v, k) => ic[k].push(v));
        }
        if (items.length)
          await tx.query(
            "INSERT INTO folder_publication_items(folder_publication_id,position,source_document_id,source_revision_id,source_folder_id,public_document_id,action,kind,title,content_hash) SELECT $1,o,sd,sr,sf,pd,a,k,ti,h FROM unnest($2::int[],$3::uuid[],$4::uuid[],$5::uuid[],$6::uuid[],$7::text[],$8::text[],$9::text[],$10::text[]) AS t(o,sd,sr,sf,pd,a,k,ti,h)",
            [id, ...ic.slice(0, 9)],
          );
        await tx.audit.append({ ...audit, resourceId: id, resourceVersion: 1 });
        return tx.folderPublications.get(id);
      },
      /**
       * DG-341: the document and bytes of each of these revisions, by
       * revision id, in one statement (a snapshot's hashes).
       */
      async sourceBytes(revisionIds) {
        const out = new Map();
        if (!revisionIds.length) return out;
        for (const v of (
          await tx.query(
            "SELECT id,document_id,source_bytes FROM revisions WHERE id=ANY($1::uuid[])",
            [revisionIds],
          )
        ).rows)
          out.set(v.id, {
            documentId: v.document_id,
            sourceBytes: v.source_bytes,
          });
        return out;
      },
      /**
       * One publication with its folder map and items, or `not-found`.
       * `lock` takes its row lock, before any decision on it.
       */
      async get(id, { lock = false } = {}) {
        requireUuid(id);
        if (lock) tx.write();
        const value = requireRow(
          (
            await tx.query(
              `SELECT * FROM folder_publications WHERE id=$1${lock ? " FOR UPDATE" : ""}`,
              [id],
            )
          ).rows[0],
        );
        return { ...value, ...(await children(id)) };
      },
      /**
       * The one refusal of a submitted publication (rejected or withdrawn),
       * with its audit row. Approval starts publishing in `advance`.
       */
      async decide({
        id,
        expectedVersion,
        status,
        actorId,
        decisionAt,
        comment,
        audit,
      }) {
        requireUuid(id);
        requireUuid(actorId);
        text(comment, 4000, 16000);
        if (
          !["rejected", "withdrawn"].includes(status) ||
          !Number.isFinite(decisionAt) ||
          audit?.actorId !== actorId
        )
          throw new StoreError("invalid-input");
        tx.write();
        const updated = (
          await tx.query(
            "UPDATE folder_publications SET status=$3,decision_actor_id=$4,decision_at=$5,decision_comment=$6,version=version+1 WHERE id=$1 AND version=$2 AND status='submitted' RETURNING id,version",
            [
              id,
              expectedVersion,
              status,
              actorId,
              new Date(decisionAt),
              comment,
            ],
          )
        ).rows[0];
        if (!updated) throw new StoreError("precondition-failed");
        const value = row(updated);
        await tx.audit.append({
          ...audit,
          resourceId: id,
          resourceVersion: value.version,
        });
        return value;
      },
      /**
       * DG-341: one committed batch of a submitted or publishing
       * publication: `foldersDone` folders and the items below
       * `publishedCount` are now published, `status` is `publishing` or
       * (everything done) `approved`, and any recorded failure is cleared.
       * From `submitted` it records the decision (`decision`: actorId,
       * decisionAt, comment) too. With its audit row.
       */
      async advance({
        id,
        expectedVersion,
        status,
        foldersDone,
        publishedCount,
        decision = null,
        audit,
      }) {
        requireUuid(id);
        if (
          !["publishing", "approved"].includes(status) ||
          !Number.isInteger(foldersDone) ||
          foldersDone < 0 ||
          foldersDone > MAX_SNAPSHOT_FOLDERS ||
          !Number.isInteger(publishedCount) ||
          publishedCount < 0 ||
          publishedCount > MAX_SNAPSHOT_ITEMS ||
          !audit?.actorId
        )
          throw new StoreError("invalid-input");
        if (decision) {
          requireUuid(decision.actorId);
          text(decision.comment, 4000, 16000);
          if (
            !Number.isFinite(decision.decisionAt) ||
            audit.actorId !== decision.actorId
          )
            throw new StoreError("invalid-input");
        }
        tx.write();
        const updated = (
          await tx.query(
            decision
              ? "UPDATE folder_publications SET status=$3,folders_done=$4,published_count=$5,batch_count=batch_count+1,failure_code=NULL,failure_position=NULL,failure_at=NULL,decision_actor_id=$6,decision_at=$7,decision_comment=$8,version=version+1 WHERE id=$1 AND version=$2 AND status='submitted' RETURNING id,version"
              : "UPDATE folder_publications SET status=$3,folders_done=$4,published_count=$5,batch_count=batch_count+1,failure_code=NULL,failure_position=NULL,failure_at=NULL,version=version+1 WHERE id=$1 AND version=$2 AND status='publishing' RETURNING id,version",
            [
              id,
              expectedVersion,
              status,
              foldersDone,
              publishedCount,
              ...(decision
                ? [
                    decision.actorId,
                    new Date(decision.decisionAt),
                    decision.comment,
                  ]
                : []),
            ],
          )
        ).rows[0];
        if (!updated) throw new StoreError("precondition-failed");
        const value = row(updated);
        await tx.audit.append({
          ...audit,
          resourceId: id,
          resourceVersion: value.version,
        });
        return value;
      },
      /**
       * DG-341: why the last batch of a publishing publication was rolled
       * back (`code`, the item `position` it stopped at or null), recorded
       * in a transaction of its own, with its audit row.
       */
      async recordFailure({ id, expectedVersion, code, position, at, audit }) {
        requireUuid(id);
        if (
          !FAILURES.has(code) ||
          (position !== null &&
            (!Number.isInteger(position) ||
              position < 0 ||
              position >= MAX_SNAPSHOT_ITEMS)) ||
          !Number.isFinite(at) ||
          !audit?.actorId
        )
          throw new StoreError("invalid-input");
        tx.write();
        const updated = (
          await tx.query(
            "UPDATE folder_publications SET failure_code=$3,failure_position=$4,failure_at=$5,version=version+1 WHERE id=$1 AND version=$2 AND status='publishing' RETURNING id,version",
            [id, expectedVersion, code, position, new Date(at)],
          )
        ).rows[0];
        if (!updated) throw new StoreError("precondition-failed");
        const value = row(updated);
        await tx.audit.append({
          ...audit,
          resourceId: id,
          resourceVersion: value.version,
        });
        return value;
      },
      /**
       * DG-341: a publishing publication's rest withdrawn by `actorId`:
       * `stopped`, its finished batches staying published.
       */
      async stop({ id, expectedVersion, actorId, at, audit }) {
        requireUuid(id);
        requireUuid(actorId);
        if (!Number.isFinite(at) || audit?.actorId !== actorId)
          throw new StoreError("invalid-input");
        tx.write();
        const updated = (
          await tx.query(
            "UPDATE folder_publications SET stopped_actor_id=$3,stopped_at=$4,version=version+1,status='stopped' WHERE id=$1 AND version=$2 AND status='publishing' RETURNING id,version",
            [id, expectedVersion, actorId, new Date(at)],
          )
        ).rows[0];
        if (!updated) throw new StoreError("precondition-failed");
        const value = row(updated);
        await tx.audit.append({
          ...audit,
          resourceId: id,
          resourceVersion: value.version,
        });
        return value;
      },
      /**
       * The newest publications of the tenant, newest first, at most
       * `limit`: those `requesterId` asked for, or (without one) every
       * publication of `status`. Rows only; items are counted, and each
       * names its source folder (`name`) and how its root was mapped
       * (`rootAction`).
       */
      async list({
        tenantId,
        requesterId = null,
        status = null,
        sourceFolderId = null,
        limit = 50,
      }) {
        const statuses =
          status === null ? null : Array.isArray(status) ? status : [status];
        requireUuid(tenantId);
        if (requesterId !== null) requireUuid(requesterId);
        if (sourceFolderId !== null) requireUuid(sourceFolderId);
        if (
          (statuses !== null &&
            (!statuses.length || !statuses.every((v) => STATUSES.has(v)))) ||
          !Number.isInteger(limit) ||
          limit < 1 ||
          limit > 200
        )
          throw new StoreError("invalid-input");
        return (
          await tx.query(
            "SELECT f.*,(SELECT count(*) FROM folder_publication_items i WHERE i.folder_publication_id=f.id)::int AS item_count,(SELECT m.name FROM folder_publication_folders m WHERE m.folder_publication_id=f.id AND m.depth=0) AS name,(SELECT m.action FROM folder_publication_folders m WHERE m.folder_publication_id=f.id AND m.depth=0) AS root_action FROM folder_publications f WHERE f.tenant_id=$1 AND ($2::uuid IS NULL OR f.requester_id=$2) AND ($3::text[] IS NULL OR f.status=ANY($3::text[])) AND ($4::uuid IS NULL OR f.source_folder_id=$4) ORDER BY f.created_at DESC,f.id DESC LIMIT $5",
            [tenantId, requesterId, statuses, sourceFolderId, limit],
          )
        ).rows.map(row);
      },
      /**
       * GitHub #16: how many open (submitted) folder publications reach the
       * folders `folderIds` or the documents `documentIds` (as the source
       * folder, the destination, one of the folders or one of the
       * documents of the request). A folder they reach may not go to the
       * Trash until each is decided or withdrawn.
       */
      async openReaching({ folderIds, documentIds }) {
        uuids(folderIds, 1000);
        uuids(documentIds, 1000);
        const found = (
          await tx.query(
            "SELECT count(*)::int AS n FROM folder_publications f WHERE f.status IN ('submitted','publishing') AND (f.source_folder_id=ANY($1::uuid[]) OR f.destination_folder_id=ANY($1::uuid[]) OR f.public_folder_id=ANY($1::uuid[]) OR EXISTS(SELECT 1 FROM folder_publication_folders m WHERE m.folder_publication_id=f.id AND (m.source_folder_id=ANY($1::uuid[]) OR m.public_folder_id=ANY($1::uuid[]))) OR EXISTS(SELECT 1 FROM folder_publication_items i WHERE i.folder_publication_id=f.id AND (i.source_document_id=ANY($2::uuid[]) OR i.public_document_id=ANY($2::uuid[]))))",
            [folderIds, documentIds],
          )
        ).rows[0];
        if (!Number.isInteger(found?.n)) throw new StoreError("unavailable");
        return found.n;
      },
      /**
       * Owner request 2026-11-06: the people who own the Public folder
       * `folderId` through a co-owner grant on it or on an ordinary
       * (slotless) folder above it, up to its access boundary, as the
       * policy counts them (`folderPrincipals`). A hidden folder made below
       * it keeps each of them as a co-owner.
       */
      async publicCoOwners(folderId) {
        requireUuid(folderId);
        return (
          await tx.query(
            "WITH RECURSIVE up(id,parent_id,access_mode,slot,depth) AS (SELECT id,parent_id,access_mode,slot,0 FROM folders WHERE id=$1 UNION ALL SELECT p.id,p.parent_id,p.access_mode,p.slot,u.depth+1 FROM up u JOIN folders p ON p.id=u.parent_id WHERE u.access_mode='inherited' AND u.depth<64) SELECT DISTINCT s.id,s.object_id FROM up JOIN folder_owners o ON o.folder_id=up.id JOIN subjects s ON s.id=o.subject_id WHERE up.slot IS NULL ORDER BY s.id",
            [folderId],
          )
        ).rows.map(row);
      },
      /**
       * The hidden Public folder whose readers see `folderId` (the nearest
       * restricted folder at or above it that is not a root), or null when
       * everyone who sees the area root sees it.
       */
      async hiddenBoundary(folderId) {
        requireUuid(folderId);
        return (
          (
            await tx.query(
              "WITH RECURSIVE up(id,parent_id,access_mode,depth) AS (SELECT id,parent_id,access_mode,0 FROM folders WHERE id=$1 UNION ALL SELECT p.id,p.parent_id,p.access_mode,u.depth+1 FROM up u JOIN folders p ON p.id=u.parent_id WHERE u.access_mode='inherited' AND u.depth<64) SELECT id FROM up WHERE access_mode='restricted' AND parent_id IS NOT NULL",
              [folderId],
            )
          ).rows[0]?.id ?? null
        );
      },
      /**
       * Who may see the Public folder `folderId`: `restricted` with the
       * people its own reader grants name (the subjects they map to, at most
       * 50), or inherited (everyone who sees the folder above).
       */
      async folderReaders(folderId) {
        requireUuid(folderId);
        const folder = (
          await tx.query("SELECT access_mode FROM folders WHERE id=$1", [
            folderId,
          ])
        ).rows[0];
        if (!folder) throw new StoreError("not-found");
        if (folder.access_mode !== "restricted")
          return { restricted: false, people: [] };
        const people = (
          await tx.query(
            "SELECT s.id AS subject_id,s.object_id,s.display_name FROM folder_grants g JOIN subjects s ON s.tenant_id=g.tenant_id AND s.object_id=g.object_id WHERE g.folder_id=$1 AND g.principal_type='user' AND g.role='reader' ORDER BY s.display_name,s.id LIMIT 50",
            [folderId],
          )
        ).rows.map(row);
        return { restricted: true, people };
      },
      /**
       * The open publication of a source folder (submitted, or DG-341
       * publishing), or null.
       */
      async openFor(sourceFolderId) {
        requireUuid(sourceFolderId);
        return row(
          (
            await tx.query(
              "SELECT id,requester_id,status FROM folder_publications WHERE source_folder_id=$1 AND status IN ('submitted','publishing')",
              [sourceFolderId],
            )
          ).rows[0],
        );
      },
      /**
       * The newest approved publication of a source folder, or (DG-341) a
       * stopped one that published at least its first folder, or null.
       */
      async latestApproved(sourceFolderId) {
        requireUuid(sourceFolderId);
        return row(
          (
            await tx.query(
              "SELECT id,public_folder_id,destination_folder_id FROM folder_publications WHERE source_folder_id=$1 AND (status='approved' OR (status='stopped' AND folders_done>0)) ORDER BY decision_at DESC,id LIMIT 1",
              [sourceFolderId],
            )
          ).rows[0],
        );
      },
      /**
       * The Public copy of each source folder that the approved
       * publications of `sourceFolderId` mapped, newest mapping first.
       */
      async folderMap(sourceFolderId) {
        requireUuid(sourceFolderId);
        return (
          await tx.query(
            "SELECT DISTINCT ON (m.source_folder_id) m.source_folder_id,m.public_folder_id,m.public_parent_id FROM folder_publication_folders m JOIN folder_publications f ON f.id=m.folder_publication_id WHERE f.source_folder_id=$1 AND f.status IN ('approved','publishing','stopped') ORDER BY m.source_folder_id,f.decision_at DESC,f.id",
            [sourceFolderId],
          )
        ).rows.map(row);
      },
      /**
       * The live folders among `ids`, with their parent (no other field). A
       * folder in the Trash (GitHub #16) is not live.
       */
      async foldersPresent(ids) {
        uuids(ids, 2 * MAX_SNAPSHOT_FOLDERS);
        return (
          await tx.query(
            "SELECT id,parent_id FROM folders WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL",
            [ids],
          )
        ).rows.map(row);
      },
      /**
       * The folders below `folderId` (itself at depth 0), breadth first, at
       * most `maxFolders + 1` rows and `maxDepth` levels, and the live
       * documents in them, at most `maxDocuments + 1`; one more than a cap
       * tells the caller the cap is exceeded. A subfolder in the Trash
       * (GitHub #16), and everything below it, is not part of the tree. A
       * document's own charts (DG-574) come with it, from `ownedCharts`.
       */
      async subtree(folderId, { maxFolders, maxDocuments, maxDepth }) {
        requireUuid(folderId);
        for (const n of [maxFolders, maxDocuments, maxDepth])
          if (!Number.isInteger(n) || n < 1 || n > 1000)
            throw new StoreError("invalid-input");
        const folders = (
          await tx.query(
            "WITH RECURSIVE t AS (SELECT id,parent_id,name,slot,0 AS depth FROM folders WHERE id=$1 UNION ALL SELECT f.id,f.parent_id,f.name,f.slot,t.depth+1 FROM folders f JOIN t ON f.parent_id=t.id WHERE f.deleted_at IS NULL AND t.depth<$2) SELECT id,parent_id,name,slot,depth FROM t ORDER BY depth,name,id LIMIT $3",
            [folderId, maxDepth + 1, maxFolders + 1],
          )
        ).rows.map(row);
        if (!folders.length) throw new StoreError("not-found");
        const documents = (
          await tx.query(
            `SELECT d.id,d.folder_id,d.owner_id,d.title,d.kind,d.visibility,d.head_revision_id,d.published_as,d.version,(o.document_id IS NOT NULL) AS copied,r.valid AS head_valid,(SELECT count(*)::int FROM jsonb_array_elements(r.diagnostics) e WHERE e->>'severity'='error') AS head_errors FROM documents d JOIN revisions r ON r.id=d.head_revision_id LEFT JOIN copy_origins o ON o.document_id=d.id WHERE d.folder_id=ANY($1::uuid[]) AND d.deleted_at IS NULL AND ${inLibrarySql("d")} ORDER BY d.folder_id,d.title,d.id LIMIT $2`,
            [folders.map((f) => f.id), maxDocuments + 1],
          )
        ).rows.map(row);
        return { folders, documents };
      },
      /**
       * Where `folderId` lies: its own slot and parent, and the Personal
       * owner of its root (null outside a Personal area).
       */
      async area(folderId) {
        requireUuid(folderId);
        const rows = (
          await tx.query(
            "WITH RECURSIVE w AS (SELECT id,parent_id,slot,personal_owner_id,0 AS depth FROM folders WHERE id=$1 UNION ALL SELECT f.id,f.parent_id,f.slot,f.personal_owner_id,w.depth+1 FROM folders f JOIN w ON f.id=w.parent_id WHERE w.depth<256) SELECT id,parent_id,slot,personal_owner_id,depth FROM w ORDER BY depth",
            [folderId],
          )
        ).rows.map(row);
        if (!rows.length) throw new StoreError("not-found");
        const top = rows.at(-1);
        if (top.parentId !== null) throw new StoreError("read-budget-exceeded");
        return {
          parentId: rows[0].parentId,
          slot: rows[0].slot ?? null,
          personalOwnerId: top.personalOwnerId ?? null,
        };
      },
      /**
       * The Public copy a folder publication made of each source among
       * `sourceIds` (the one-time link names it), with the copy's live state
       * and current publication; sources without one are absent.
       */
      async copiesOf(sourceIds) {
        uuids(sourceIds, 2 * MAX_SNAPSHOT_ITEMS);
        if (!sourceIds.length || !(await present())) return [];
        return (
          await tx.query(
            `SELECT DISTINCT ON (i.source_document_id) i.source_document_id,i.public_document_id,${COPY_COLUMNS} FROM folder_publication_items i JOIN folder_publications f ON f.id=i.folder_publication_id JOIN documents s ON s.id=i.source_document_id AND s.published_as=i.public_document_id JOIN documents d ON d.id=i.public_document_id LEFT JOIN publications pub ON pub.id=d.publication_id LEFT JOIN revisions r ON r.id=pub.revision_id WHERE i.source_document_id=ANY($1::uuid[]) AND i.action='create' AND ${DONE_ITEM("f", "i")} ORDER BY i.source_document_id,f.decision_at DESC`,
            [sourceIds],
          )
        ).rows.map(row);
      },
      /**
       * DG-574: the live charts that belong to the documents `parentIds`,
       * by parent, in ID order. They are in their parents' folders.
       */
      async ownedCharts(parentIds) {
        uuids(parentIds, 2 * MAX_SNAPSHOT_ITEMS);
        const out = new Map();
        if (!parentIds.length) return out;
        for (const v of (
          await tx.query(
            `SELECT c.id,c.title,c.kind,c.head_revision_id,c.published_as,to_jsonb(c)->>'parent_document_id' AS parent_document_id,r.valid AS head_valid,(SELECT count(*)::int FROM jsonb_array_elements(r.diagnostics) e WHERE e->>'severity'='error') AS head_errors FROM documents c JOIN revisions r ON r.id=c.head_revision_id WHERE c.kind='${OWNED_KIND}' AND c.deleted_at IS NULL AND c.folder_id IN (SELECT p.folder_id FROM documents p WHERE p.id=ANY($1::uuid[])) AND to_jsonb(c)->>'parent_document_id'=ANY($1::uuid[]::text[]) ORDER BY c.id`,
            [parentIds],
          )
        ).rows.map(row))
          out.set(v.parentDocumentId, [
            ...(out.get(v.parentDocumentId) ?? []),
            v,
          ]);
        return out;
      },
      /** DG-588: which of `documentIds` hold live tables of their own (a Set of IDs). */
      async holdingTables(documentIds) {
        uuids(documentIds, 2 * MAX_SNAPSHOT_ITEMS);
        if (!documentIds.length) return new Set();
        const { rows } = await tx.query(
          `SELECT DISTINCT to_jsonb(c)->>'parent_document_id' AS id FROM documents c WHERE c.kind='table' AND c.deleted_at IS NULL AND c.folder_id IN (SELECT p.folder_id FROM documents p WHERE p.id=ANY($1::uuid[])) AND to_jsonb(c)->>'parent_document_id'=ANY($1::uuid[]::text[])`,
          [documentIds],
        );
        return new Set(rows.map(({ id }) => id));
      },
      /**
       * DG-574: `copiesOf` for owned charts: the chart each of `chartIds` was
       * published as, whether a folder publication or an approval of its
       * parent made it. An approval leaves `publishedSourceRevisionId` null.
       */
      async chartCopies(chartIds) {
        uuids(chartIds, 2 * MAX_SNAPSHOT_ITEMS);
        if (!chartIds.length) return [];
        return (
          await tx.query(
            `SELECT s.id AS source_document_id,d.id AS public_document_id,${COPY_COLUMNS} FROM documents s JOIN documents d ON d.id=s.published_as LEFT JOIN publications pub ON pub.id=d.publication_id LEFT JOIN revisions r ON r.id=pub.revision_id WHERE s.id=ANY($1::uuid[]) ORDER BY s.id`,
            [chartIds],
          )
        ).rows.map(row);
      },
      /**
       * The live Public copies earlier approved publications of
       * `sourceFolderId` made of documents no longer among `currentIds`
       * (moved out or deleted): they stay in Public.
       */
      async removedCopies(sourceFolderId, currentIds) {
        requireUuid(sourceFolderId);
        uuids(currentIds, 2 * MAX_SNAPSHOT_ITEMS);
        return (
          await tx.query(
            `SELECT DISTINCT d.id,d.title FROM folder_publication_items i JOIN folder_publications f ON f.id=i.folder_publication_id JOIN documents d ON d.id=i.public_document_id WHERE f.source_folder_id=$1 AND ${DONE_ITEM("f", "i")} AND d.deleted_at IS NULL AND ${inLibrarySql("d")} AND NOT (i.source_document_id=ANY($2::uuid[])) ORDER BY d.title,d.id LIMIT 100`,
            [sourceFolderId, currentIds],
          )
        ).rows.map(row);
      },
      /**
       * The state of the document each of `pins` names, in order: the
       * document is the pin's publication target when it has publication
       * authority, else its own document. `published` is whether the pinned
       * revision is published: through exactly the named publication of that
       * target, or (a direct pin) through any publication of the document
       * of its own revision. A missing document has `folderId` null.
       */
      async pinStatus(pins) {
        if (!Array.isArray(pins) || pins.length > 200)
          throw new StoreError("invalid-input");
        if (!pins.length) return [];
        const columns = [[], [], [], []];
        for (const pin of pins) {
          const direct = (pin?.authority?.type ?? "direct") === "direct";
          requireUuid(pin?.documentId);
          requireUuid(pin?.revisionId);
          if (!direct) {
            requireUuid(pin.authority.publicationId);
            requireUuid(pin.authority.targetDocumentId);
          }
          columns[0].push(pin.documentId);
          columns[1].push(pin.revisionId);
          columns[2].push(direct ? null : pin.authority.publicationId);
          columns[3].push(direct ? null : pin.authority.targetDocumentId);
        }
        const rows = (
          await tx.query(
            "SELECT p.ord,d.folder_id,(d.deleted_at IS NOT NULL) AS deleted,d.visibility,d.kind,CASE WHEN p.pub IS NULL THEN EXISTS(SELECT 1 FROM publications x WHERE x.document_id=p.doc AND x.revision_document_id=p.doc AND x.revision_id=p.rev) ELSE EXISTS(SELECT 1 FROM publications x WHERE x.id=p.pub AND x.document_id=p.target AND x.revision_document_id=p.doc AND x.revision_id=p.rev) END AS published FROM unnest($1::uuid[],$2::uuid[],$3::uuid[],$4::uuid[]) WITH ORDINALITY AS p(doc,rev,pub,target,ord) LEFT JOIN documents d ON d.id=COALESCE(p.target,p.doc) ORDER BY p.ord",
            columns,
          )
        ).rows.map(row);
        return rows.map((v) => ({
          folderId: v.folderId ?? null,
          deleted: (v.folderId ?? null) === null || v.deleted === true,
          visibility: v.visibility ?? null,
          kind: v.kind ?? null,
          published: v.published === true,
        }));
      },
      /** The documents among `ids` that are the submitted side of an open proposal. */
      async openProposals(ids) {
        uuids(ids, 2 * MAX_SNAPSHOT_ITEMS);
        if (!ids.length) return new Set();
        return new Set(
          (
            await tx.query(
              "SELECT DISTINCT submitted_document_id AS id FROM proposals WHERE submitted_document_id=ANY($1::uuid[]) AND status='submitted'",
              [ids],
            )
          ).rows.map((v) => v.id),
        );
      },
      /**
       * DG-343: whether revision `revisionId` of document `documentId` is the
       * submitted side of an open proposal (status `submitted`) that can
       * still be decided. A legacy open proposal whose display metadata is
       * not `recorded` (migration 004 stored them `unavailable`) is never
       * approved (review-preparation.mjs `assertRetainedCompatible` refuses
       * it `unavailable`), so it cannot race and stays neutral: it does not
       * block a fresh proposal of its revision (B4 "real003 legacy
       * unavailable open review/publication remain neutral and exact").
       */
      async revisionProposed(documentId, revisionId) {
        requireUuid(documentId);
        requireUuid(revisionId);
        return (
          (
            await tx.query(
              "SELECT 1 FROM proposals p JOIN proposal_display_metadata m ON m.proposal_id=p.id WHERE p.submitted_document_id=$1 AND p.submitted_revision_id=$2 AND p.status='submitted' AND m.status='recorded' LIMIT 1",
              [documentId, revisionId],
            )
          ).rows.length > 0
        );
      },
    },
  };
}
