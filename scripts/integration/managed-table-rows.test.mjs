// DG-584: the row store of user tables (migration 149, server/managed/table-rows.mjs) against a
// real PostgreSQL, in a scratch database of its own. Every check reads the raw tables after the
// call: what a refused write left behind, the change log's numbers, the stored cells.
//
// The guards each have a test that fails when its check is removed from the guarded statement:
// a stale row version, a revoked session, and a policy epoch that changes while the write waits
// for the policy queue lock (the sharing change commits between the write's snapshot and its
// lock). The fixture (people with stored sessions, a folder, documents) comes from the DG-582
// load harness, through the real hosted store and services.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { createLoadDatabase, openLoadNode } from "./helpers/sharing-load.mjs";
import {
  TABLE_LIMIT_DEFAULTS,
  TableRowsError,
  addRows,
  copyRows,
  createStore,
  deleteRows,
  readPage,
  removeColumnCells,
  setRows,
  sumColumn,
} from "../../server/managed/table-rows.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { answersIn } from "../tests/helpers/answers-scope.mjs";

const adminUrl = process.env.ATLAS_DB_TEST_URL,
  container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !adminUrl?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const COLUMNS = [
  { key: "Name", type: "text" },
  { key: "Amount", type: "number" },
  { key: "Due", type: "date" },
  { key: "Done", type: "check" },
  { key: "Stage", type: "choice", options: ["Open", "Won"] },
  { key: "Owner", type: "person" },
];
const NAMES = [{ key: "Title", type: "text" }];
const nap = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const code = (expected, check) => (error) => {
  assert.ok(error instanceof TableRowsError, String(error?.stack ?? error));
  assert.equal(error.code, expected);
  check?.(error);
  return true;
};

