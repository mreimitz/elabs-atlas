import { StoreError } from "../store-errors.mjs";
import { requireUuid } from "../facts.mjs";
import { STORE_SCHEMA } from "./common.mjs";
import { canWrite } from "./read-models.mjs";
import { inLibrarySql } from "../owned-charts.mjs";
import { TAG_MAX_COUNT, TAG_SUGGESTION_LIMIT } from "../tag-text.mjs";
import { prepared } from "../statement-names.mjs";

/**
 * DG-319: the rows of `document_tags` and `folder_tags` (migration 077). This
 * module only stores and reads them; tag-services.mjs decides who may see or
 * change which item's tags, and tag-text.mjs normalises every label before it
 * gets here.
 */
const bad = () => {
  throw new StoreError("invalid-input");
};
const TABLES = {
  document: { table: "document_tags", column: "document_id" },
  folder: { table: "folder_tags", column: "folder_id" },
};
function ids(list, max = 1000) {
  if (!Array.isArray(list) || list.length > max) bad();
  list.forEach(requireUuid);
  return [...new Set(list)];
}
function labels(list) {
  if (
    !Array.isArray(list) ||
    list.length > TAG_MAX_COUNT ||
    list.some((l) => typeof l !== "string" || !l)
  )
    bad();
  return list;
}
/**
 * DG-337: the stores (one per pool, `tx[STORE_SCHEMA]`, never a global)
 * whose project tag adoption a read transaction has seen finished. The end
 * is permanent: `markAdopted` only sets `adopted_at` where it is null and
 * no runtime code clears it; a test that resets it must use a fresh store.
 * So later transactions of the store send no statement. As with the schema
 * probe (`historySchema`), this assumes a rollback never restores an older
 * database under a running store: after such a restore, restart the app.
 * Only a read transaction remembers it (it cannot hold its own uncommitted
 * `markAdopted`); an unfinished adoption is never remembered.
 */
const adoptedStores = new WeakSet();
const storeOf = (tx) => {
  const store = tx[STORE_SCHEMA];
  return store && typeof store === "object" ? store : null;
};
function readOnly(tx) {
  if (typeof tx.write !== "function") return false;
  return !canWrite(tx);
}
// A `LIKE` pattern matching `text` anywhere.
const contains = (text) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

