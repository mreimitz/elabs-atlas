import { StoreError } from "../store-errors.mjs";
import { historySchema } from "./common.mjs";

/** The most folders or documents one batched lookup takes. */
export const MAX_FOLDER_DESIGN_BATCH = 2000;
/** The deepest folder walk a nearest lookup takes (the folder tree's own bound is lower). */
export const MAX_FOLDER_DESIGN_DEPTH = 256;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const uuid = (value) => {
  if (typeof value !== "string" || !UUID.test(value))
    throw new StoreError("invalid-input");
  return value;
};
const ids = (values) => {
  if (!Array.isArray(values) || values.length > MAX_FOLDER_DESIGN_BATCH)
    throw new StoreError("invalid-input");
  return [...new Set(values.map(uuid))];
};
const setting = (row) =>
  row
    ? {
        folderId: row.folder_id,
        packageId: row.package_id,
        setBy: row.set_by,
        setAt: new Date(row.set_at).toISOString(),
        // DG-611-c (milestone 5): `get` also says whether the package is in the Trash.
        ...(row.package_trashed === undefined
          ? {}
          : { trashed: row.package_trashed === true }),
      }
    : null;
// The nearest live setting of each start folder: the walk goes up `parent_id` from every start
// (depth 0 is the start itself) and keeps, per start, the setting at the least depth whose
// package is a live design-package document with a current publication. A package in the
// Trash, or one not yet published (DG-611 review: it has nothing to resolve with), is passed
// over, so its folders follow the next folder up.
//
// DG-611-c: NEAREST_WALK (the recursive CTE `walk`, starts `$1`, depth bound `$2`) and
// NEAREST_ROWS (the select over it) are exported so another page read can carry the same
// lookup in its own statement (projects.mjs `profilesAndFolderTags`, then `primeNearest`).
export const NEAREST_WALK = `walk AS (
    SELECT f.id AS start_id, f.id AS folder_id, f.parent_id, 0 AS depth FROM folders f WHERE f.id = ANY($1::uuid[])
    UNION ALL
    SELECT walk.start_id, p.id, p.parent_id, walk.depth + 1 FROM walk JOIN folders p ON p.id = walk.parent_id WHERE walk.depth < $2
  )`;
export const NEAREST_ROWS = `SELECT DISTINCT ON (walk.start_id) walk.start_id, s.folder_id, s.package_id, s.set_by, s.set_at, walk.depth
    FROM walk JOIN folder_design_systems s ON s.folder_id = walk.folder_id
    JOIN documents d ON d.id = s.package_id AND d.kind = 'design-package' AND d.deleted_at IS NULL
      AND d.publication_id IS NOT NULL
   ORDER BY walk.start_id, walk.depth`;
const NEAREST = `WITH RECURSIVE ${NEAREST_WALK}
  ${NEAREST_ROWS}`;

/**
 * DG-611-c (RS-28 navigation budget): nearest settings a read transaction already loaded inside
 * another statement, by transaction: `{ starts: Set, rows: Map }`. `nearest` answers from them,
 * without a statement, when every start it is asked for was loaded. Only a read-only
 * transaction keeps them (nothing in it can change a setting, a folder or a package).
 */
const PRIMED = new WeakMap();

/**
 * Records, for read transaction `tx`, the nearest settings of `starts` as NEAREST_ROWS answered
 * them (`rows`: `{ start_id, folder_id, package_id, set_by, set_at, depth }`; a start with no
 * row has no setting). A transaction that may write records nothing.
 */
export function primeNearest(tx, starts, rows) {
  if (typeof tx?.canWrite !== "function" || tx.canWrite() !== false) return;
  const primed = PRIMED.get(tx) ?? { starts: new Set(), rows: new Map() };
  for (const start of starts) {
    primed.starts.add(start);
    primed.rows.delete(start);
  }
  for (const row of rows) primed.rows.set(row.start_id, row);
  PRIMED.set(tx, primed);
}