test("the row store of tables", async (t) => {
  const scratch = await createLoadDatabase(adminUrl);
  const node = await openLoadNode({ url: scratch.url });
  const pool = new pg.Pool({ connectionString: scratch.url, max: 8 });
  try {
    const fixture = await node.seed({ people: 2, documents: 24 });
    const [alice, bob] = fixture.typists;
    const epoch = async () =>
      Number(
        (await pool.query("SELECT epoch FROM policy_state WHERE singleton"))
          .rows[0].epoch,
      );
    const guard = async (person) => ({
      actorId: person.id,
      epoch: await epoch(),
      credential: {
        kind: "session",
        id: person.sessionId,
        version: person.sessionVersion,
      },
    });
    /** A fixture write with triggers off (no audit row), committed. */
    const asReplica = async (sql, values) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL session_replication_role = replica");
        const result = await client.query(sql, values);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    };
    // The fixture's documents become tables; the last two stay diagrams.
    const docs = fixture.documents.slice(0, -2);
    const diagrams = fixture.documents.slice(-2);
    await asReplica("UPDATE documents SET kind='table' WHERE id = ANY($1)", [
      docs,
    ]);
    const newStore = async () =>
      (await createStore(pool, { tenantId, documentId: docs.shift() })).storeId;
    const raw = async (storeId) =>
      (
        await pool.query(
          "SELECT id, position::text, cells, version FROM table_rows WHERE store_id=$1 ORDER BY position, id",
          [storeId],
        )
      ).rows;
    const changes = async (storeId) =>
      (
        await pool.query(
          "SELECT seq::int, row_id, actor, via, before, after FROM table_row_changes WHERE store_id=$1 ORDER BY seq",
          [storeId],
        )
      ).rows;
    const counters = async (storeId) =>
      (
        await pool.query(
          "SELECT change_seq::int, row_count::int, bytes::int, (SELECT COALESCE(sum(octet_length(cells::text)),0)::int FROM table_rows WHERE store_id=$1) AS measured, (SELECT count(*)::int FROM table_rows WHERE store_id=$1) AS counted FROM table_stores WHERE id=$1",
          [storeId],
        )
      ).rows[0];

    const main = await newStore();

    await t.test(
      "rows are added in one statement and read by keyset pages, never by offset",
      async () => {
        const added = await addRows(pool, {
          storeId: main,
          guard: await guard(alice),
          columns: COLUMNS,
          via: "browser",
          rows: Array.from({ length: 7 }, (_, i) => ({
            cells: { Name: `Row ${i + 1}`, Amount: i + 1 },
          })),
        });
        assert.equal(added.seq, 7);
        assert.equal(added.rows.length, 7);
        const stored = await raw(main);
        assert.deepEqual(
          stored.map((r) => [r.cells.Name, r.position, r.version]),
          Array.from({ length: 7 }, (_, i) => [`Row ${i + 1}`, `${i + 1}`, 1]),
        );
        const log = await changes(main);
        assert.deepEqual(
          log.map((c) => c.seq),
          [1, 2, 3, 4, 5, 6, 7],
        );
        assert.deepEqual(log[0].after, {
          Name: "Row 1",
          Amount: 1,
          "@position": "1",
          "@person": {},
        });
        assert.equal(log[0].before, null);
        assert.equal(log[0].actor, alice.id);
        const c = await counters(main);
        assert.equal(c.change_seq, 7);
        assert.equal(c.row_count, c.counted);
        assert.equal(c.bytes, c.measured);
        // Pages of three, each after the last row read.
        const statements = [];
        const spy = {
          query: (text, values) => {
            statements.push(text);
            return pool.query(text, values);
          },
        };
        const seen = [];
        let after = null;
        for (let i = 0; i < 5; i++) {
          const page = await readPage(spy, {
            storeId: main,
            columns: COLUMNS,
            limit: 3,
            after,
          });
          assert.equal(page.changeSeq, 7);
          seen.push(...page.rows.map((r) => r.cells.Name));
          after = page.next;
          if (!after) break;
        }
        assert.deepEqual(
          seen,
          stored.map((r) => r.cells.Name),
        );
        assert.ok(statements.length >= 3);
        for (const text of statements) assert.doesNotMatch(text, /\bOFFSET\b/i);
        // A hidden column is left out of the page.
        const hidden = await readPage(pool, {
          storeId: main,
          columns: COLUMNS,
          limit: 1,
          omitKeys: ["Amount"],
        });
        assert.deepEqual(hidden.rows[0].cells, { Name: "Row 1" });
      },
    );

    await t.test(
      "a value that does not fit is kept and marked; sums and filters skip and count it",
      async () => {
        const store = await newStore();
        const added = await addRows(pool, {
          storeId: store,
          guard: await guard(alice),
          columns: COLUMNS,
          via: "mcp",
          rows: [
            { cells: { Name: "a", Amount: 10, Stage: "Open" } },
            { cells: { Name: "b", Amount: "about 12", Stage: "Open" } },
            { cells: { Name: "c", Amount: "5", Stage: "Won" } },
            { cells: { Name: "d", Due: "2026-02-30", Done: "yes" } },
          ],
        });
        assert.equal(added.marked, 3);
        const stored = await raw(store);
        assert.deepEqual(stored[1].cells.Amount, { v: "about 12", bad: true });
        assert.equal(stored[2].cells.Amount, 5);
        assert.deepEqual(stored[3].cells.Due, { v: "2026-02-30", bad: true });
        assert.deepEqual(stored[3].cells.Done, { v: "yes", bad: true });
        assert.deepEqual(
          await sumColumn(pool, {
            storeId: store,
            columns: COLUMNS,
            column: "Amount",
          }),
          { total: 15, n: 2, marked: 1 },
        );
        assert.deepEqual(
          await sumColumn(pool, {
            storeId: store,
            columns: COLUMNS,
            column: "Amount",
            groupBy: "Stage",
          }),
          {
            groups: [
              { value: "Open", total: 10, n: 1, marked: 1 },
              { value: "Won", total: 5, n: 1, marked: 0 },
            ],
          },
        );
        const filtered = await readPage(pool, {
          storeId: store,
          columns: COLUMNS,
          filter: [{ key: "Amount", op: "gte", value: 1 }],
        });
        assert.deepEqual(
          filtered.rows.map((r) => r.cells.Name),
          ["a", "c"],
        );
        assert.equal(filtered.marked, 1);
        const dates = await readPage(pool, {
          storeId: store,
          columns: COLUMNS,
          filter: [{ key: "Due", op: "lt", value: "2027-01-01" }],
        });
        assert.deepEqual(dates.rows, []);
        assert.equal(dates.marked, 1);
        const text = await readPage(pool, {
          storeId: store,
          columns: COLUMNS,
          filter: [{ key: "Name", op: "contains", value: "B" }],
        });
        assert.deepEqual(
          text.rows.map((r) => r.cells.Name),
          ["b"],
        );
      },
    );

    await t.test(
      "a stale row version applies nothing and names the current value and its author",
      async () => {
        const store = await newStore();
        const [row] = (
          await addRows(pool, {
            storeId: store,
            guard: await guard(fixture.owner),
            columns: COLUMNS,
            via: "browser",
            rows: [{ cells: { Name: "deal", Amount: 1 } }],
          })
        ).rows;
        await setRows(pool, {
          storeId: store,
          guard: await guard(alice),
          columns: COLUMNS,
          via: "browser",
          rows: [{ id: row.id, version: 1, cells: { Amount: 2 } }],
        });
        const before = await raw(store);
        const log = await changes(store);
        await assert.rejects(
          setRows(pool, {
            storeId: store,
            guard: await guard(bob),
            columns: COLUMNS,
            via: "browser",
            rows: [{ id: row.id, version: 1, cells: { Amount: 3 } }],
          }),
          code("cell-changed", (error) => {
            const [clash] = error.details.rows;
            assert.equal(clash.id, row.id);
            assert.equal(clash.found, true);
            assert.equal(clash.version, 2);
            assert.deepEqual(clash.cells, { Amount: 2 });
            assert.equal(clash.authors.Amount.actor, alice.id);
          }),
        );
        assert.deepEqual(await raw(store), before);
        assert.deepEqual(await changes(store), log);
        // The change recorded only what changed.
        assert.deepEqual(log.at(-1).before, { Amount: 1, "@person": {} });
        assert.deepEqual(log.at(-1).after, { Amount: 2, "@person": {} });
        // A row moves with one write of its position; clearing a cell removes its key.
        const moved = await setRows(pool, {
          storeId: store,
          guard: await guard(bob),
          columns: COLUMNS,
          via: "browser",
          rows: [
            { id: row.id, version: 2, position: "0.5", cells: { Name: "" } },
          ],
        });
        assert.deepEqual(moved.rows, [{ id: row.id, version: 3 }]);
        const [after] = await raw(store);
        assert.equal(after.position, "0.5");
        assert.deepEqual(after.cells, { Amount: 2 });
        assert.deepEqual((await changes(store)).at(-1).after, {
          Name: null,
          "@position": "0.5",
          "@person": {},
        });
      },
    );

    await t.test("a revoked session's write is not applied", async () => {
      const store = await newStore();
      const bob = fixture.visitor;
      const [row] = (
        await addRows(pool, {
          storeId: store,
          guard: await guard(bob),
          columns: COLUMNS,
          via: "browser",
          rows: [{ cells: { Name: "kept" } }],
        })
      ).rows;
      const stale = await guard(bob);
      const session = randomUUID();
      // The session ends (sign-out): revoked, version raised.
      await pool.query(
        "UPDATE sessions SET revoked_at=now(), version=version+1 WHERE id=$1",
        [bob.sessionId],
      );
      {
        const before = await raw(store);
        const log = await changes(store);
        await assert.rejects(
          setRows(pool, {
            storeId: store,
            guard: stale,
            columns: COLUMNS,
            via: "browser",
            rows: [{ id: row.id, version: 1, cells: { Name: "changed" } }],
          }),
          code("credential-revoked"),
        );
        await assert.rejects(
          addRows(pool, {
            storeId: store,
            guard: stale,
            columns: COLUMNS,
            via: "browser",
            rows: [{ cells: { Name: "new" } }],
          }),
          code("credential-revoked"),
        );
        // Another session id of the same person is refused too.
        await assert.rejects(
          deleteRows(pool, {
            storeId: store,
            guard: {
              ...stale,
              credential: { ...stale.credential, id: session },
            },
            via: "browser",
            rows: [{ id: row.id }],
          }),
          code("credential-revoked"),
        );
        assert.deepEqual(await raw(store), before);
        assert.deepEqual(await changes(store), log);
      }
    });

    await t.test(
      "a policy change between the decision and the write is caught, also while the write waits",
      async () => {
        const store = await newStore();
        const [row] = (
          await addRows(pool, {
            storeId: store,
            guard: await guard(alice),
            columns: COLUMNS,
            via: "browser",
            rows: [{ cells: { Name: "x" } }],
          })
        ).rows;
        // Decided before a sharing change that committed already.
        const decided = await guard(alice);
        await pool.query(
          "UPDATE policy_state SET epoch=epoch+1 WHERE singleton",
        );
        await assert.rejects(
          setRows(pool, {
            storeId: store,
            guard: decided,
            columns: COLUMNS,
            via: "browser",
            rows: [{ id: row.id, version: 1, cells: { Name: "late" } }],
          }),
          code("policy-changed", (error) =>
            assert.equal(error.details.epoch, decided.epoch + 1),
          ),
        );
        // A sharing change holds the policy queue lock and raises the epoch; the write starts
        // (its snapshot still sees the old epoch), waits for the lock, and is refused once the
        // change commits.
        const fresh = await guard(alice);
        const sharing = await pool.connect();
        let write;
        try {
          await sharing.query("BEGIN");
          await sharing.query(
            "SELECT epoch FROM policy_state WHERE singleton=true AND pg_advisory_xact_lock(hashtextextended('atlas.policy-queue',0)) IS NOT NULL FOR UPDATE",
          );
          await sharing.query(
            "UPDATE policy_state SET epoch=epoch+1 WHERE singleton",
          );
          write = setRows(pool, {
            storeId: store,
            guard: fresh,
            columns: COLUMNS,
            via: "browser",
            rows: [{ id: row.id, version: 1, cells: { Name: "racing" } }],
          }).then(
            (value) => ({ value }),
            (error) => ({ error }),
          );
          let waiting = 0;
          for (let i = 0; i < 200 && !waiting; i++) {
            await nap(25);
            waiting = (
              await pool.query(
                "SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND NOT granted",
              )
            ).rows[0].n;
          }
          assert.equal(waiting, 1, "the write waits for the policy queue lock");
          await sharing.query("COMMIT");
        } catch (error) {
          await sharing.query("ROLLBACK").catch(() => {});
          throw error;
        } finally {
          sharing.release();
        }
        const outcome = await write;
        assert.ok(outcome.error, `applied: ${JSON.stringify(outcome.value)}`);
        assert.ok(code("policy-changed")(outcome.error));
        const [stored] = await raw(store);
        assert.deepEqual(stored.cells, { Name: "x" });
        assert.equal(stored.version, 1);
        assert.equal((await changes(store)).length, 1);
      },
    );

    await t.test(
      "capacity limits refuse a write and name the limit",
      async () => {
        const store = await newStore();
        const limits = { ...TABLE_LIMIT_DEFAULTS, rowsPerTable: 3 };
        const g = await guard(alice);
        const add = (rows, l) =>
          addRows(pool, {
            storeId: store,
            guard: g,
            columns: COLUMNS,
            via: "import",
            rows,
            limits: l ?? limits,
          });
        await add([{ cells: { Name: "1" } }, { cells: { Name: "2" } }]);
        const limited = (limit) =>
          code("capacity-exceeded", (error) =>
            assert.equal(error.details.limit, limit),
          );
        await assert.rejects(
          add([{ cells: { Name: "3" } }, { cells: { Name: "4" } }]),
          limited("rowsPerTable"),
        );
        await assert.rejects(
          add([{ cells: { Name: "x".repeat(80) } }], {
            ...TABLE_LIMIT_DEFAULTS,
            bytesPerRow: 64,
          }),
          limited("bytesPerRow"),
        );
        const { bytes } = await counters(store);
        await assert.rejects(
          add([{ cells: { Name: "y" } }], {
            ...TABLE_LIMIT_DEFAULTS,
            bytesPerTable: bytes + 5,
          }),
          limited("bytesPerTable"),
        );
        const workspace = Number(
          (
            await pool.query(
              "SELECT sum(row_count) AS n FROM table_stores WHERE tenant_id=$1",
              [tenantId],
            )
          ).rows[0].n,
        );
        await assert.rejects(
          add([{ cells: { Name: "z" } }], {
            ...TABLE_LIMIT_DEFAULTS,
            rowsPerWorkspace: workspace,
          }),
          limited("rowsPerWorkspace"),
        );
        await assert.rejects(
          add([{ cells: { Name: "w".repeat(11) } }], {
            ...TABLE_LIMIT_DEFAULTS,
            charactersPerCell: 10,
          }),
          limited("charactersPerCell"),
        );
        const [first] = await raw(store);
        await assert.rejects(
          setRows(pool, {
            storeId: store,
            guard: g,
            columns: COLUMNS,
            via: "browser",
            rows: [
              { id: first.id, version: 1, cells: { Name: "v".repeat(80) } },
            ],
            limits: { ...TABLE_LIMIT_DEFAULTS, bytesPerRow: 64 },
          }),
          limited("bytesPerRow"),
        );
        assert.deepEqual(
          (await raw(store)).map((r) => [r.cells, r.version]),
          [
            [{ Name: "1" }, 1],
            [{ Name: "2" }, 1],
          ],
        );
        const c = await counters(store);
        assert.equal(c.change_seq, 2);
        assert.equal(c.row_count, 2);
        assert.equal(c.bytes, c.measured);
        assert.equal((await changes(store)).length, 2);
      },
    );

    await t.test(
      "the change log stays gapless under concurrent writers",
      async () => {
        const store = await newStore();
        const seeded = (
          await addRows(pool, {
            storeId: store,
            guard: await guard(alice),
            columns: COLUMNS,
            via: "browser",
            rows: Array.from({ length: 6 }, (_, i) => ({
              cells: { Name: `r${i}`, Amount: 0 },
            })),
          })
        ).rows;
        const ga = await guard(alice),
          gb = await guard(bob);
        const work = [];
        for (let i = 0; i < 6; i++) {
          work.push(
            setRows(pool, {
              storeId: store,
              guard: i % 2 ? ga : gb,
              columns: COLUMNS,
              via: "browser",
              rows: [
                { id: seeded[i].id, version: 1, cells: { Amount: i + 1 } },
              ],
            }),
            addRows(pool, {
              storeId: store,
              guard: i % 2 ? gb : ga,
              columns: COLUMNS,
              via: "mcp",
              rows: [
                { cells: { Name: `n${i}` } },
                { cells: { Name: `m${i}` } },
              ],
            }),
          );
        }
        const results = await Promise.allSettled(work);
        assert.deepEqual(
          results.filter((r) => r.status === "rejected").map((r) => r.reason),
          [],
        );
        // Appends without a position read the end of the table under the
        // store lock: no two rows share a position.
        const positions = (await raw(store)).map((r) => r.position);
        assert.equal(new Set(positions).size, positions.length);
        const log = await changes(store);
        assert.deepEqual(
          log.map((c) => c.seq),
          Array.from({ length: 6 + 6 + 12 }, (_, i) => i + 1),
        );
        const c = await counters(store);
        assert.equal(c.change_seq, log.length);
        assert.equal(c.row_count, 18);
        assert.equal(c.counted, 18);
        assert.equal(c.bytes, c.measured);
        assert.deepEqual(
          await sumColumn(pool, {
            storeId: store,
            columns: COLUMNS,
            column: "Amount",
          }),
          { total: 21, n: 6, marked: 0 },
        );
      },
    );

    await t.test(
      "sorts by a value and by a linked value page by page; private answers stay out",
      async () => {
        const people = await newStore();
        const deals = await newStore();
        const g = await guard(alice);
        const names = (
          await addRows(pool, {
            storeId: people,
            guard: g,
            columns: NAMES,
            via: "browser",
            rows: ["Cleo", "Abe", "Bea"].map((Title) => ({ cells: { Title } })),
          })
        ).rows;
        const rows = (
          await addRows(pool, {
            storeId: deals,
            guard: g,
            columns: COLUMNS,
            via: "browser",
            rows: [
              { cells: { Name: "d1", Amount: 3 } },
              { cells: { Name: "d2", Amount: "lots" } },
              { cells: { Name: "d3", Amount: 7 } },
              { cells: { Name: "d4" } },
              { cells: { Name: "d5", Amount: 7 } },
            ],
          })
        ).rows;
        // Link entries (link columns write them in their own item): d1 to Cleo, d2 to Abe and
        // Cleo, d3 to Bea, d5 none.
        for (const [row, target] of [
          [0, 0],
          [1, 1],
          [1, 0],
          [2, 2],
        ])
          await pool.query(
            "INSERT INTO table_links(store_id, row_id, column_key, target_store_id, target_row_id) VALUES ($1,$2,'Contact',$3,$4)",
            [deals, rows[row].id, people, names[target].id],
          );
        const all = async (sort, extra = {}) => {
          const out = [];
          let after = null;
          for (let i = 0; i < 10; i++) {
            const page = await readPage(pool, {
              storeId: deals,
              columns: COLUMNS,
              sort,
              limit: 2,
              after,
              ...extra,
            });
            out.push(...page.rows.map((r) => r.cells.Name));
            after = page.next;
            if (!after) return out;
          }
          throw new Error("no last page");
        };
        // Equal values keep their order by position; empty and unfit values sort last.
        assert.deepEqual(await all({ key: "Amount", dir: "desc" }), [
          "d3",
          "d5",
          "d1",
          "d2",
          "d4",
        ]);
        assert.deepEqual(await all({ key: "Amount", dir: "asc" }), [
          "d1",
          "d3",
          "d5",
          "d2",
          "d4",
        ]);
        const formulas = new Map([
          [
            "Contact",
            {
              key: "Contact",
              kind: "text",
              many: true,
              via: {
                type: "lookup",
                linkKey: "Contact",
                targetStoreId: people,
                column: { key: "Title", type: "text" },
              },
            },
          ],
        ]);
        assert.deepEqual(await all({ key: "Contact" }, { formulas }), [
          "d2",
          "d3",
          "d1",
          "d4",
          "d5",
        ]);
        await pool.query(
          "UPDATE table_rows SET private_answer=true WHERE store_id=$1 AND id=$2",
          [deals, rows[1].id],
        );
        assert.deepEqual(await all({ key: "Contact" }, { formulas }), [
          "d3",
          "d1",
          "d4",
          "d5",
        ]);
        assert.deepEqual(
          await all(
            { key: "Contact" },
            { formulas, answers: answersIn(pool, deals) },
          ),
          ["d2", "d3", "d1", "d4", "d5"],
        );
      },
    );

    await t.test(
      "delete, a removed column's cells and a copy with rows keep the log and the counters",
      async () => {
        const store = await newStore();
        const g = await guard(alice);
        const rows = (
          await addRows(pool, {
            storeId: store,
            guard: g,
            columns: COLUMNS,
            via: "browser",
            rows: [
              { cells: { Name: "a", Stage: "Won" } },
              { cells: { Name: "b", Stage: "Open" } },
              { cells: { Name: "c" } },
            ],
          })
        ).rows;
        await pool.query(
          "INSERT INTO table_links(store_id, row_id, column_key, target_store_id, target_row_id) VALUES ($1,$2,'Next',$1,$3), ($1,$3,'Next',$1,$4)",
          [store, rows[0].id, rows[1].id, rows[2].id],
        );
        // A stale version refuses the whole delete.
        await assert.rejects(
          deleteRows(pool, {
            storeId: store,
            guard: g,
            via: "browser",
            rows: [
              { id: rows[0].id, version: 1 },
              { id: rows[2].id, version: 9 },
            ],
          }),
          code("cell-changed"),
        );
        assert.equal((await raw(store)).length, 3);
        const removed = await removeColumnCells(pool, {
          storeId: store,
          guard: g,
          key: "Stage",
          via: "browser",
        });
        assert.deepEqual(removed, { seq: 5, rows: 2 });
        assert.deepEqual(
          (await raw(store)).map((r) => r.cells),
          [{ Name: "a" }, { Name: "b" }, { Name: "c" }],
        );
        const log = await changes(store);
        assert.deepEqual(
          log.slice(3).map((c) => [c.before, c.after]),
          [
            [
              { Stage: "Won", "@person": null },
              { Stage: null, "@person": null },
            ],
            [
              { Stage: "Open", "@person": null },
              { Stage: null, "@person": null },
            ],
          ],
        );
        // The copy, made before the delete, takes every row with new ids and its links.
        const copy = await newStore();
        assert.deepEqual(
          await copyRows(pool, {
            fromStoreId: store,
            toStoreId: copy,
            actorId: alice.id,
            via: "browser",
          }),
          { rows: 3 },
        );
        const copied = await raw(copy);
        assert.deepEqual(
          copied.map((r) => r.cells.Name),
          ["a", "b", "c"],
        );
        assert.ok(copied.every((r) => !rows.some((o) => o.id === r.id)));
        assert.deepEqual(
          (await changes(copy)).map((c) => c.seq),
          [1, 2, 3],
        );
        const copiedLinks = (
          await pool.query(
            "SELECT row_id, target_store_id, target_row_id FROM table_links WHERE store_id=$1 ORDER BY row_id",
            [copy],
          )
        ).rows;
        const idOf = (name) => copied.find((r) => r.cells.Name === name).id;
        assert.deepEqual(
          copiedLinks
            .map((l) => [l.row_id, l.target_store_id, l.target_row_id])
            .sort(),
          [
            [idOf("a"), copy, idOf("b")],
            [idOf("b"), copy, idOf("c")],
          ].sort(),
        );
        const cc = await counters(copy);
        assert.equal(cc.row_count, 3);
        assert.equal(cc.bytes, cc.measured);
        await assert.rejects(
          copyRows(pool, {
            fromStoreId: store,
            toStoreId: copy,
            actorId: alice.id,
            via: "browser",
          }),
          code("invalid-input"),
        );
        // The delete keeps the whole row in its change; the row's own links go with it.
        const deleted = await deleteRows(pool, {
          storeId: store,
          guard: g,
          via: "browser",
          rows: [{ id: rows[0].id, version: 2 }, { id: rows[2].id }],
        });
        assert.deepEqual(deleted, { seq: 7, deleted: 2 });
        assert.deepEqual(
          (await raw(store)).map((r) => r.cells.Name),
          ["b"],
        );
        const last = (await changes(store)).slice(-2);
        // DG-585: it names who added the row ("@by"), for an undelete.
        assert.deepEqual(last[0].before, {
          Name: "a",
          "@position": "1",
          "@by": alice.id,
          // No definition was given: nobody knows which cells were people.
          "@person": null,
        });
        assert.equal(last[0].after, null);
        assert.equal(
          (
            await pool.query(
              "SELECT count(*)::int AS n FROM table_links WHERE store_id=$1",
              [store],
            )
          ).rows[0].n,
          1,
        );
        const c = await counters(store);
        assert.deepEqual([c.change_seq, c.row_count, c.counted], [7, 1, 1]);
        assert.equal(c.bytes, c.measured);
      },
    );

    /** `g` is refused with `expected`; the rows, the change log and the counters stay as they were. */
    const refusedUnchanged = async (store, rowId, g, expected) => {
      const before = await raw(store);
      const log = await changes(store);
      const c = await counters(store);
      const version = before.find((r) => r.id === rowId).version;
      await assert.rejects(
        setRows(pool, {
          storeId: store,
          guard: g,
          columns: COLUMNS,
          via: "mcp",
          rows: [{ id: rowId, version, cells: { Name: "changed" } }],
        }),
        code(expected),
      );
      await assert.rejects(
        addRows(pool, {
          storeId: store,
          guard: g,
          columns: COLUMNS,
          via: "mcp",
          rows: [{ cells: { Name: "new" } }],
        }),
        code(expected),
      );
      await assert.rejects(
        deleteRows(pool, {
          storeId: store,
          guard: g,
          via: "mcp",
          rows: [{ id: rowId }],
        }),
        code(expected),
      );
      assert.deepEqual(await raw(store), before);
      assert.deepEqual(await changes(store), log);
      assert.deepEqual(await counters(store), c);
    };
    /** A stored API key of `person` (no secret is ever used here). */
    const apiKey = async (person, { expired = false } = {}) => {
      const id = randomUUID();
      await asReplica(
        `INSERT INTO api_keys(id,tenant_id,subject_id,name,prefix,secret_hash,created_at,expires_at,eligibility_checked_at,eligibility_identity_version,eligibility_group_ids) VALUES($1,$2,$3,'Table probe','atlas_tprobe',$4,${expired ? "now() - interval '8 days'" : "now()"},${expired ? "now() - interval '1 day'" : "NULL"},now(),'1','[]'::jsonb)`,
        [
          id,
          tenantId,
          person.id,
          (randomUUID() + randomUUID()).replaceAll("-", ""),
        ],
      );
      return id;
    };
    const keyGuard = async (person, id, version = 1) => ({
      actorId: person.id,
      epoch: await epoch(),
      credential: { kind: "api-key", id, version },
    });

    await t.test(
      "an API key writes while it holds; revoked, raised, expired or someone else's, nothing is written",
      async () => {
        const store = await newStore();
        const live = await apiKey(alice);
        const [row] = (
          await addRows(pool, {
            storeId: store,
            guard: await keyGuard(alice, live),
            columns: COLUMNS,
            via: "mcp",
            rows: [{ cells: { Name: "by key" } }],
          })
        ).rows;
        assert.equal((await changes(store))[0].actor, alice.id);
        // Someone else's key: Bob names Alice's key.
        await refusedUnchanged(
          store,
          row.id,
          await keyGuard(bob, live),
          "credential-revoked",
        );
        // Revoked (its version unchanged, so only the revocation refuses).
        const revoked = await apiKey(alice);
        await asReplica(
          "UPDATE api_keys SET revoked_at=now(), revoke_reason='owner', revoked_by=subject_id WHERE id=$1",
          [revoked],
        );
        await refusedUnchanged(
          store,
          row.id,
          await keyGuard(alice, revoked),
          "credential-revoked",
        );
        // Revoked the way the key service revokes it: version raised too.
        const signedOut = await apiKey(alice);
        await asReplica(
          "UPDATE api_keys SET revoked_at=now(), revoke_reason='owner', revoked_by=subject_id, version=version+1 WHERE id=$1",
          [signedOut],
        );
        await refusedUnchanged(
          store,
          row.id,
          await keyGuard(alice, signedOut),
          "credential-revoked",
        );
        // A raised version alone: the decision was made on the old key.
        const raised = await apiKey(alice);
        await asReplica("UPDATE api_keys SET version=version+1 WHERE id=$1", [
          raised,
        ]);
        await refusedUnchanged(
          store,
          row.id,
          await keyGuard(alice, raised, 1),
          "credential-revoked",
        );
        // Expired (a seven-day key made eight days ago).
        await refusedUnchanged(
          store,
          row.id,
          await keyGuard(alice, await apiKey(alice, { expired: true })),
          "credential-revoked",
        );
        // The live key of a person who lost eligibility after the key was
        // made: the key itself is untouched, only the person changed.
        await asReplica(
          "UPDATE subjects SET eligibility_revoked_at=clock_timestamp() WHERE id=$1",
          [alice.id],
        );
        try {
          await refusedUnchanged(
            store,
            row.id,
            await keyGuard(alice, live),
            "credential-revoked",
          );
        } finally {
          await asReplica(
            "UPDATE subjects SET eligibility_revoked_at=NULL WHERE id=$1",
            [alice.id],
          );
        }
        // The live key still writes.
        await addRows(pool, {
          storeId: store,
          guard: await keyGuard(alice, live),
          columns: COLUMNS,
          via: "mcp",
          rows: [{ cells: { Name: "still" } }],
        });
        assert.equal((await counters(store)).row_count, 2);
      },
    );

    await t.test(
      "a suspended person, a person who lost eligibility, or one of another workspace writes nothing, with a live session",
      async () => {
        const store = await newStore();
        const [row] = (
          await addRows(pool, {
            storeId: store,
            guard: await guard(bob),
            columns: COLUMNS,
            via: "browser",
            rows: [{ cells: { Name: "Bob's" } }],
          })
        ).rows;
        const live = async () =>
          (
            await pool.query(
              "SELECT revoked_at IS NULL AND absolute_expires_at>now() AND idle_expires_at>now() AS live FROM sessions WHERE id=$1",
              [bob.sessionId],
            )
          ).rows[0].live;
        // Suspended; the session row itself stays live.
        await asReplica(
          "UPDATE subjects SET suspended_at=now(), suspended_by=$2, suspension_reason='Table probe' WHERE id=$1",
          [bob.id, fixture.owner.id],
        );
        try {
          assert.equal(await live(), true);
          await refusedUnchanged(
            store,
            row.id,
            await guard(bob),
            "credential-revoked",
          );
        } finally {
          await asReplica(
            "UPDATE subjects SET suspended_at=NULL, suspended_by=NULL, suspension_reason=NULL WHERE id=$1",
            [bob.id],
          );
        }
        // Eligibility lost after the session's last check.
        await asReplica(
          "UPDATE subjects SET eligibility_revoked_at=clock_timestamp() WHERE id=$1",
          [bob.id],
        );
        try {
          assert.equal(await live(), true);
          await refusedUnchanged(
            store,
            row.id,
            await guard(bob),
            "credential-revoked",
          );
        } finally {
          await asReplica(
            "UPDATE subjects SET eligibility_revoked_at=NULL WHERE id=$1",
            [bob.id],
          );
        }
        // The table belongs to another workspace than the person.
        await pool.query("UPDATE table_stores SET tenant_id=$2 WHERE id=$1", [
          store,
          randomUUID(),
        ]);
        await refusedUnchanged(
          store,
          row.id,
          await guard(bob),
          "credential-revoked",
        );
        await pool.query("UPDATE table_stores SET tenant_id=$2 WHERE id=$1", [
          store,
          tenantId,
        ]);
        // Restored, Bob writes again.
        await addRows(pool, {
          storeId: store,
          guard: await guard(bob),
          columns: COLUMNS,
          via: "browser",
          rows: [{ cells: { Name: "again" } }],
        });
      },
    );

    await t.test(
      "a store is made only for a live table document of the caller's workspace",
      async () => {
        const count = async () =>
          (await pool.query("SELECT count(*)::int AS n FROM table_stores"))
            .rows[0].n;
        const before = await count();
        await assert.rejects(
          createStore(pool, { tenantId, documentId: diagrams[0] }),
          code("invalid-input", (e) =>
            assert.equal(e.details.reason, "document"),
          ),
        );
        await assert.rejects(
          createStore(pool, { tenantId: randomUUID(), documentId: docs[0] }),
          code("invalid-input", (e) =>
            assert.equal(e.details.reason, "document"),
          ),
        );
        await assert.rejects(
          createStore(pool, { tenantId, documentId: randomUUID() }),
          code("invalid-input"),
        );
        // A table document in the trash gets no store.
        await asReplica("UPDATE documents SET deleted_at=now() WHERE id=$1", [
          docs[0],
        ]);
        try {
          await assert.rejects(
            createStore(pool, { tenantId, documentId: docs[0] }),
            code("invalid-input", (e) =>
              assert.equal(e.details.reason, "document"),
            ),
          );
        } finally {
          await asReplica("UPDATE documents SET deleted_at=NULL WHERE id=$1", [
            docs[0],
          ]);
        }
        assert.equal(await count(), before);
        // The workspace is the document owner's, not the caller's word.
        const made = await createStore(pool, { documentId: docs[0] });
        assert.equal(
          (
            await pool.query("SELECT tenant_id FROM table_stores WHERE id=$1", [
              made.storeId,
            ])
          ).rows[0].tenant_id,
          tenantId,
        );
        docs.shift();
      },
    );

    await t.test(
      "whole-table reads plan with nested loops and JIT off, on a pool too; unfit sort values are counted",
      async () => {
        const store = await newStore();
        await addRows(pool, {
          storeId: store,
          guard: await guard(alice),
          columns: COLUMNS,
          via: "browser",
          rows: [
            { cells: { Name: "x", Amount: 3 } },
            { cells: { Name: "y", Amount: "lots" } },
            { cells: { Name: "z", Amount: 1 } },
          ],
        });
        const sorted = {
          storeId: store,
          columns: COLUMNS,
          sort: { key: "Amount" },
          limit: 2,
        };
        const page = await readPage(pool, sorted);
        assert.deepEqual(
          page.rows.map((r) => r.cells.Name),
          ["z", "x"],
        );
        assert.equal(page.marked, 1);
        assert.deepEqual(
          await sumColumn(pool, {
            storeId: store,
            columns: COLUMNS,
            column: "Amount",
          }),
          { total: 4, n: 2, marked: 1 },
        );
        // The pool's connections keep their own settings afterwards.
        assert.equal(
          (await pool.query("SELECT current_setting('enable_nestloop') AS v"))
            .rows[0].v,
          "on",
        );
        const client = await pool.connect();
        try {
          // On a bare connection the settings would end with their own
          // statement: refused, never read with them on.
          await assert.rejects(readPage(client, sorted), code("invalid-input"));
          await client.query("BEGIN READ ONLY");
          assert.equal((await readPage(client, sorted)).rows.length, 2);
          assert.equal(
            (
              await client.query(
                "SELECT current_setting('enable_nestloop') AS n, current_setting('jit') AS j",
              )
            ).rows[0].n,
            "off",
          );
          await client.query("COMMIT");
        } finally {
          await client.query("ROLLBACK").catch(() => {});
          client.release();
        }
      },
    );

    await t.test(
      "migration 150: a document of kind table is stored, an unknown kind is not",
      async () => {
        // A copy of a fixture document under a new id and kind (triggers off, so the copy needs
        // no audit row), inside a transaction that is rolled back. The CHECK constraints still run.
        const client = await pool.connect();
        const copyAs = (kind) =>
          client.query(
            "INSERT INTO documents SELECT (jsonb_populate_record(d, jsonb_build_object('id', gen_random_uuid(), 'kind', $2::text, 'title', 'Table probe'))).* FROM documents d WHERE d.id=$1 RETURNING id, kind",
            [fixture.documents.at(-1), kind],
          );
        try {
          await client.query("BEGIN");
          await client.query("SET LOCAL session_replication_role = replica");
          const { rows } = await copyAs("table");
          assert.equal(rows[0].kind, "table");
          await createStore(client, { tenantId, documentId: rows[0].id });
          await client.query("SAVEPOINT unknown");
          await assert.rejects(copyAs("tables"), (error) => {
            assert.equal(error.code, "23514");
            assert.equal(error.constraint, "documents_kind_check");
            return true;
          });
          await client.query("ROLLBACK TO SAVEPOINT unknown");
          const checks = (
            await client.query(
              "SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = ANY($1) ORDER BY conname",
              [
                [
                  "documents_kind_check",
                  "proposal_display_metadata_submitted_kind_check",
                  "publication_display_metadata_kind_check",
                  "reference_edges_kind_check",
                ],
              ],
            )
          ).rows;
          assert.equal(checks.length, 4);
          for (const check of checks)
            assert.match(check.def, /'table'::text/, check.conname);
        } finally {
          await client.query("ROLLBACK").catch(() => {});
          client.release();
        }
      },
    );

    await t.test("a table in the Trash takes no write", async () => {
      const documentId = docs[0];
      const store = await newStore();
      // Into the Trash by hand (the Trash route writes its audit row too; triggers off here).
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL session_replication_role = replica");
        await client.query(
          "UPDATE documents SET deleted_at=now(), version=version+1 WHERE id=$1",
          [documentId],
        );
        await client.query("COMMIT");
      } finally {
        client.release();
      }
      await assert.rejects(
        addRows(pool, {
          storeId: store,
          guard: await guard(alice),
          columns: COLUMNS,
          via: "browser",
          rows: [{ cells: { Name: "late" } }],
        }),
        code("table-gone"),
      );
      assert.deepEqual(await raw(store), []);
    });
  } finally {
    await pool.end().catch(() => {});
    await node.close().catch(() => {});
    await scratch.drop();
  }
});
