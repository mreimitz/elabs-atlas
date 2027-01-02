// DG-590 (slice 590-B1): a form's answers (migration 179, server/managed/form-answers.mjs)
// against a real PostgreSQL, in a scratch database of its own. Every check reads the raw tables
// after the call: the row, its change, its form_answers entry and the store's counters, so that
// "refused" means nothing was left behind. The checks of values and refusals that need no
// database are in scripts/tests/managed-form-answers.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { createLoadDatabase, openLoadNode } from "./helpers/sharing-load.mjs";
import {
  answerTotals,
  changeAnswer,
  lockAnswerStore,
  ownAnswers,
  sendAnswer,
} from "../../server/managed/form-answers.mjs";
import {
  TABLE_LIMIT_DEFAULTS,
  TableRowsError,
  addRows,
  answerIds,
  answerPage,
  answerStores,
  convertColumnCells,
  copyRows,
  countErasure,
  createStore,
  deleteRows,
  eraseRows,
  restoreRows,
  setRows,
} from "../../server/managed/table-rows.mjs";
import {
  privateRows,
  restorePlan,
  rowsThen,
} from "../../server/managed/table-history.mjs";
import { createTablePublishing } from "../../server/managed/table-publishing.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { rowsCause } from "../../server/managed/table-row-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { runTrashPurge } from "../../server/managed/trash-purge.mjs";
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

const DAY = "2027-01-15";
const NAMES = [{ key: "name", type: "text" }];
const TABLE = {
  columns: [
    { key: "wish", label: "Wish", type: "text" },
    { key: "size", label: "Size", type: "choice", options: ["S", "M"] },
    { key: "veg", label: "Veg", type: "check" },
    { key: "firm", label: "Firm", type: "link", table: "ws/x" },
    { key: "place", label: "Place", type: "link", table: "ws/x" },
    { key: "secret", label: "Secret", type: "text" },
    {
      key: "status",
      label: "Status",
      type: "choice",
      options: ["Open", "Won"],
    },
  ],
};
/** The plain columns, as the table's own writers hand them to the row store. */
const PLAIN = TABLE.columns.filter((c) => c.type !== "link");
const QUESTIONS = [
  { key: "wish", label: "Wish", type: "text", required: true },
  {
    key: "size",
    label: "Size",
    type: "choice",
    options: ["S", "M"],
    required: false,
  },
  { key: "veg", label: "Veg", type: "check", required: false },
  { key: "firm", label: "Firm", type: "link", names: "typed", required: false },
  {
    key: "place",
    label: "Place",
    type: "link",
    names: "fixed",
    required: false,
  },
];
const nap = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const says = (code) => (error) => {
  assert.ok(error instanceof TableRowsError, String(error?.stack ?? error));
  assert.deepEqual([error.code, error.details], [code, {}]);
  return true;
};