export function tagRepositories(tx) {
  /** `{ [id]: [label, ...] }` of `kind` for `list`, in their order. */
  async function tagsOf(kind, list) {
    const { table, column } = TABLES[kind];
    const unique = ids(list);
    const out = Object.fromEntries(unique.map((id) => [id, []]));
    if (!unique.length) return out;
    // DG-601: the page's tags reuse their plan (`prepared`).
    const { rows } = await tx.query(
      prepared(
        `SELECT ${column} AS id,label FROM ${table} WHERE ${column}=ANY($1::uuid[]) ORDER BY ${column},position,tag_key`,
      ),
      [unique],
    );
    for (const r of rows) out[r.id].push(r.label);
    return out;
  }
  /**
   * Replaces one item's tags with `next` (normalised, distinct by key, in
   * order): the rows of removed keys are deleted, the rest inserted at their
   * new positions. Returns the stored labels.
   */
  async function replace(kind, id, next) {
    tx.write();
    requireUuid(id);
    labels(next);
    const { table, column } = TABLES[kind];
    await tx.query(`DELETE FROM ${table} WHERE ${column}=$1`, [id]);
    if (next.length)
      await tx.query(
        `INSERT INTO ${table}(${column},label,position) SELECT $1,l,(o-1)::smallint FROM unnest($2::text[]) WITH ORDINALITY AS u(l,o) ON CONFLICT DO NOTHING`,
        [id, next],
      );
    return (await tagsOf(kind, [id]))[id];
  }
  return {
    tags: {
      /**
       * Serialises the tag changes of one item for the rest of the
       * transaction (a read-modify-write: the new list is computed from the
       * stored one). An advisory lock, not a row lock: an item without tags
       * has no row to lock.
       */
      async lock(kind, id) {
        tx.write();
        if (!TABLES[kind]) bad();
        requireUuid(id);
        await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
          `tags:${kind}:${id}`,
        ]);
      },
      documentTags: (documentIds) => tagsOf("document", documentIds),
      folderTags: (folderIds) => tagsOf("folder", folderIds),
      replaceDocument: (documentId, next) =>
        replace("document", documentId, next),
      replaceFolder: (folderId, next) => replace("folder", folderId, next),
      /**
       * A Public copy's tags become its source's (a publication carries the
       * tags its author gave the source): `fromId`'s rows replace `toId`'s.
       */
      async copyDocumentTags(fromId, toId) {
        tx.write();
        requireUuid(fromId);
        requireUuid(toId);
        if (fromId === toId) return;
        await tx.query("DELETE FROM document_tags WHERE document_id=$1", [
          toId,
        ]);
        await tx.query(
          "INSERT INTO document_tags(document_id,label,position) SELECT $2,label,position FROM document_tags WHERE document_id=$1 ON CONFLICT DO NOTHING",
          [fromId, toId],
        );
      },
      /** A new Public folder's tags become its source folder's. */
      async copyFolderTags(fromId, toId) {
        tx.write();
        requireUuid(fromId);
        requireUuid(toId);
        if (fromId === toId) return;
        await tx.query("DELETE FROM folder_tags WHERE folder_id=$1", [toId]);
        await tx.query(
          "INSERT INTO folder_tags(folder_id,label,position) SELECT $2,label,position FROM folder_tags WHERE folder_id=$1 ON CONFLICT DO NOTHING",
          [fromId, toId],
        );
      },
      /**
       * Tags in use on items the caller may read, most used first, whose key
       * contains `query` (already lower-cased; empty: any). The caller passes
       * its read scope as folder sets (read-services `folderRoles`):
       * `drafts` (shared documents whose drafts it may read), `readable`
       * (folders it may read; their published shared documents and the
       * folders themselves), and `authorId` (the private documents it created
       * in a readable folder, as search's draft scope). Each label is the most common spelling of its key.
       */
      async suggest({ query, drafts, readable, authorId, limit }) {
        if (typeof query !== "string" || query.length > 200) bad();
        const draftIds = ids(drafts, 100000),
          readableIds = ids(readable, 100000);
        requireUuid(authorId);
        const n = limit ?? TAG_SUGGESTION_LIMIT;
        if (!Number.isSafeInteger(n) || n < 1 || n > 100) bad();
        const { rows } = await tx.query(
          `WITH used AS (
             SELECT t.tag_key,t.label FROM document_tags t JOIN documents d ON d.id=t.document_id
              WHERE d.deleted_at IS NULL AND ${inLibrarySql("d")} AND t.tag_key LIKE $1
                AND ((d.visibility='shared' AND d.folder_id=ANY($2::uuid[]))
                  OR (d.visibility='shared' AND d.publication_id IS NOT NULL AND d.folder_id=ANY($3::uuid[]))
                  OR (d.visibility='private' AND d.folder_id=ANY($3::uuid[])
                    AND EXISTS(SELECT 1 FROM revisions r WHERE r.document_id=d.id AND r.parent_revision_id IS NULL AND r.actor_id=$4)))
             UNION ALL
             SELECT f.tag_key,f.label FROM folder_tags f WHERE f.tag_key LIKE $1 AND f.folder_id=ANY($3::uuid[])
           ), spelled AS (
             SELECT tag_key,label,count(*) AS n FROM used GROUP BY tag_key,label
           )
           SELECT tag_key,(array_agg(label ORDER BY n DESC,label))[1] AS label,sum(n)::int AS uses
             FROM spelled GROUP BY tag_key ORDER BY uses DESC,tag_key LIMIT $5`,
          [contains(query), draftIds, readableIds, authorId, n],
        );
        return rows.map((r) => ({ label: r.label, uses: r.uses }));
      },
      /**
       * The project files whose folder has not adopted their YAML tags yet
       * (tag-adoption.mjs): `[{ folderId, documentId, text }]`, the head's
       * source, at most `limit`, after `after` (a folder id) in id order.
       */
      async adoptionCandidates({ after, limit }) {
        if (after !== null) requireUuid(after);
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) bad();
        const { rows } = await tx.query(
          `SELECT d.folder_id,d.id,r.source_bytes FROM documents d
             JOIN revisions r ON r.document_id=d.id AND r.id=d.head_revision_id
            WHERE d.kind='project' AND d.deleted_at IS NULL AND ($1::uuid IS NULL OR d.folder_id>$1)
            ORDER BY d.folder_id,d.id LIMIT $2`,
          [after, limit],
        );
        return rows.map((r) => ({
          folderId: r.folder_id,
          documentId: r.id,
          text: Buffer.from(r.source_bytes).toString("utf8"),
        }));
      },
      /** Adds `next` to a folder's tags where its key is new (adoption). */
      async addFolderTags(folderId, next) {
        tx.write();
        requireUuid(folderId);
        labels(next);
        if (!next.length) return 0;
        return (
          await tx.query(
            `INSERT INTO folder_tags(folder_id,label,position)
             SELECT $1,l,(COALESCE((SELECT max(position)+1 FROM folder_tags WHERE folder_id=$1),0)+o-1)::smallint
               FROM unnest($2::text[]) WITH ORDINALITY AS u(l,o)
              WHERE (SELECT count(*) FROM folder_tags WHERE folder_id=$1)+o<=${TAG_MAX_COUNT}
             ON CONFLICT DO NOTHING`,
            [folderId, next],
          )
        ).rowCount;
      },
      async adoptionDone() {
        const store = storeOf(tx);
        if (store && adoptedStores.has(store)) return true;
        const done =
          (
            await tx.query(
              "SELECT adopted_at IS NOT NULL AS done FROM tag_adoption_state WHERE singleton",
            )
          ).rows[0]?.done === true;
        if (done && store && readOnly(tx)) adoptedStores.add(store);
        return done;
      },
      async markAdopted() {
        tx.write();
        await tx.query(
          "UPDATE tag_adoption_state SET adopted_at=clock_timestamp() WHERE singleton AND adopted_at IS NULL",
        );
      },
    },
  };
}
