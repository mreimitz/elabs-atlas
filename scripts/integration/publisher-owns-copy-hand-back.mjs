import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

/**
 * Owner report 2026-11-06 (production defect): before migration 074 an
 * approval gave the new Public copies, and the Public folders a folder
 * publication created, to the approver. These helpers put rows a current
 * approval wrote back into that old shape (as the runtime's own owner
 * change would: one audited version step) and run the migration's
 * hand-back block again, so a test can show that it returns them to the
 * person who published them.
 */
const MIGRATIONS = fileURLToPath(
  new URL("../../server/managed/migrations/", import.meta.url),
);

/** The migration's data block (`DO $$ … END $$;`), found by name. */
export async function handBackBlock() {
  const file = (await readdir(MIGRATIONS)).find((f) =>
    f.endsWith("-publisher-owns-copy.sql"),
  );
  if (!file) throw Error("the publisher-owns-copy migration exists");
  const text = await readFile(MIGRATIONS + file, "utf8");
  const start = text.indexOf("DO $$"),
    end = text.indexOf("END $$;", start);
  if (start < 0 || end < 0) throw Error("hand-back block not found");
  return text.slice(start, end + "END $$;".length);
}

/** Runs the hand-back block on `db` (a `pg.Client`). */
export async function runHandBack(db) {
  await db.query(await handBackBlock());
}

/**
 * Gives the shared documents `documentIds` and the folders `folderIds` to
 * `approver` (`{id, objectId}`), as approvals before migration 074 did.
 */
export async function approverShape(
  db,
  { approver, documentIds = [], folderIds = [] },
) {
  const request = `test-approver-shape-${randomUUID()}`;
  await db.query("BEGIN");
  try {
    for (const id of documentIds) {
      const { rows } = await db.query(
        "SELECT version FROM documents WHERE id=$1",
        [id],
      );
      const version = Number(rows[0].version) + 1;
      await db.query(
        "INSERT INTO audit(id,actor_id,action,resource_id,resource_version,request_id,details) VALUES($1,$2,'document.owner.manage',$3,$4,$5,'{}')",
        [randomUUID(), approver.id, id, version, request],
      );
      await db.query(
        "UPDATE documents SET owner_id=$2,version=$3 WHERE id=$1",
        [id, approver.id, version],
      );
    }
    for (const id of folderIds) {
      const { rows } = await db.query(
        "SELECT version,tenant_id FROM folders f JOIN folder_grants g ON g.folder_id=f.id WHERE f.id=$1 AND g.role='folder-owner' AND g.principal_type='user' LIMIT 1",
        [id],
      );
      const version = Number(rows[0].version) + 1;
      await db.query(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND principal_type='user' AND role='folder-owner'",
        [id],
      );
      await db.query(
        "INSERT INTO folder_grants(id,folder_id,tenant_id,principal_type,object_id,role) VALUES($1,$2,$3,'user',$4,'folder-owner')",
        [randomUUID(), id, rows[0].tenant_id, approver.objectId],
      );
      await db.query("DELETE FROM folder_owners WHERE folder_id=$1", [id]);
      await db.query(
        "INSERT INTO folder_owners(folder_id,subject_id) VALUES($1,$2)",
        [id, approver.id],
      );
      await db.query(
        "INSERT INTO audit(id,actor_id,action,resource_id,resource_version,request_id,details) VALUES($1,$2,'folder.manage',$3,$4,$5,'{}')",
        [randomUUID(), approver.id, id, version, request],
      );
      await db.query("UPDATE folders SET version=$2 WHERE id=$1", [
        id,
        version,
      ]);
    }
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}