test("the answers of a form", async (t) => {
  const scratch = await createLoadDatabase(adminUrl);
  const node = await openLoadNode({ url: scratch.url });
  const pool = new pg.Pool({ connectionString: scratch.url, max: 8 });
  try {
    const fixture = await node.seed({ people: 7, documents: 70 });
    const [owner, alice, bob, ...others] = fixture.typists;
    const docs = [...fixture.documents];
    const setUp = await pool.connect();
    try {
      // The fixture's documents become tables, with triggers off (no audit row).
      await setUp.query("BEGIN");
      await setUp.query("SET LOCAL session_replication_role = replica");
      await setUp.query(
        "UPDATE documents SET kind='table' WHERE id = ANY($1)",
        [docs],
      );
      await setUp.query("COMMIT");
    } finally {
      setUp.release();
    }
    const guard = async (person) => ({
      actorId: person.id,
      epoch: Number(
        (await pool.query("SELECT epoch FROM policy_state WHERE singleton"))
          .rows[0].epoch,
      ),
      credential: {
        kind: "session",
        id: person.sessionId,
        version: person.sessionVersion,
      },
    });
    const inTx = async (run) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const out = await run(client);
        await client.query("COMMIT");
        return out;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    };
    /** The server process of a connection. */
    const pidOf = async (client) =>
      (await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    /**
     * Waits until another backend waits for a lock that `pid` holds, and fails
     * when `run`, which is to wait there, ends first or nobody waits in time.
     */
    const blockedBy = async (pid, run) => {
      let ended = false;
      const end = () => (ended = true);
      run.then(end, end);
      for (const until = Date.now() + 10_000; Date.now() < until;) {
        const [{ n }] = await all(
          "SELECT count(*)::int AS n FROM pg_stat_activity a WHERE a.datname=current_database() AND a.wait_event_type='Lock' AND $1::int=ANY(pg_blocking_pids(a.pid))",
          [pid],
        );
        if (n) return;
        assert.equal(ended, false, "it ended without waiting");
        await nap(20);
      }
      assert.fail("nothing waited for the lock within 10 s");
    };
    /**
     * Runs `first(client)`, then `second()` until that waits for it, then
     * `then(client)` and the commit. Answers what became of `second`: `{ value }`
     * or `{ error }`.
     */
    const whileHeld = async (first, second, then = async () => {}) => {
      const client = await pool.connect();
      let waiting;
      try {
        await client.query("BEGIN");
        const pid = await pidOf(client);
        await first(client);
        waiting = second().then(
          (value) => ({ value }),
          (error) => ({ error }),
        );
        await blockedBy(pid, waiting);
        await then(client);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        await waiting;
        throw error;
      } finally {
        client.release();
      }
      return waiting;
    };
    const documentOf = async (store) =>
      (
        await all("SELECT document_id FROM table_stores WHERE id=$1", [store])
      )[0].document_id;
    const newStore = async () =>
      (await createStore(pool, { tenantId, documentId: docs.shift() })).storeId;
    const all = async (sql, values) => (await pool.query(sql, values)).rows;
    const rowsOf = (store) =>
      all(
        "SELECT id, cells, position::text, version, created_by, via_form, private_answer FROM table_rows WHERE store_id=$1 ORDER BY position, id",
        [store],
      );
    const logOf = (store) =>
      all(
        "SELECT seq::int, row_id, actor, via, before, after FROM table_row_changes WHERE store_id=$1 ORDER BY seq",
        [store],
      );
    const entriesOf = (store) =>
      all(
        "SELECT row_id, form_id, respondent, once, gone_at IS NOT NULL AS gone FROM form_answers WHERE store_id=$1 ORDER BY at, row_id",
        [store],
      );
    /** The store's counters are what its rows say. */
    const countsHold = async (store) => {
      const [c] = await all(
        "SELECT change_seq::int AS seq, row_count::int AS n, bytes::int AS bytes, (SELECT count(*)::int FROM table_rows WHERE store_id=$1) AS rows, (SELECT COALESCE(sum(octet_length(cells::text)),0)::int FROM table_rows WHERE store_id=$1) AS size, (SELECT count(*)::int FROM table_row_changes WHERE store_id=$1) AS changes FROM table_stores WHERE id=$1",
        [store],
      );
      assert.deepEqual([c.n, c.bytes, c.seq], [c.rows, c.size, c.changes]);
      return c;
    };

    /** Deletes rows as the table's editor does. */
    const drop = async (store, ...ids) =>
      deleteRows(pool, {
        storeId: store,
        guard: await guard(owner),
        rows: ids.map((id) => ({ id })),
        via: "browser",
        answers: answersIn(pool, store),
      });
    const erase = async (store, person, ids, db = pool) =>
      eraseRows(db, {
        storeId: store,
        guard: await guard(owner),
        rows: ids.map((id) => ({ id })),
        answersOf: person.id,
        enabled: true,
      });
    /**
     * Brings a deleted row back as table-history.mjs does (its services read
     * a table's definition, which these stores have none of): the store's lock,
     * the row's last change read after it, and what that delete recorded.
     */
    const undelete = async (tx, store, id) => {
      const g = await guard(owner);
      await tx.query(
        "SELECT 1 FROM table_stores WHERE id=$1 FOR NO KEY UPDATE",
        [store],
      );
      const [last] = (
        await tx.query(
          "SELECT before, after FROM table_row_changes WHERE store_id=$1 AND row_id=$2 ORDER BY seq DESC LIMIT 1",
          [store, id],
        )
      ).rows;
      if (!last?.before || last.after) throw Error("nothing to undelete");
      const cells = Object.fromEntries(
        Object.entries(last.before).filter(([key]) => !key.startsWith("@")),
      );
      return restoreRows(tx, {
        storeId: store,
        guard: g,
        columns: PLAIN,
        via: "browser",
        rows: [
          {
            id,
            position: last.before["@position"],
            cells,
            createdBy: last.before["@by"] ?? null,
          },
        ],
      });
    };
    /** The same by a release from before migration 179: no form, no entry read. */
    const oldUndelete = (store, id, person) =>
      inTx(async (tx) => {
        const cells = JSON.stringify({ wish: "back" });
        const { rows } = await tx.query(
          "UPDATE table_stores SET change_seq=change_seq+1, row_count=row_count+1, bytes=bytes+octet_length($2::jsonb::text) WHERE id=$1 RETURNING change_seq",
          [store, cells],
        );
        await tx.query(
          "INSERT INTO table_rows(store_id, id, position, cells, created_by, updated_by) VALUES ($1, $2, 1, $3, $4, $5)",
          [store, id, cells, person.id, owner.id],
        );
        await tx.query(
          "INSERT INTO table_row_changes(store_id, seq, row_id, actor, via, before, after) VALUES ($1, $2, $3, $4, 'browser', NULL, $5)",
          [store, rows[0].change_seq, id, owner.id, cells],
        );
      });
    /** Runs `run` with every trigger off, as a restore or the clock would write. */
    const silently = (run) =>
      inTx(async (tx) => {
        await tx.query("SET LOCAL session_replication_role = replica");
        return run(tx);
      });
    /** Makes a store's changes older than the kept days. */
    const age = (store) =>
      silently((tx) =>
        tx.query(
          "UPDATE table_row_changes SET at=at - interval '100 days' WHERE store_id=$1",
          [store],
        ),
      );
    const prune = async (db = pool, batch = 1000) =>
      (
        await db.query(
          "SELECT public.prune_table_row_changes(90, $1::int)::int AS n",
          [batch],
        )
      ).rows[0].n;
    /**
     * In the whole database: no entry without both its row and its changes,
     * a mark exactly where the row is gone, and no answer without its entry.
     */
    const entriesHold = async () =>
      assert.deepEqual(
        (
          await all(`SELECT
          (SELECT count(*) FROM form_answers a WHERE NOT EXISTS (SELECT 1 FROM table_rows r WHERE r.store_id=a.store_id AND r.id=a.row_id)
             AND NOT EXISTS (SELECT 1 FROM table_row_changes c WHERE c.store_id=a.store_id AND c.row_id=a.row_id))::int AS left_over,
          (SELECT count(*) FROM form_answers a WHERE (a.gone_at IS NULL) <> EXISTS (SELECT 1 FROM table_rows r WHERE r.store_id=a.store_id AND r.id=a.row_id))::int AS wrong_mark,
          (SELECT count(*) FROM table_rows r WHERE r.via_form IS NOT NULL AND NOT EXISTS (SELECT 1 FROM form_answers a WHERE a.store_id=r.store_id AND a.row_id=r.id))::int AS lost`)
        )[0],
        { left_over: 0, wrong_mark: 0, lost: 0 },
      );
    /** Removes a table for good through the Trash purge. */
    const purgeTable = async (documentId) => {
      const client = new pg.Client({ connectionString: scratch.url });
      await client.connect();
      try {
        // In the Trash for long, and an administrator, with triggers off.
        await client.query("BEGIN");
        await client.query("SET LOCAL session_replication_role = replica");
        await client.query(
          "UPDATE documents SET deleted_at='2024-01-01 00:00:00+00' WHERE id=$1",
          [documentId],
        );
        await client.query(
          "UPDATE subjects SET atlas_administrator=true WHERE id=$1",
          [owner.id],
        );
        await client.query("COMMIT");
        const purge = (options) =>
          runTrashPurge({
            client,
            actorId: owner.id,
            purgeAfterDays: 30,
            now: "2024-03-01 00:00:00+00",
            ...options,
          });
        const { planDigest } = await purge({});
        const started = performance.now();
        const { entries } = await purge({
          apply: true,
          expectPlan: planDigest,
        });
        assert.deepEqual(
          entries.map((entry) => [entry.id, entry.result, entry.reason]),
          [[documentId, "purged", undefined]],
        );
        return performance.now() - started;
      } finally {
        await client.end();
      }
    };

    const firms = await newStore();
    const added = await addRows(pool, {
      storeId: firms,
      guard: await guard(owner),
      columns: NAMES,
      via: "browser",
      rows: ["Acme", "Twin", "Twin", "Hall", "Shed"].map((name) => ({
        cells: { name },
      })),
    });
    const [acme, , , hall, shed] = added.rows.map((r) => r.id);
    const links = Object.fromEntries(
      ["firm", "place"].map((key) => [
        key,
        { targetStoreId: firms, nameColumn: NAMES[0] },
      ]),
    );
    /** A form over a store of its own. */
    const newForm = async (form = {}) => {
      const storeId = await newStore();
      const published = {
        formId: randomUUID(),
        form: { form: 1, questions: QUESTIONS.map((q) => q.key), ...form },
        questions: QUESTIONS,
        fixedNames: {
          place: [
            { id: hall, name: "Hall" },
            { id: shed, name: "Shed" },
          ],
        },
        closed: false,
      };
      const common = { published, storeId, table: TABLE, links, day: DAY };
      return {
        storeId,
        published,
        send: async (person, answers, more = {}, db = null) => {
          const g = await guard(person);
          const run = (tx) =>
            sendAnswer(tx, {
              ...common,
              guard: g,
              answers,
              tablePublic: false,
              hiddenNames: true,
              ...more,
            });
          return db ? run(db) : inTx(run);
        },
        change: async (person, answerId, answers, more = {}) => {
          const g = await guard(person);
          return inTx((tx) =>
            changeAnswer(tx, {
              ...common,
              guard: g,
              answerId,
              answers,
              ...more,
            }),
          );
        },
        own: async (person, more = {}) =>
          (
            await inTx((tx) =>
              ownAnswers(tx, { ...common, respondentId: person.id, ...more }),
            )
          ).answers,
        totals: (person, more = {}) =>
          inTx((tx) =>
            answerTotals(tx, { ...common, respondentId: person.id, ...more }),
          ),
      };
    };

    await t.test(
      "an answer is one row, one marked change and one entry",
      async () => {
        const form = await newForm({ hideNames: true });
        const { answer } = await form.send(alice, { wish: "Tea", size: "M" });
        const [row] = await rowsOf(form.storeId);
        assert.deepEqual(row, {
          id: answer.id,
          cells: { wish: "Tea", size: "M", status: "Open" },
          position: "1",
          version: 1,
          created_by: form.published.formId,
          via_form: form.published.formId,
          private_answer: true,
        });
        assert.deepEqual(await logOf(form.storeId), [
          {
            seq: 1,
            row_id: answer.id,
            actor: form.published.formId,
            via: "form",
            before: null,
            after: {
              ...row.cells,
              "@position": "1",
              "@private": true,
              "@person": {},
            },
          },
        ]);
        assert.deepEqual(await entriesOf(form.storeId), [
          {
            row_id: answer.id,
            form_id: form.published.formId,
            respondent: alice.id,
            once: true,
            gone: false,
          },
        ]);
        await countsHold(form.storeId);
        // To a public table: neither the row nor the change is private.
        const open = await newForm();
        await open.send(alice, { wish: "Tea" }, { tablePublic: true });
        const [shown] = await rowsOf(open.storeId);
        assert.deepEqual(
          [shown.private_answer, shown.created_by],
          [false, alice.id],
        );
        assert.equal((await logOf(open.storeId))[0].actor, alice.id);
        assert.equal("@private" in (await logOf(open.storeId))[0].after, false);
      },
    );

    await t.test(
      "one answer a person, also when two are sent at the same moment",
      async () => {
        const form = await newForm();
        await form.send(alice, { wish: "first" });
        await assert.rejects(
          form.send(alice, { wish: "again" }),
          says("already-answered"),
        );
        await form.send(bob, { wish: "his own" });
        let c = await countsHold(form.storeId);
        assert.deepEqual([c.n, c.seq], [2, 2]);

        // The second statement starts before the first commits, and waits for it.
        const race = await newForm();
        const lost = await whileHeld(
          (client) => race.send(alice, { wish: "one" }, {}, client),
          () => race.send(alice, { wish: "two" }),
        );
        assert.ok(says("already-answered")(lost.error));
        c = await countsHold(race.storeId);
        assert.deepEqual([c.n, c.seq], [1, 1]);
        assert.equal((await rowsOf(race.storeId))[0].cells.wish, "one");
        assert.equal((await entriesOf(race.storeId)).length, 1);

        const several = await newForm({ once: false });
        await several.send(alice, { wish: "one" });
        await several.send(alice, { wish: "two" });
        assert.deepEqual(
          (await several.own(alice)).map((a) => a.answers.wish),
          ["two", "one"],
        );
        // The form takes one answer from now on; the ones there are count.
        several.published.form.once = true;
        await assert.rejects(
          several.send(alice, { wish: "three" }),
          says("already-answered"),
        );

        // Switched on between two sends at the same moment: the first one's
        // entry is not in the unique index, so the store's lock, which every
        // caller takes first, is what makes the second see it.
        const switched = await newForm({ once: false });
        const sendLocked = async (tx, wish, once) => {
          await lockAnswerStore(tx, { storeId: switched.storeId });
          const { published } = switched;
          return switched.send(
            alice,
            { wish },
            { published: { ...published, form: { ...published.form, once } } },
            tx,
          );
        };
        const after = await whileHeld(
          (client) => sendLocked(client, "one", false),
          () => inTx((tx) => sendLocked(tx, "two", true)),
        );
        assert.ok(says("already-answered")(after.error));
        assert.deepEqual(
          (await rowsOf(switched.storeId)).map((row) => row.cells.wish),
          ["one"],
        );
        assert.deepEqual(
          (await entriesOf(switched.storeId)).map((e) => e.once),
          [false],
        );
        await countsHold(switched.storeId);
      },
    );

    await t.test(
      "a row's limits hold for an answer, and a refused one leaves nothing",
      async () => {
        const form = await newForm();
        await form.send(alice, { wish: "a" });
        await assert.rejects(
          form.send(
            bob,
            { wish: "b" },
            { limits: { ...TABLE_LIMIT_DEFAULTS, rowsPerTable: 1 } },
          ),
          says("capacity-exceeded"),
        );
        const c = await countsHold(form.storeId);
        assert.equal(c.n, 1);
        assert.equal((await entriesOf(form.storeId)).length, 1);
        await form.send(bob, { wish: "b" });
      },
    );

    await t.test(
      "only the own answer of this form changes, and only while it is open",
      async () => {
        const form = await newForm();
        const other = await newForm();
        const mine = (await form.send(alice, { wish: "a", size: "S" })).answer
          .id;
        const his = (await form.send(bob, { wish: "b" })).answer.id;
        const elsewhere = (await other.send(alice, { wish: "c" })).answer.id;
        const [plain] = (
          await addRows(pool, {
            storeId: form.storeId,
            guard: await guard(alice),
            columns: PLAIN,
            via: "browser",
            rows: [{ cells: { wish: "a row of the table" } }],
          })
        ).rows;
        const before = await rowsOf(form.storeId);
        for (const id of [his, elsewhere, plain.id, randomUUID()])
          await assert.rejects(
            form.change(alice, id, { wish: "x" }),
            says("not-own-answer"),
          );
        for (const more of [
          { published: { ...form.published, closed: true } },
          {
            published: {
              ...form.published,
              form: { ...form.published.form, closes: "2027-01-14" },
            },
          },
        ])
          await assert.rejects(
            form.change(alice, mine, { wish: "x" }, more),
            says("form-closed"),
          );
        assert.deepEqual(await rowsOf(form.storeId), before);

        await form.change(alice, mine, { wish: "better" });
        const row = (await rowsOf(form.storeId)).find((r) => r.id === mine);
        assert.deepEqual(row.cells, { wish: "better", status: "Open" });
        assert.deepEqual([row.version, row.private_answer], [2, true]);
        const last = (await logOf(form.storeId)).at(-1);
        assert.deepEqual(
          [last.via, last.before, last.after],
          [
            "form",
            { wish: "a", size: "S", "@private": true, "@person": {} },
            { wish: "better", size: null, "@private": true, "@person": {} },
          ],
        );
        await countsHold(form.storeId);
        // Read back, also when closed: the questions, nothing the table adds.
        const closed = { published: { ...form.published, closed: true } };
        const read = await form.own(alice, closed);
        assert.deepEqual(
          read.map((a) => [Object.keys(a), a.id, a.answers]),
          [
            [
              ["id", "at", "answers"],
              mine,
              {
                wish: "better",
                size: null,
                veg: null,
                firm: null,
                place: null,
              },
            ],
          ],
        );
        assert.deepEqual(await form.own(owner), []);
      },
    );

    await t.test(
      "a deleted private answer never comes back through a restore",
      async () => {
        const form = await newForm();
        const gone = (await form.send(alice, { wish: "a" })).answer.id;
        const seen = (
          await form.send(bob, { wish: "b" }, { tablePublic: true })
        ).answer.id;
        await form.change(alice, gone, { wish: "a2" });
        await deleteRows(pool, {
          storeId: form.storeId,
          guard: await guard(owner),
          rows: [{ id: gone }, { id: seen }],
          via: "browser",
          answers: answersIn(pool, form.storeId),
        });
        const log = await logOf(form.storeId);
        for (const change of log.filter((c) => c.row_id === gone))
          for (const side of [change.before, change.after])
            if (side)
              assert.equal(side["@private"], true, `change ${change.seq}`);
        const current = new Map();
        const ids = [gone, seen];
        let addedBack = 0;
        for (let seq = 0; seq < log.length; seq++) {
          const since = log.filter((c) => c.seq > seq).reverse();
          const plan = restorePlan({
            ids,
            current,
            then: rowsThen(since, current),
            keys: TABLE.columns.map((c) => c.key),
            privateIds: privateRows(since),
          });
          assert.doesNotMatch(
            JSON.stringify(plan),
            new RegExp(gone),
            `to change ${seq}`,
          );
          addedBack += plan.add.length;
        }
        // The public one does, so the walk above looked at real states.
        assert.ok(addedBack > 0);
      },
    );

    await t.test(
      "an answer that is gone leaves the person free to answer again",
      async () => {
        const form = await newForm();
        const { storeId } = form;
        const first = (await form.send(alice, { wish: "1" })).answer.id;
        const his = (await form.send(bob, { wish: "stays" })).answer.id;
        await drop(storeId, first);
        // Its entry stays, marked, and counts for nothing.
        assert.deepEqual(
          (await entriesOf(storeId)).map((e) => [e.row_id, e.gone]),
          [
            [first, true],
            [his, false],
          ],
        );
        assert.deepEqual(await form.own(alice), []);
        await assert.rejects(
          form.change(alice, first, { wish: "x" }),
          says("not-own-answer"),
        );
        const second = (await form.send(alice, { wish: "2" })).answer.id;
        assert.equal(
          await erase(storeId, alice, [second]).then((r) => r.erased),
          1,
        );
        assert.equal((await entriesOf(storeId)).length, 2);
        // Undone: her answer again, and the one the form takes.
        await inTx((tx) => undelete(tx, storeId, first));
        const back = (await rowsOf(storeId)).find((r) => r.id === first);
        assert.deepEqual(
          [back.via_form, back.created_by],
          [form.published.formId, alice.id],
        );
        assert.deepEqual(
          (await form.own(alice)).map((a) => a.id),
          [first],
        );
        await assert.rejects(
          form.send(alice, { wish: "4" }),
          says("already-answered"),
        );
        await entriesHold();
      },
    );

    await t.test(
      "an undelete after a new answer succeeds, and both stay",
      async () => {
        const form = await newForm({ hideNames: true });
        const { storeId } = form;
        const old = (await form.send(alice, { wish: "old" })).answer.id;
        await drop(storeId, old);
        const now = (await form.send(alice, { wish: "new" })).answer.id;
        await inTx((tx) => undelete(tx, storeId, old));
        assert.deepEqual(
          (await entriesOf(storeId)).map((e) => [e.row_id, e.once, e.gone]),
          [
            [old, false, false],
            [now, true, false],
          ],
        );
        assert.equal((await form.own(alice)).length, 2);
        await assert.rejects(
          form.send(alice, { wish: "third" }),
          says("already-answered"),
        );
        // Deleted and brought back once more: still no clash.
        await drop(storeId, old, now);
        for (const id of [now, old])
          await inTx((tx) => undelete(tx, storeId, id));
        await entriesHold();
        await countsHold(storeId);
      },
    );

    await t.test(
      "an answer sent while the last one is being deleted waits and is taken",
      async () => {
        const form = await newForm();
        const { storeId } = form;
        const first = (await form.send(alice, { wish: "1" })).answer.id;
        const g = await guard(owner);
        const sent = await whileHeld(
          (client) =>
            deleteRows(client, {
              storeId,
              guard: g,
              rows: [{ id: first }],
              via: "browser",
              answers: answersIn(client, storeId),
            }),
          () =>
            inTx(async (tx) => {
              await lockAnswerStore(tx, { storeId });
              return form.send(alice, { wish: "2" }, {}, tx);
            }),
        );
        assert.equal(sent.error, undefined, String(sent.error?.stack));
        assert.deepEqual(
          (await rowsOf(storeId)).map((r) => r.cells.wish),
          ["2"],
        );
        await entriesHold();
      },
    );

    await t.test(
      "a delete that comes while an answer is being sent waits, and both hold",
      async () => {
        const form = await newForm();
        const { storeId } = form;
        const first = (await form.send(alice, { wish: "1" })).answer.id;
        const dropped = await whileHeld(
          (client) => form.send(bob, { wish: "2" }, {}, client),
          () => drop(storeId, first),
        );
        assert.equal(dropped.error, undefined, String(dropped.error?.stack));
        assert.equal(dropped.value.deleted, 1);
        assert.deepEqual(
          (await rowsOf(storeId)).map((r) => r.cells.wish),
          ["2"],
        );
        assert.deepEqual(
          (await entriesOf(storeId)).map((e) => [e.row_id === first, e.gone]),
          [
            [true, true],
            [false, false],
          ],
        );
        await entriesHold();
        await countsHold(storeId);
      },
    );

    // The store wraps whatever its transaction throws: without rowsCause a
    // refusal would reach the caller as "store unavailable".
    await t.test(
      "a refusal through the real store keeps its own code once unwrapped, and leaves nothing behind",
      async () => {
        const store = createPostgresStore({
          connectionString: scratch.url,
          ssl: false,
        });
        try {
          const form = await newForm();
          const send = (answers) =>
            store.transaction((tx) => form.send(alice, answers, {}, tx));
          await send({ wish: "1" });
          for (const [answers, code] of [
            [{ wish: "2" }, "already-answered"],
            [{ wish: null }, "invalid-input"],
          ])
            await assert.rejects(send(answers), (error) => {
              assert.ok(error instanceof StoreError, String(error?.stack));
              assert.equal(error.code, "store-unavailable");
              const cause = rowsCause(error);
              assert.ok(cause instanceof TableRowsError, String(cause?.stack));
              assert.equal(cause.code, code);
              return true;
            });
          assert.deepEqual(
            (await rowsOf(form.storeId)).map((r) => r.cells.wish),
            ["1"],
          );
          await entriesHold();
          await countsHold(form.storeId);
        } finally {
          await store.close();
        }
      },
    );

    await t.test(
      "an erase reaches a deleted answer's text, visible name or hidden, and no undelete brings it back",
      async () => {
        for (const hideNames of [false, true]) {
          const form = await newForm({ hideNames });
          const { storeId } = form;
          const mine = (await form.send(alice, { wish: "mine" })).answer.id;
          const his = (await form.send(bob, { wish: "his" })).answer.id;
          await drop(storeId, mine, his);
          const mineOnly = (stores) =>
            stores
              .filter((s) => s.storeId === storeId)
              .map((s) => [s.answers, s.deleted]);
          const asked = { tenantId, subjectId: alice.id };
          assert.deepEqual(mineOnly(await answerStores(pool, asked)), []);
          assert.deepEqual(
            mineOnly(await answerStores(pool, { ...asked, deleted: true })),
            [[0, 1]],
          );
          assert.deepEqual(
            await answerIds(pool, {
              storeIds: [storeId],
              subjectId: alice.id,
              limit: 5,
            }),
            [{ storeId, rowId: mine }],
          );
          const page = await answerPage(pool, {
            storeIds: [storeId],
            subjectId: alice.id,
            limit: 5,
          });
          assert.deepEqual(page.rows, []);
          await assert.rejects(erase(storeId, alice, [mine, his]), {
            code: "not-own-answer",
          });
          assert.deepEqual(await erase(storeId, alice, [mine]), { erased: 1 });
          assert.deepEqual(
            (await logOf(storeId)).filter((c) => c.row_id === mine),
            [],
          );
          await assert.rejects(
            inTx((tx) => undelete(tx, storeId, mine)),
            /nothing to undelete/,
          );
          // The other person's is untouched.
          await inTx((tx) => undelete(tx, storeId, his));
          assert.deepEqual(
            (await rowsOf(storeId)).map((r) => r.id),
            [his],
          );
          await entriesHold();
        }
      },
    );

    await t.test(
      "an erase and an undelete at the same moment: erased, in either order",
      async () => {
        for (const eraseFirst of [true, false]) {
          const form = await newForm({ hideNames: true });
          const { storeId } = form;
          const id = (await form.send(alice, { wish: "a" })).answer.id;
          await drop(storeId, id);
          const erasing = (db) => erase(storeId, alice, [id], db);
          const reviving = (db) => undelete(db, storeId, id);
          const [first, second] = eraseFirst
            ? [erasing, reviving]
            : [reviving, erasing];
          const waited = await whileHeld(first, () => inTx(second));
          if (eraseFirst)
            assert.match(waited.error.message, /nothing to undelete/);
          else assert.deepEqual(waited, { value: { erased: 1 } });
          assert.deepEqual(await rowsOf(storeId), []);
          assert.deepEqual(await logOf(storeId), []);
          assert.deepEqual(await entriesOf(storeId), []);
          await assert.rejects(
            inTx((tx) => undelete(tx, storeId, id)),
            /nothing to undelete/,
          );
        }
        await entriesHold();
      },
    );

    await t.test(
      "the clean-up takes an entry with its last change, and never one of a living answer",
      async () => {
        const form = await newForm({ hideNames: true });
        const { storeId } = form;
        const gone = (await form.send(alice, { wish: "gone" })).answer.id;
        const kept = (await form.send(bob, { wish: "kept" })).answer.id;
        await drop(storeId, gone);
        await age(storeId);
        // One change at a time: the entry stays until the last one goes.
        assert.equal(await prune(pool, 1), 1);
        await entriesHold();
        // Pruning first: the undelete waits and finds nothing.
        const late = await whileHeld(
          (client) => prune(client),
          () => inTx((tx) => undelete(tx, storeId, gone)),
        );
        assert.match(late.error.message, /nothing to undelete/);
        assert.deepEqual(
          (await entriesOf(storeId)).map((e) => [e.row_id, e.gone]),
          [[kept, false]],
        );
        await entriesHold();

        // The undelete first: pruning passes over the table, and the next
        // run takes the old changes but not the living answer's entry.
        const again = await newForm();
        const id = (await again.send(alice, { wish: "a" })).answer.id;
        await drop(again.storeId, id);
        await age(again.storeId);
        await inTx(async (tx) => {
          await undelete(tx, again.storeId, id);
          assert.equal(await prune(), 0);
        });
        assert.equal(await prune(), 2);
        assert.deepEqual(
          (await entriesOf(again.storeId)).map((e) => [e.row_id, e.gone]),
          [[id, false]],
        );
        await entriesHold();
      },
    );

    await t.test(
      "an answer an older release brought back is found by its person's erase, before and after the clean-up",
      async () => {
        // Deleted, brought back without its form; then the older changes go.
        const brought = async (pruned) => {
          const form = await newForm();
          const { storeId } = form;
          const id = (await form.send(alice, { wish: "a" })).answer.id;
          await drop(storeId, id);
          await age(storeId);
          await oldUndelete(storeId, id, alice);
          assert.deepEqual(
            (await entriesOf(storeId)).map((e) => e.gone),
            [true],
          );
          if (pruned) {
            assert.equal(await prune(), 2);
            assert.deepEqual(
              (await entriesOf(storeId)).map((e) => [e.gone, e.once]),
              [[false, false]],
            );
            // Its own add goes too, a long time after: no history is left.
            await age(storeId);
            assert.equal(await prune(), 1);
            assert.equal((await entriesOf(storeId)).length, 1);
            await entriesHold();
          }
          return { form, storeId, id };
        };
        for (const pruned of [false, true]) {
          const { storeId, id } = await brought(pruned);
          assert.deepEqual(await erase(storeId, alice, [id]), { erased: 1 });
          assert.deepEqual(await rowsOf(storeId), []);
          assert.deepEqual(await entriesOf(storeId), []);
        }
        // Deleted again: marked, though the row names no form, until its
        // changes go.
        for (const pruned of [false, true]) {
          const { storeId, id } = await brought(pruned);
          await drop(storeId, id);
          assert.deepEqual(
            (await entriesOf(storeId)).map((e) => e.gone),
            [true],
          );
          await entriesHold();
          await age(storeId);
          await prune();
          assert.deepEqual(await entriesOf(storeId), []);
        }
        // Removed for good, with history and without any.
        for (const pruned of [false, true]) {
          const { storeId } = await brought(pruned);
          await purgeTable(await documentOf(storeId));
          assert.deepEqual(await entriesOf(storeId), []);
        }
        await entriesHold();
      },
    );

    await t.test(
      "an answer without an entry, from an older dump, gets a marked one with its delete",
      async () => {
        const form = await newForm();
        const hidden = await newForm({ hideNames: true });
        const id = (await form.send(alice, { wish: "a" })).answer.id;
        const nobody = (await hidden.send(alice, { wish: "b" })).answer.id;
        await pool.query("DELETE FROM form_answers WHERE store_id = ANY($1)", [
          [form.storeId, hidden.storeId],
        ]);
        await drop(form.storeId, id);
        await drop(hidden.storeId, nobody);
        assert.deepEqual(await entriesOf(form.storeId), [
          {
            row_id: id,
            form_id: form.published.formId,
            respondent: alice.id,
            once: false,
            gone: true,
          },
        ]);
        // The form is nobody: whose this was is not made up.
        assert.deepEqual(await entriesOf(hidden.storeId), []);
        assert.deepEqual(await erase(form.storeId, alice, [id]), { erased: 1 });
        await entriesHold();
      },
    );

    await t.test(
      "receipts applied again after a restore take the entries along",
      async () => {
        const form = await newForm({ once: false });
        const { storeId } = form;
        const ids = [];
        for (const wish of ["living", "deleted"])
          ids.push((await form.send(alice, { wish })).answer.id);
        await drop(storeId, ids[1]);
        const tables = ["table_rows", "table_row_changes", "form_answers"];
        const saved = {};
        for (const table of tables)
          saved[table] = await all(
            `SELECT to_jsonb(x)::text AS row FROM ${table} x WHERE store_id=$1`,
            [storeId],
          );
        const counters =
          "SELECT row_count, bytes FROM table_stores WHERE id=$1";
        const [before] = await all(counters, [storeId]);
        assert.deepEqual(await erase(storeId, alice, ids), { erased: 2 });
        // The restore brings all of it back, the mark included.
        await silently(async (tx) => {
          for (const table of tables)
            for (const { row } of saved[table])
              await tx.query(
                `INSERT INTO ${table} SELECT * FROM jsonb_populate_record(NULL::${table}, $1::jsonb)`,
                [row],
              );
          await tx.query(
            "UPDATE table_stores SET row_count=$2, bytes=$3 WHERE id=$1",
            [storeId, before.row_count, before.bytes],
          );
        });
        assert.deepEqual(
          (await entriesOf(storeId)).map((e) => e.gone),
          [false, true],
        );
        await pool.query("SELECT public.reapply_table_erasures($1::uuid)", [
          tenantId,
        ]);
        assert.deepEqual(await rowsOf(storeId), []);
        assert.deepEqual(await logOf(storeId), []);
        assert.deepEqual(await entriesOf(storeId), []);
        await entriesHold();
      },
    );

    await t.test(
      "an answer sent by a clock that was ahead can be deleted; its mark is never earlier than its time",
      async () => {
        const form = await newForm({ once: false });
        const { storeId } = form;
        const ids = [];
        for (const wish of ["with an entry", "without one"])
          ids.push((await form.send(alice, { wish })).answer.id);
        // As a restore onto a machine whose clock is behind leaves them; the second came from a
        // dump from before entries.
        await silently(async (tx) => {
          await tx.query(
            "UPDATE form_answers SET at=at + interval '1 day' WHERE store_id=$1 AND row_id=$2",
            [storeId, ids[0]],
          );
          await tx.query(
            "DELETE FROM form_answers WHERE store_id=$1 AND row_id=$2",
            [storeId, ids[1]],
          );
          await tx.query(
            "UPDATE table_rows SET created_at=created_at + interval '1 day' WHERE store_id=$1 AND id=$2",
            [storeId, ids[1]],
          );
        });
        await drop(storeId, ...ids);
        assert.deepEqual(
          await all(
            "SELECT row_id, gone_at = at AS same, at > clock_timestamp() AS ahead FROM form_answers WHERE store_id=$1 ORDER BY row_id",
            [storeId],
          ),
          [...ids]
            .sort()
            .map((row_id) => ({ row_id, same: true, ahead: true })),
        );
        await entriesHold();
        // The check itself.
        await assert.rejects(
          pool.query(
            "UPDATE form_answers SET gone_at=at - interval '1 microsecond' WHERE store_id=$1",
            [storeId],
          ),
          (e) =>
            e.code === "23514" &&
            e.constraint === "form_answers_gone_after_sent",
        );
      },
    );

    await t.test(
      "the Trash purge of a table takes its answers' entries along",
      async () => {
        const form = await newForm();
        const kept = await newForm();
        const gone = (await form.send(alice, { wish: "a", firm: "Acme" }))
          .answer.id;
        await form.send(bob, { wish: "b" });
        await drop(form.storeId, gone);
        await kept.send(alice, { wish: "c" });
        await purgeTable(await documentOf(form.storeId));
        assert.deepEqual(await rowsOf(form.storeId), []);
        assert.deepEqual(await entriesOf(form.storeId), []);
        assert.equal((await entriesOf(kept.storeId)).length, 1);
        await entriesHold();
      },
    );

    await t.test(
      "names: linked when known, words either way, never told",
      async () => {
        const form = await newForm({ once: false });
        const cellsAfter = async (answers) => {
          const out = await form.send(alice, answers);
          assert.deepEqual(Object.keys(out.answer), ["id"]);
          return (await rowsOf(form.storeId)).find(
            (r) => r.id === out.answer.id,
          ).cells;
        };
        assert.deepEqual(
          (await cellsAfter({ wish: "a", firm: "acme " })).firm,
          [{ id: acme, t: "acme " }],
        );
        assert.deepEqual((await cellsAfter({ wish: "b", firm: "Twin" })).firm, [
          { t: "Twin" },
        ]);
        assert.deepEqual(
          (await cellsAfter({ wish: "c", firm: "Nobody" })).firm,
          [{ t: "Nobody" }],
        );
        assert.deepEqual(
          (await cellsAfter({ wish: "d", place: "Hall" })).place,
          [{ id: hall, t: "Hall" }],
        );
        await deleteRows(pool, {
          storeId: firms,
          guard: await guard(owner),
          rows: [{ id: shed }],
          via: "browser",
        });
        assert.deepEqual(
          (await cellsAfter({ wish: "e", place: "Shed" })).place,
          [{ t: "Shed" }],
        );
        const linked = await all(
          "SELECT column_key, target_row_id FROM table_links WHERE store_id=$1 ORDER BY column_key",
          [form.storeId],
        );
        assert.deepEqual(linked, [
          { column_key: "firm", target_row_id: acme },
          { column_key: "place", target_row_id: hall },
        ]);
        const read = await form.own(alice);
        assert.deepEqual(
          read.map((a) => a.answers.firm ?? a.answers.place),
          [["Shed"], ["Hall"], ["Nobody"], ["Twin"], ["acme "]],
        );
        // Row ids of the other table are nowhere in the raw answer.
        assert.doesNotMatch(
          JSON.stringify(read),
          new RegExp(`${acme}|${hall}|${shed}`),
        );

        // The limit of a row falls at the same length for a known name and an unknown one.
        const longest = async (firm) => {
          const limits = { ...TABLE_LIMIT_DEFAULTS, bytesPerRow: 300 };
          for (let n = 300; n > 0; n--) {
            const sent = await form
              .send(alice, { wish: "x".repeat(n), firm }, { limits })
              .then(
                () => true,
                (error) => (assert.ok(error instanceof TableRowsError), false),
              );
            if (sent) return n;
          }
          return 0;
        };
        const n = await longest("Acme");
        assert.ok(n > 0);
        assert.equal(await longest("Akme"), n);
      },
    );

    await t.test(
      "totals: hidden names from the fifth person, or after closing",
      async () => {
        const form = await newForm({
          after: "totals",
          hideNames: true,
          once: false,
        });
        await form.send(alice, { wish: "a", size: "S", veg: true });
        for (const person of [bob, others[0]])
          await form.send(person, { wish: "a", size: "M" });
        // Several of one person count as one person.
        await form.send(alice, { wish: "a", size: "S" });
        await form.send(others[1], { wish: "a" });
        assert.deepEqual(await form.totals(alice), { totals: null });
        const closed = { published: { ...form.published, closed: true } };
        const four = {
          totals: [
            {
              key: "size",
              counts: [
                { value: "S", count: 2 },
                { value: "M", count: 2 },
              ],
            },
            {
              key: "veg",
              counts: [
                { value: true, count: 1 },
                { value: false, count: 0 },
              ],
            },
          ],
        };
        assert.deepEqual(await form.totals(alice, closed), four);
        const fifth = (await form.send(others[2], { wish: "a", veg: false }))
          .answer.id;
        four.totals[1].counts[1].count = 1;
        assert.deepEqual(await form.totals(alice), four);
        // Nobody who has not answered, closed or not.
        for (const more of [{}, closed])
          assert.deepEqual(await form.totals(owner, more), { totals: null });
        // An answer deleted takes its count along, and the rule with it.
        await deleteRows(pool, {
          storeId: form.storeId,
          guard: await guard(owner),
          rows: [{ id: fifth }],
          via: "browser",
          answers: answersIn(pool, form.storeId),
        });
        assert.deepEqual(await form.totals(alice), { totals: null });
      },
    );

    /** How often a person's id stands anywhere in a store's rows, changes and entries. */
    const traces = async (store, person) => {
      const count = async (table) =>
        (
          await all(
            `SELECT count(*)::int AS n FROM ${table} x WHERE x.store_id=$1 AND strpos(row_to_json(x)::text, $2) > 0`,
            [store, person.id],
          )
        )[0].n;
      return [
        await count("table_rows"),
        await count("table_row_changes"),
        await count("form_answers"),
      ];
    };

    await t.test(
      "a hidden name stands in form_answers alone, whatever becomes of the answer",
      async () => {
        const form = await newForm({ hideNames: true });
        const { formId } = form.published;
        const mine = (
          await form.send(alice, { wish: "a" }, { tablePublic: true })
        ).answer.id;
        assert.deepEqual(await traces(form.storeId, alice), [0, 0, 1]);

        // Hers to read and to change, nobody else's.
        await form.change(alice, mine, { wish: "b" });
        assert.deepEqual(await traces(form.storeId, alice), [0, 0, 1]);
        assert.deepEqual(
          (await form.own(alice)).map((a) => [a.id, a.answers.wish]),
          [[mine, "b"]],
        );
        assert.deepEqual(await form.own(bob), []);
        await assert.rejects(
          form.change(bob, mine, { wish: "x" }),
          says("not-own-answer"),
        );
        await assert.rejects(
          form.send(alice, { wish: "again" }, { tablePublic: true }),
          says("already-answered"),
        );

        // In the table nobody changes their own hidden answer, limited to their own rows or not:
        // the change would name them there. It is refused, nothing is written, and "My answers"
        // (`form.change`) is the way.
        const own = async (person, more) => ({
          storeId: form.storeId,
          guard: await guard(person),
          via: "browser",
          ownOnly: true,
          ...more,
        });
        const set = {
          columns: PLAIN,
          rows: [{ id: mine, version: 2, cells: { wish: "c" } }],
        };
        await assert.rejects(setRows(pool, await own(bob, set)), {
          code: "not-own-row",
        });
        const refused = { code: "own-hidden-answer" };
        await assert.rejects(setRows(pool, await own(alice, set)), refused);
        await assert.rejects(
          setRows(pool, { ...(await own(alice, set)), ownOnly: false }),
          refused,
        );
        assert.deepEqual(
          (await form.own(alice)).map((a) => [a.id, a.answers.wish]),
          [[mine, "b"]],
        );
        await form.change(alice, mine, { wish: "c" });
        assert.deepEqual(await traces(form.storeId, alice), [0, 0, 1]);
        const gone = { rows: [{ id: mine }] };
        await assert.rejects(deleteRows(pool, await own(bob, gone)), {
          code: "not-own-row",
        });
        await assert.rejects(deleteRows(pool, await own(alice, gone)), refused);
        assert.equal((await rowsOf(form.storeId)).length, 1);
        const byEditor = async () =>
          deleteRows(pool, {
            storeId: form.storeId,
            guard: await guard(owner),
            rows: gone.rows,
            via: "browser",
          });
        await byEditor();
        // The entry stays, marked; the log names the form, and who edits the table for their part.
        assert.deepEqual(await traces(form.storeId, alice), [0, 0, 1]);
        const log = await logOf(form.storeId);
        assert.deepEqual(
          log.map((c) => c.actor),
          [formId, formId, formId, owner.id],
        );
        assert.equal(log.at(-1).before["@by"], formId);
        // Brought back, by whoever: the form's answer, and still no name.
        await inTx((tx) => undelete(tx, form.storeId, mine));
        const [back] = await rowsOf(form.storeId);
        assert.deepEqual([back.created_by, back.via_form], [formId, formId]);
        assert.deepEqual(await traces(form.storeId, alice), [0, 0, 1]);
        assert.equal((await form.own(alice)).length, 1);
        // Not by its own person: that would name them as well.
        await byEditor();
        await assert.rejects(
          restoreRows(
            pool,
            await own(alice, {
              columns: PLAIN,
              rows: [
                {
                  id: mine,
                  position: "1",
                  cells: { wish: "c" },
                  createdBy: null,
                },
              ],
            }),
          ),
          refused,
        );
        assert.deepEqual(await rowsOf(form.storeId), []);
        assert.deepEqual(await traces(form.storeId, alice), [0, 0, 1]);
        await inTx((tx) => undelete(tx, form.storeId, mine));
        assert.deepEqual(await traces(form.storeId, alice), [0, 0, 1]);
        assert.deepEqual(
          (await rowsOf(form.storeId)).map((r) => r.created_by),
          [formId],
        );
        await countsHold(form.storeId);
      },
    );

    await t.test(
      "a Person column that becomes text names nobody in a hidden answer",
      async () => {
        const hidden = await newForm({ hideNames: true, once: false });
        const { id } = (
          await hidden.send(alice, { wish: "a" }, { tablePublic: true })
        ).answer;
        const convert = async (change) =>
          convertColumnCells(pool, {
            storeId: hidden.storeId,
            guard: await guard(owner),
            key: "who",
            via: "browser",
            ...change,
          });
        await setRows(pool, {
          storeId: hidden.storeId,
          guard: await guard(owner),
          columns: [{ key: "who", type: "person" }],
          via: "browser",
          rows: [{ id, version: 1, cells: { who: bob.id } }],
        });
        const { names } = await convert({ from: { people: true } });
        assert.equal(names, 0);
        assert.equal("who" in (await rowsOf(hidden.storeId))[0].cells, false);
        // The way back still knows the person, as the Person column showed them.
        await convert({ to: { people: true, back: true } });
        assert.equal((await rowsOf(hidden.storeId))[0].cells.who, bob.id);
        await countsHold(hidden.storeId);
      },
    );

    await t.test(
      "a person's answers and their erase hold the hidden ones too",
      async () => {
        const hidden = await newForm({ hideNames: true, once: false });
        const shown = await newForm();
        const mine = (await hidden.send(others[3], { wish: "a" })).answer.id;
        const two = (await hidden.send(others[3], { wish: "b" })).answer.id;
        const open = (await shown.send(others[3], { wish: "c" })).answer.id;
        const his = (await hidden.send(bob, { wish: "d" })).answer.id;
        const subjectId = others[3].id;
        const storeIds = [hidden.storeId, shown.storeId];
        const found = await answerStores(pool, { tenantId, subjectId });
        assert.deepEqual(
          new Map(found.map((s) => [s.storeId, s.answers])),
          new Map(
            [...storeIds].sort().map((s) => [s, s === hidden.storeId ? 2 : 1]),
          ),
        );
        const page = await answerPage(pool, { storeIds, subjectId, limit: 2 });
        const rest = await answerPage(pool, {
          storeIds,
          subjectId,
          limit: 2,
          after: page.next,
        });
        assert.deepEqual(
          [...page.rows, ...rest.rows].map((r) => r.rowId),
          [open, two, mine],
        );
        assert.equal(rest.next, null);
        assert.deepEqual(
          new Set(
            (await answerIds(pool, { storeIds, subjectId, limit: 9 })).map(
              (r) => r.rowId,
            ),
          ),
          new Set([mine, two, open]),
        );
        const erase = async (rows) => ({
          storeId: hidden.storeId,
          guard: await guard(owner),
          rows: rows.map((id) => ({ id })),
          answersOf: subjectId,
        });
        // One of somebody else among them: nothing goes.
        await assert.rejects(
          eraseRows(pool, { ...(await erase([mine, his])), enabled: true }),
          { code: "not-own-answer" },
        );
        assert.equal((await rowsOf(hidden.storeId)).length, 3);
        const both = await erase([mine, two]);
        assert.equal((await countErasure(pool, both)).rows, 2);
        assert.deepEqual(await eraseRows(pool, { ...both, enabled: true }), {
          erased: 2,
        });
        assert.deepEqual(
          (await rowsOf(hidden.storeId)).map((r) => r.id),
          [his],
        );
        assert.deepEqual(
          (await logOf(hidden.storeId)).map((c) => c.row_id),
          [his],
        );
        assert.deepEqual(await traces(hidden.storeId, others[3]), [0, 0, 0]);
        assert.deepEqual(
          (await answerStores(pool, { tenantId, subjectId })).map(
            (s) => s.storeId,
          ),
          [shown.storeId],
        );
      },
    );

    await t.test("a copy of the table holds nobody's answers", async () => {
      const form = await newForm({ once: false, hideNames: true });
      await form.send(alice, { wish: "public" }, { tablePublic: true });
      await form.send(alice, { wish: "private" });
      const to = await newStore();
      await inTx((tx) =>
        copyRows(tx, {
          fromStoreId: form.storeId,
          toStoreId: to,
          actorId: bob.id,
          via: "browser",
        }),
      );
      const rows = await rowsOf(to);
      assert.deepEqual(
        rows.map((r) => [r.cells.wish, r.created_by, r.via_form]),
        [["public", bob.id, null]],
      );
      assert.deepEqual(await entriesOf(to), []);
      assert.deepEqual(await form.own(alice, { storeId: to }), []);
      assert.deepEqual(await form.own(bob, { storeId: to }), []);
    });

    // The real approval step of table-publishing.mjs: its lock, its count of the
    // private answers and the store's move. Before it, a request needs services
    // and people of its own (managed-table-publishing.test.mjs), so what the
    // author answered is written here as that module keeps it.
    const publishing = createTablePublishing({
      tenantId,
      applyDefinition: async () => {},
      definitionOf: async () => null,
    });
    const approval = async (storeId) => {
      const draft = {
        id: await documentOf(storeId),
        kind: "table",
        title: "Wishes",
      };
      const createdId = docs.shift();
      const proposalId = randomUUID();
      await inTx(async (tx) => {
        await tx.query("SET LOCAL session_replication_role = replica");
        await tx.query(
          "INSERT INTO table_publication_answers(proposal_id, answers) VALUES ($1::uuid, $2::jsonb)",
          [proposalId, JSON.stringify({ rows: "move", sources: {} })],
        );
      });
      return {
        draft,
        createdId,
        run: (tx) => publishing.attach(tx, { proposalId, draft, createdId }),
      };
    };
    /** As the caller sends: the lock, then where the table is, then the answer. */
    const sendAfterLock = async (tx, form, person, draft) => {
      const { documentId } = await lockAnswerStore(tx, {
        storeId: form.storeId,
      });
      const tablePublic = documentId !== draft.id;
      await form.send(person, { wish: "a" }, { tablePublic }, tx);
      return tablePublic;
    };

    await t.test(
      "a publish at the same moment waits and finds the private answer",
      async () => {
        const form = await newForm();
        const { draft, run } = await approval(form.storeId);
        const publish = await whileHeld(
          (client) => lockAnswerStore(client, { storeId: form.storeId }),
          () => inTx(run),
          (client) => sendAfterLock(client, form, alice, draft),
        );
        assert.deepEqual(
          publish.error?.storyProblems?.map((problem) => problem.code),
          ["holds-private-answers"],
          String(publish.error?.stack),
        );
        assert.equal(await documentOf(form.storeId), draft.id);
        assert.equal((await rowsOf(form.storeId))[0].private_answer, true);
      },
    );

    await t.test(
      "an answer at the same moment as a publish waits and is public",
      async () => {
        const form = await newForm();
        const { draft, createdId, run } = await approval(form.storeId);
        const sent = await whileHeld(run, () =>
          inTx((tx) => sendAfterLock(tx, form, alice, draft)),
        );
        assert.deepEqual(sent, { value: true });
        assert.equal(await documentOf(form.storeId), createdId);
        assert.equal((await rowsOf(form.storeId))[0].private_answer, false);
      },
    );

    await t.test(
      "a form closed at the same moment takes no answer that waited",
      async () => {
        const form = await newForm();
        // Where the form keeps that it is closed is not built yet: a table of
        // the test stands for it, written under the lock and read after it.
        await pool.query("CREATE TABLE test_form_closed (form_id uuid)");
        const sent = await whileHeld(
          async (client) => {
            await lockAnswerStore(client, { storeId: form.storeId });
            await client.query("INSERT INTO test_form_closed VALUES ($1)", [
              form.published.formId,
            ]);
          },
          () =>
            inTx(async (tx) => {
              await lockAnswerStore(tx, { storeId: form.storeId });
              const { rowCount } = await tx.query(
                "SELECT 1 FROM test_form_closed WHERE form_id=$1",
                [form.published.formId],
              );
              return form.send(
                alice,
                { wish: "late" },
                { published: { ...form.published, closed: rowCount > 0 } },
                tx,
              );
            }),
        );
        assert.ok(says("form-closed")(sent.error));
        assert.deepEqual(await rowsOf(form.storeId), []);
        assert.deepEqual(await entriesOf(form.storeId), []);
        assert.equal((await countsHold(form.storeId)).seq, 0);
      },
    );

    await t.test(
      "a choice renamed at the table does not stop another change",
      async () => {
        const form = await newForm();
        const { id } = (await form.send(alice, { wish: "a", size: "M" }))
          .answer;
        const table = {
          columns: TABLE.columns.map((c) =>
            c.key === "size" ? { ...c, options: ["S", "Medium"] } : c,
          ),
        };
        const [{ answers }] = await form.own(alice, { table });
        assert.equal(answers.size, "M");
        await form.change(alice, id, { ...answers, wish: "b" }, { table });
        assert.deepEqual((await rowsOf(form.storeId))[0].cells, {
          wish: "b",
          size: "M",
          status: "Open",
        });
        assert.deepEqual((await logOf(form.storeId)).at(-1).after, {
          wish: "b",
          "@private": true,
          "@person": {},
        });
        await countsHold(form.storeId);
      },
    );

    // How long the triggers and the store locks take. Printed for the log of
    // the item; only the shape is checked, not the speed of this machine.
    await t.test("measured: deleting, pruning and purging", async (t2) => {
      const ms = (value) => `${Math.round(value * 10) / 10} ms`;
      /** `rows` rows in a store, answers or not, with `each` changes a row. */
      const fill = (store, { rows, each, form = null, old = false }) =>
        inTx(async (tx) => {
          await tx.query(
            `INSERT INTO table_rows(store_id, id, position, cells, created_by, updated_by, via_form)
             SELECT $1, gen_random_uuid(), n, '{"wish":"a"}', $3, $3, $4::uuid FROM generate_series(1, $2::int) n`,
            [store, rows, alice.id, form],
          );
          await tx.query(
            `INSERT INTO table_row_changes(store_id, seq, row_id, actor, via, before, after, at)
             SELECT $1, row_number() OVER (), r.id, $3, 'browser', NULL, '{"wish":"a"}', clock_timestamp() - make_interval(days => $4)
             FROM table_rows r CROSS JOIN generate_series(1, $2::int) WHERE r.store_id=$1`,
            [store, each, alice.id, old ? 100 : 0],
          );
          if (form)
            await tx.query(
              "INSERT INTO form_answers(store_id, row_id, form_id, respondent, once) SELECT store_id, id, via_form, created_by, false FROM table_rows WHERE store_id=$1",
              [store],
            );
          await tx.query(
            "UPDATE table_stores SET row_count=$2::int, change_seq=$2::int * $3::int, bytes=(SELECT sum(octet_length(cells::text)) FROM table_rows WHERE store_id=$1) WHERE id=$1",
            [store, rows, each],
          );
          await tx.query("ANALYZE table_rows, table_row_changes, form_answers");
        });

      for (const [name, form] of [
        ["answers", randomUUID()],
        ["ordinary rows", null],
      ]) {
        const store = await newStore();
        await fill(store, { rows: 500, each: 4, form });
        const client = await pool.connect();
        try {
          for (const on of [true, true, false]) {
            await client.query("BEGIN");
            if (!on)
              await client.query(
                "ALTER TABLE table_rows DISABLE TRIGGER keep_form_answers",
              );
            const { rows } = await client.query(
              "EXPLAIN (ANALYZE, FORMAT JSON) DELETE FROM table_rows WHERE store_id=$1",
              [store],
            );
            await client.query("ROLLBACK");
            const [plan] = rows[0]["QUERY PLAN"];
            const fired = plan.Triggers.filter(
              (trigger) => trigger["Trigger Name"] === "keep_form_answers",
            );
            // Once for the statement, not once a row.
            assert.deepEqual(
              fired.map((trigger) => trigger.Calls),
              on ? [1] : [],
            );
            t2.diagnostic(
              `delete of 500 ${name}, trigger ${on ? "on" : "off"}: ${ms(plan["Execution Time"])}, of it the trigger ${ms(fired[0]?.Time ?? 0)}`,
            );
          }
        } finally {
          client.release();
        }
        if (!form) continue;
        const ids = (await rowsOf(store)).map((row) => row.id);
        const started = performance.now();
        await drop(store, ...ids);
        t2.diagnostic(
          `the editor's delete of 500 ${name}, whole call: ${ms(performance.now() - started)}`,
        );
        assert.equal(
          (await entriesOf(store)).filter((e) => e.gone).length,
          500,
        );
      }

      // One full batch, over ten tables: how long their rows are held.
      const stores = [];
      for (let i = 0; i < 10; i++) {
        stores.push(await newStore());
        await fill(stores[i], {
          rows: 50,
          each: 2,
          form: randomUUID(),
          old: true,
        });
      }
      await inTx(async (tx) => {
        const started = performance.now();
        assert.equal(await prune(tx), 1000);
        t2.diagnostic(
          `one pruning batch, 1000 changes of 10 tables: they are held ${ms(performance.now() - started)}`,
        );
        const { rows } = await pool.query(
          "SELECT id FROM table_stores WHERE id = ANY($1) FOR NO KEY UPDATE SKIP LOCKED",
          [stores],
        );
        assert.equal(rows.length, 0);
      });

      const big = await newStore();
      await fill(big, { rows: 2000, each: 100, form: randomUUID() });
      const took = await purgeTable(await documentOf(big));
      t2.diagnostic(
        `the purge of a table with 2000 answers and 200000 changes: ${ms(took)}`,
      );
      assert.deepEqual(await entriesOf(big), []);
      await entriesHold();
    });
  } finally {
    await pool.end();
    await node.close();
    await scratch.drop();
  }
});