// DG-611-c: a live setting, as NEAREST takes one: its package is a live, published
// design-package document. `$s` stands for the folder_design_systems alias.
const LIVE_SETTING = (s) =>
  `SELECT 1 FROM folder_design_systems ${s} JOIN documents pd ON pd.id = ${s}.package_id AND pd.kind = 'design-package' AND pd.deleted_at IS NULL AND pd.publication_id IS NOT NULL`;

// DG-611-c: the live content documents of a folder and every live folder below it (the walk
// goes down `parent_id`; a folder in the Trash and what lies below it are left out). F-a1:
// with `bounded` the walk also stops at a folder below the start that holds its own live
// setting, leaving that folder and everything under it out: its content follows that setting,
// not the start folder's. A setting whose package is in the Trash or unpublished does not stop
// it, because resolution passes over such a setting (NEAREST), so the content below it is drawn
// by the start folder's choice. On a schema before migration 168 there is no setting to stop
// at (`bounded` false).
const subtreeContentSql = (bounded) => `WITH RECURSIVE tree AS (
    SELECT f.id, 0 AS depth FROM folders f WHERE f.id = $1 AND f.deleted_at IS NULL
    UNION ALL
    SELECT c.id, tree.depth + 1 FROM tree JOIN folders c ON c.parent_id = tree.id WHERE tree.depth < $2 AND c.deleted_at IS NULL${
      bounded
        ? ` AND NOT EXISTS (${LIVE_SETTING("s")} WHERE s.folder_id = c.id)`
        : ""
    }
  )
  SELECT d.id, d.kind, d.head_revision_id, d.publication_id, p.revision_id AS publication_revision_id
    FROM documents d JOIN tree ON d.folder_id = tree.id LEFT JOIN publications p ON p.id = d.publication_id
   WHERE d.kind = ANY($3::text[]) AND d.deleted_at IS NULL
   ORDER BY d.created_at DESC, d.id DESC LIMIT $4`;
/** DG-611-c: the subtree statement with the F-a1 bound, and without (an older schema). */
export const SUBTREE_CONTENT = Object.freeze({
  bounded: subtreeContentSql(true),
  unbounded: subtreeContentSql(false),
});

/**
 * DG-611 (RS-50 output 2026-12-19 §3; migration 168): a folder's design system, one row per
 * folder that names one. Nothing here decides who may read or set what
 * (folder-design-system-services.mjs does); every write takes the caller's audit row and
 * appends it in the same transaction. On an older schema (an upgrade suite's, before 167)
 * every read answers as if no folder named a design system, and every write is
 * `unavailable`.
 */
const bounded = (limit) => {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000)
    throw new StoreError("invalid-input");
};

