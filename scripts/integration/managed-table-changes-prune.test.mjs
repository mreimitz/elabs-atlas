// DG-594: the daily prune of a table's changes against a real PostgreSQL. The job runs through
// the managed store as a runtime role holding exactly the production grants (infra/azure/sql/
// 20-runtime-grants.sql). Changes older than the kept days go, the oldest first and at most one
// batch a transaction; newer ones stay, and so does every other row of the row store. The runtime
// cannot delete a change itself, and the database refuses a kept period below 90 days whoever
// calls it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { createLoadDatabase, openLoadNode } from "./helpers/sharing-load.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { pruneTableChanges } from "../../server/managed/table-changes-prune.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

const adminUrl = process.env.ATLAS_DB_TEST_URL,
  container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !adminUrl?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const as = (url, user, password) => {
  const u = new URL(url);
  u.username = user;
  u.password = password;
  return u.href;
};

// Every row of the row store, as text, so any change to one shows.
const ROW_STORE = {
  table_stores:
    "SELECT id, tenant_id, document_id, change_seq::text, row_count::text, bytes::text, tail::text FROM table_stores ORDER BY id",
  table_rows:
    "SELECT store_id, id, position::text, cells::text, version FROM table_rows ORDER BY store_id, id",
  table_links:
    "SELECT store_id, row_id, column_key, target_store_id, target_row_id FROM table_links ORDER BY store_id, row_id, column_key, target_row_id",
};
const others = async (client) =>
  Object.fromEntries(
    await Promise.all(
      Object.entries(ROW_STORE).map(async ([t, sql]) => [
        t,
        (await client.query(sql)).rows,
      ]),
    ),
  );
const changes = async (client) =>
  (
    await client.query(
      "SELECT store_id, seq::int AS seq FROM table_row_changes ORDER BY store_id, seq",
    )
  ).rows.map((r) => `${r.store_id}:${r.seq}`);