export function folderDesignSystemRepositories(tx) {
  const present = async () => (await historySchema(tx)).folderDesignSystems;
  const requireAudit = (audit) => {
    if (!audit?.actorId || !audit?.action || !audit?.requestId)
      throw new StoreError("invalid-input");
  };
  const repository = {
    /**
     * Folder `folderId`'s own setting `{ folderId, packageId, setBy, setAt, trashed }`, or
     * null. DG-611-c (milestone 5): `trashed` is true when the package it names is in the Trash.
     */
    async get(folderId) {
      uuid(folderId);
      if (!(await present())) return null;
      return setting(
        (
          await tx.query(
            "SELECT s.folder_id,s.package_id,s.set_by,s.set_at,(d.deleted_at IS NOT NULL) AS package_trashed FROM folder_design_systems s LEFT JOIN documents d ON d.id=s.package_id WHERE s.folder_id=$1",
            [folderId],
          )
        ).rows[0],
      );
    },
    /**
     * Sets folder `folderId`'s design system to package document `packageId` (inserting or
     * rewriting its row) and appends `audit` (`{ actorId, action, requestId, details }`) for
     * the folder. Answers the setting and the one it replaced (`was`, or null).
     */
    async set({ folderId, packageId, audit }) {
      tx.write();
      uuid(folderId);
      uuid(packageId);
      requireAudit(audit);
      if (!(await present())) throw new StoreError("unavailable");
      const was = setting(
        (
          await tx.query(
            "SELECT folder_id,package_id,set_by,set_at FROM folder_design_systems WHERE folder_id=$1",
            [folderId],
          )
        ).rows[0],
      );
      // A row set or cleared between the read and this write answers conflict (the caller
      // retries with fresh state), never a silent overwrite.
      const value = setting(
        (
          await tx.query(
            was
              ? "UPDATE folder_design_systems SET package_id=$2,set_by=$3,set_at=clock_timestamp() WHERE folder_id=$1 AND package_id=$4 RETURNING folder_id,package_id,set_by,set_at"
              : "INSERT INTO folder_design_systems(folder_id,package_id,set_by,set_at) VALUES($1,$2,$3,clock_timestamp()) ON CONFLICT (folder_id) DO NOTHING RETURNING folder_id,package_id,set_by,set_at",
            was
              ? [folderId, packageId, uuid(audit.actorId), was.packageId]
              : [folderId, packageId, uuid(audit.actorId)],
          )
        ).rows[0],
      );
      if (!value) throw new StoreError("conflict");
      await tx.audit.append({ ...audit, resourceId: folderId });
      return { value, was };
    },
    /**
     * Clears folder `folderId`'s design system and appends `audit` for the folder. Answers the
     * setting it removed, or null when the folder named none (no audit row then).
     */
    async clear({ folderId, audit }) {
      tx.write();
      uuid(folderId);
      requireAudit(audit);
      if (!(await present())) throw new StoreError("unavailable");
      const was = setting(
        (
          await tx.query(
            "DELETE FROM folder_design_systems WHERE folder_id=$1 RETURNING folder_id,package_id,set_by,set_at",
            [folderId],
          )
        ).rows[0],
      );
      if (was) await tx.audit.append({ ...audit, resourceId: folderId });
      return was;
    },
    /**
     * The nearest live setting of each folder of `folderIds` (the folder itself first, then
     * each ancestor up; a setting whose package is trashed or unpublished is passed over): a
     * Map from start folder ID to `{ folderId, packageId, setBy, setAt, depth }`, `folderId`
     * the supplying folder and `depth` its distance (0: the start itself). A folder with no
     * such setting is absent. One statement, or none when this read transaction already
     * loaded every one of them (`primeNearest`).
     */
    async nearest(folderIds) {
      const starts = ids(folderIds);
      const out = new Map();
      if (!starts.length || !(await present())) return out;
      const primed = PRIMED.get(tx);
      const rows = starts.every((start) => primed?.starts.has(start))
        ? starts.flatMap((start) => primed.rows.get(start) ?? [])
        : (await tx.query(NEAREST, [starts, MAX_FOLDER_DESIGN_DEPTH])).rows;
      for (const row of rows)
        out.set(row.start_id, { ...setting(row), depth: Number(row.depth) });
      return out;
    },
    /**
     * `nearest` for the folders of documents `documentIds`: a Map from document ID to the
     * nearest live setting of its folder. Two statements at most.
     */
    async forDocuments(documentIds) {
      const docs = ids(documentIds);
      const out = new Map();
      if (!docs.length || !(await present())) return out;
      const rows = (
        await tx.query(
          "SELECT id,folder_id FROM documents WHERE id = ANY($1::uuid[])",
          [docs],
        )
      ).rows;
      const nearest = await repository.nearest([
        ...new Set(rows.map((r) => r.folder_id)),
      ]);
      for (const row of rows) {
        const found = nearest.get(row.folder_id);
        if (found) out.set(row.id, found);
      }
      return out;
    },
    /**
     * DG-611-c: the live documents of stored kinds `kinds` in folder `folderId` and every live
     * folder below it that does not hold its own live setting (F-a1: nor anything under such a
     * folder; SUBTREE_CONTENT), newest first, at most `limit` (+1, so the caller sees there were more):
     * `[{ documentId, kind, headRevisionId, publicationId, revisionId }]`, `revisionId` the
     * current publication's revision, else the head's (as `followerCandidates`). Nothing here
     * decides who may read them (folder-design-system-services.mjs `counts` does). One statement.
     */
    async subtreeContent(folderId, { kinds, limit }) {
      uuid(folderId);
      if (
        !Array.isArray(kinds) ||
        !kinds.length ||
        kinds.some((k) => typeof k !== "string") ||
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > MAX_FOLDER_DESIGN_BATCH
      )
        throw new StoreError("invalid-input");
      const sql = (await present())
        ? SUBTREE_CONTENT.bounded
        : SUBTREE_CONTENT.unbounded;
      return (
        await tx.query(sql, [
          folderId,
          MAX_FOLDER_DESIGN_DEPTH,
          kinds,
          limit + 1,
        ])
      ).rows.map((row) => ({
        documentId: row.id,
        kind: row.kind,
        headRevisionId: row.head_revision_id,
        publicationId: row.publication_id,
        revisionId: row.publication_revision_id ?? row.head_revision_id,
      }));
    },
    /**
     * DG-610: the package the own setting of each folder of `folderIds` names, live or not (a
     * package in the Trash or unpublished counts, and so does a folder in the Trash): a Map
     * from folder ID to package ID. One statement per MAX_FOLDER_DESIGN_BATCH.
     */
    async ownPackages(folderIds) {
      if (!Array.isArray(folderIds)) throw new StoreError("invalid-input");
      const out = new Map();
      if (!folderIds.length || !(await present())) return out;
      for (let n = 0; n < folderIds.length; n += MAX_FOLDER_DESIGN_BATCH)
        for (const row of (
          await tx.query(
            "SELECT folder_id,package_id FROM folder_design_systems WHERE folder_id=ANY($1::uuid[]) ORDER BY folder_id",
            [ids(folderIds.slice(n, n + MAX_FOLDER_DESIGN_BATCH))],
          )
        ).rows)
          out.set(row.folder_id, row.package_id);
      return out;
    },
    /** The folders whose own setting names package `packageId`, at most `limit` (+1). */
    async foldersOf(packageId, { limit = 500 } = {}) {
      uuid(packageId);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000)
        throw new StoreError("invalid-input");
      if (!(await present())) return [];
      return (
        await tx.query(
          "SELECT folder_id FROM folder_design_systems WHERE package_id=$1 ORDER BY folder_id LIMIT $2",
          [packageId, limit + 1],
        )
      ).rows.map((row) => row.folder_id);
    },
    /**
     * DG-611-c (milestone 5): the live folders whose own setting names a design system in the
     * Trash, `[{ folderId, packageId }]` in folder order, at most `limit` (+1). One statement.
     */
    async trashedSettings({ limit = 500 } = {}) {
      bounded(limit);
      if (!(await present())) return [];
      return (
        await tx.query(
          "SELECT s.folder_id,s.package_id FROM folder_design_systems s JOIN folders f ON f.id=s.folder_id AND f.deleted_at IS NULL JOIN documents d ON d.id=s.package_id AND d.deleted_at IS NOT NULL ORDER BY s.folder_id LIMIT $1",
          [limit + 1],
        )
      ).rows.map((row) => ({
        folderId: row.folder_id,
        packageId: row.package_id,
      }));
    },
    /**
     * DG-611-c (milestone 5): the designs the current publication of each design system in the
     * Trash holds, `[{ packageId, kind, name }]`, at most `limit` (+1). Empty before migration
     * 167 (no folder can choose a system there, and the Design home asks for both together).
     * One statement.
     */
    async trashedPackageMembers({ limit = 2000 } = {}) {
      bounded(limit);
      if (!(await present())) return [];
      return (
        await tx.query(
          "SELECT d.id AS package_id,m.kind,m.name FROM documents d JOIN design_package_members m ON m.publication_id=d.publication_id WHERE d.kind='design-package' AND d.deleted_at IS NOT NULL ORDER BY d.id,m.kind,m.name LIMIT $1",
          [limit + 1],
        )
      ).rows.map((row) => ({
        packageId: row.package_id,
        kind: row.kind,
        name: row.name,
      }));
    },
  };
  return { folderDesignSystems: repository };
}