test("changes older than the kept days are pruned in batches; newer ones and the rest of the row store stay", async () => {
  const db = await createLoadDatabase(adminUrl);
  const node = await openLoadNode({ url: db.url });
  const owner = new pg.Client({ connectionString: db.url });
  owner.on("error", () => {});
  const admin = new pg.Client({ connectionString: adminUrl });
  admin.on("error", () => {});
  const runtimeRole = `atlas_rt_${randomBytes(8).toString("hex")}`,
    runtimePassword = randomBytes(24).toString("hex");
  // A role that is not the runtime: it may reach the schema, and nothing else.
  const otherRole = `atlas_other_${randomBytes(8).toString("hex")}`,
    otherPassword = randomBytes(24).toString("hex");
  let otherMade = false;
  let runtimeMade = false,
    store = null;
  try {
    await owner.connect();
    await admin.connect();
    const fixture = await node.seed({ people: 1, documents: 2 });
    const [alice] = fixture.typists;
    await node.close();
    const [docA, docB] = fixture.documents;
    // Two tables (a fixture write with triggers off), then the runtime role with the production
    // grants.
    await owner.query("BEGIN");
    await owner.query("SET LOCAL session_replication_role = replica");
    await owner.query("UPDATE documents SET kind='table' WHERE id = ANY($1)", [
      [docA, docB],
    ]);
    await owner.query("COMMIT");
    const grants = (
      await readFile(
        new URL("../../infra/azure/sql/20-runtime-grants.sql", import.meta.url),
        "utf8",
      )
    ).replaceAll("atlas_runtime", runtimeRole);
    await owner.query(
      `CREATE ROLE ${runtimeRole} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${runtimePassword}'`,
    );
    runtimeMade = true;
    await owner.query(`BEGIN; ${grants}; COMMIT;`);

    // Two stores, a row and a link each, and changes of known ages (days before now; written
    // by the owner, as an older release's changes would be). The two store IDs are sorted, so
    // a's changes list before b's (the change list is read ordered by store ID).
    const [a, b] = [randomUUID(), randomUUID()].sort(),
      rowA = randomUUID(),
      rowB = randomUUID();
    await owner.query(
      "INSERT INTO table_stores(id, tenant_id, document_id, change_seq, row_count, bytes, tail) VALUES ($1,$3,$4,6,1,20,1), ($2,$3,$5,4,1,20,1)",
      [a, b, tenantId, docA, docB],
    );
    await owner.query(
      `INSERT INTO table_rows(store_id, id, position, cells, created_by, updated_by) VALUES ($1,$3,1,'{"Name":"kept"}',$5,$5), ($2,$4,1,'{"Name":"kept"}',$5,$5)`,
      [a, b, rowA, rowB, alice.id],
    );
    await owner.query(
      "INSERT INTO table_links(store_id, row_id, column_key, target_store_id, target_row_id) VALUES ($1,$3,'Next',$2,$4)",
      [a, b, rowA, rowB],
    );
    const ages = {
      [a]: [400, 200, 121, 91, 89, 0],
      [b]: [150, 95, 30, 1],
    };
    for (const [storeId, days] of Object.entries(ages))
      for (const [i, age] of days.entries())
        await owner.query(
          `INSERT INTO table_row_changes(store_id, seq, row_id, actor, via, before, after, at) VALUES ($1,$2,$3,$4,'browser',NULL,'{"Name":"x"}', clock_timestamp() - make_interval(days => $5))`,
          [storeId, i + 1, storeId === a ? rowA : rowB, alice.id, age],
        );
    const rest = await others(owner);
    assert.equal(rest.table_stores.length, 2);
    assert.equal(rest.table_rows.length, 2);
    assert.equal(rest.table_links.length, 1);

    store = createPostgresStore({
      connectionString: as(db.url, runtimeRole, runtimePassword),
      ssl: false,
    });
    const runtime = new pg.Client({
      connectionString: as(db.url, runtimeRole, runtimePassword),
    });
    runtime.on("error", () => {});
    await runtime.connect();
    try {
      // The runtime holds no DELETE or TRUNCATE of its own on the change log.
      await assert.rejects(
        runtime.query("DELETE FROM table_row_changes WHERE store_id = $1", [a]),
        (error) => error.code === "42501",
      );
      await assert.rejects(
        runtime.query("TRUNCATE table_row_changes"),
        (error) => error.code === "42501",
      );
      // The database refuses fewer than 90 days, whoever asks: the runtime and the owner.
      for (const client of [runtime, owner])
        for (const days of [89, 0, -1, null])
          await assert.rejects(
            client.query("SELECT public.prune_table_row_changes($1, 1000)", [
              days,
            ]),
            (error) => error.code === "22023",
            String(days),
          );
      // The runtime asking for 89 days in a small batch gets the function's own refusal, and
      // no change goes: the floor is enforced in the database, not only by the job.
      await assert.rejects(
        runtime.query("SELECT public.prune_table_row_changes(89, 10)"),
        (error) =>
          error.code === "22023" &&
          /table changes are kept 90 to 3650 days/.test(error.message),
      );
      await assert.rejects(
        runtime.query("SELECT public.prune_table_row_changes(3651, 10)"),
        (error) => error.code === "22023",
      );
      assert.equal((await changes(owner)).length, 10);

      // Only the runtime may call it: no PUBLIC entry in its ACL (a NULL ACL would mean
      // PUBLIC's default EXECUTE), and another role is refused at the function.
      const fn = (
        await owner.query(
          `SELECT p.proacl::text[] AS acl, p.proconfig AS config, p.prosecdef AS definer,
                  has_function_privilege('public', p.oid, 'EXECUTE') AS public_execute,
                  has_function_privilege($1, p.oid, 'EXECUTE') AS runtime_execute
             FROM pg_proc p
            WHERE p.oid = 'public.prune_table_row_changes(integer, integer)'::regprocedure`,
          [runtimeRole],
        )
      ).rows[0];
      assert.ok(Array.isArray(fn.acl) && fn.acl.length > 0, String(fn.acl));
      assert.ok(
        fn.acl.every((entry) => !entry.startsWith("=")),
        fn.acl.join(" "),
      );
      assert.equal(fn.public_execute, false);
      assert.equal(fn.runtime_execute, true);
      // SECURITY DEFINER with a pinned search path, read from the catalog.
      assert.equal(fn.definer, true);
      assert.deepEqual(
        (fn.config ?? []).map((entry) => entry.replaceAll(" ", "")),
        ["search_path=pg_catalog,public"],
      );
      await owner.query(
        `CREATE ROLE ${otherRole} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${otherPassword}'`,
      );
      otherMade = true;
      await owner.query(`GRANT USAGE ON SCHEMA public TO ${otherRole}`);
      const other = new pg.Client({
        connectionString: as(db.url, otherRole, otherPassword),
      });
      other.on("error", () => {});
      await other.connect();
      try {
        await assert.rejects(
          other.query("SELECT public.prune_table_row_changes(90, 10)"),
          (error) =>
            error.code === "42501" &&
            /function prune_table_row_changes/.test(error.message),
        );
      } finally {
        await other.end().catch(() => {});
      }
      assert.equal((await changes(owner)).length, 10);

      // Kept 120 days: one batch of 2 in one run takes the two oldest (400 and 200 days).
      assert.deepEqual(
        await pruneTableChanges({ store, keepDays: 120, batch: 2, batches: 1 }),
        { pruned: 2 },
      );
      assert.deepEqual(await changes(owner), [
        ...[3, 4, 5, 6].map((s) => `${a}:${s}`),
        ...[1, 2, 3, 4].map((s) => `${b}:${s}`),
      ]);
      // The rest older than 120 days (121 and 150) in batches of 1.
      assert.deepEqual(
        await pruneTableChanges({ store, keepDays: 120, batch: 1 }),
        { pruned: 2 },
      );
      assert.deepEqual(await changes(owner), [
        ...[4, 5, 6].map((s) => `${a}:${s}`),
        ...[2, 3, 4].map((s) => `${b}:${s}`),
      ]);
      // The default, 90 days: 91 and 95 go; 89, 30, 1 and 0 stay.
      assert.deepEqual(await pruneTableChanges({ store }), { pruned: 2 });
      assert.deepEqual(await changes(owner), [
        ...[5, 6].map((s) => `${a}:${s}`),
        ...[3, 4].map((s) => `${b}:${s}`),
      ]);
      // A repeat the same day finds nothing.
      assert.deepEqual(await pruneTableChanges({ store }), { pruned: 0 });
      // A batch out of range is clamped to 1..1000 by the database.
      assert.equal(
        (
          await owner.query(
            "SELECT public.prune_table_row_changes(90, -5)::int AS n",
          )
        ).rows[0].n,
        0,
      );
      // A table another transaction holds is passed over and does not use up
      // a batch: its five changes are the oldest and more than two batches,
      // yet the same run takes all three of the other table's.
      const older = async (storeId, rowId, first, days) => {
        for (const [i, age] of days.entries())
          await owner.query(
            `INSERT INTO table_row_changes(store_id, seq, row_id, actor, via, before, after, at) VALUES ($1,$2,$3,$4,'browser',NULL,'{"Name":"x"}', clock_timestamp() - make_interval(days => $5))`,
            [storeId, first + i, rowId, alice.id, age],
          );
      };
      await older(a, rowA, 101, [500, 499, 498, 497, 496]);
      await older(b, rowB, 101, [200, 199, 198]);
      await owner.query("BEGIN");
      await owner.query(
        "SELECT 1 FROM table_stores WHERE id=$1 FOR NO KEY UPDATE",
        [a],
      );
      assert.deepEqual(await pruneTableChanges({ store, batch: 2 }), {
        pruned: 3,
      });
      await owner.query("COMMIT");
      assert.deepEqual(await changes(owner), [
        ...[5, 6, 101, 102, 103, 104, 105].map((s) => `${a}:${s}`),
        ...[3, 4].map((s) => `${b}:${s}`),
      ]);
      // Free again: the next run takes them.
      assert.deepEqual(await pruneTableChanges({ store, batch: 2 }), {
        pruned: 5,
      });
      // Stores, rows and links are untouched.
      assert.deepEqual(await others(owner), rest);
    } finally {
      await runtime.end().catch(() => {});
    }
  } finally {
    await store?.close().catch(() => {});
    await node.close().catch(() => {});
    await owner.end().catch(() => {});
    await db.drop().catch(() => {});
    if (runtimeMade)
      await admin.query(`DROP ROLE IF EXISTS ${runtimeRole}`).catch(() => {});
    if (otherMade)
      await admin.query(`DROP ROLE IF EXISTS ${otherRole}`).catch(() => {});
    await admin.end().catch(() => {});
  }
});
