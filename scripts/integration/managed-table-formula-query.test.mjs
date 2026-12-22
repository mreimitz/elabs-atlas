/**
 * DG-583: sorting, filtering, grouping and adding up by a formula column, over
 * HTTP, on its own database. The database works a formula out through its SQL
 * form (src/spec/formula/to-sql.mjs); a formula without one is worked out in
 * JavaScript up to 100,000 rows and refused beyond, with the column menu's
 * words. Sorting puts errors after values and empty values last, as Excel
 * does. TODAY is the day of the request (a seam here, far from the database's
 * own day, so CURRENT_DATE would give other answers). A text formula sorted by
 * the database and one sorted from JavaScript values order as stored text
 * does. A formula reading a table its reader may not open is never sorted,
 * filtered, grouped or added up for that reader. Every rights rule reads the
 * raw server answer. Past 100,000 rows, a float overflow in an ALLROWS
 * formula's SQL answers #CALC! in its cells, never a failed page; only the
 * first page names `unsortableColumns`.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { call, templateWorld } from "./template-versions-fixture.mjs";
import { createTableRowServices } from "../../server/managed/table-row-services.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { dateToSerial } from "../../src/spec/formula/values.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

const WORDS = "Atlas can't sort a table this large by this column";

const suppliersText = `table: 1
title: Suppliers
one: supplier
columns:
  - { key: name, label: Name, type: text }
  - { key: rate, label: Rate, type: number }
views:
  - { id: all, name: All suppliers, kind: grid }
`;

const workText = (suppliers) => `table: 1
title: Work
one: job
columns:
  - { key: no, label: Job, type: text }
  - { key: name, label: Name, type: text }
  - { key: lname, label: Lower name, type: text }
  - { key: rate, label: Rate, type: number }
  - { key: days, label: Days, type: number }
  - { key: due, label: Due, type: date }
  - { key: sup, label: Suppliers, type: link, table: ws/${suppliers}, many: true }
  - { key: srate, label: Supplier rate, type: lookup, via: sup, column: rate }
  - { key: price, label: Price, type: formula, formula: "{rate} * {days}" }
  - key: per
    label: Per day
    type: formula
    formula: 'IF(ISBLANK({rate}), "", {rate} / {days})'
  - { key: root, label: Root, type: formula, formula: 'IF(ISBLANK({rate}), "", SQRT({rate} - 5))' }
  - { key: soon, label: Soon, type: formula, formula: 'IF({due} < TODAY() + 7, "Soon", "")' }
  - { key: low, label: Low, type: formula, formula: "LOWER({name})" }
  - { key: lowjs, label: Low too, type: formula, formula: 'IFERROR(LOWER({name}), "")' }
  - { key: total, label: Total, type: formula, formula: "SUM({srate})" }
  - { key: cost, label: Cost, type: formula, formula: "{total} * 2" }
  - { key: share, label: Share, type: formula, formula: "{rate} / SUM(ALLROWS({rate}))" }
views:
  - { id: all, name: All jobs, kind: grid }
`;

/**
 * Every formula here has a SQL form; `hot`'s overflows a float on a table this
 * large (SQLSTATE 22003), so the read is made again with no formula worked out
 * in the database.
 */
const hugeText = `table: 1
title: Huge
one: job
columns:
  - { key: no, label: Job, type: text }
  - { key: rate, label: Rate, type: number }
  - { key: twice, label: Twice, type: formula, formula: "{rate} * 2" }
  - { key: share, label: Share, type: formula, formula: "{rate} / SUM(ALLROWS({rate}))" }
  - { key: hot, label: Hot, type: formula, formula: "SUM(ALLROWS({rate})) * 1e308" }
views:
  - { id: all, name: All jobs, kind: grid }
`;

/** The seam's day: far from the database's CURRENT_DATE. */
const TODAY = "2020-01-01";

test("DG-583 formula query: sort, filter, group and add up by a formula column", async (t) => {
  const w = await templateWorld(t, {
    seams: {
      createTableRowServices: (config) =>
        createTableRowServices({
          ...config,
          formulaToday: () => dateToSerial(TODAY),
        }),
    },
  });
  const { owner } = w;
  const eva = await w.employee("Eva");

  const table = async (title, text) => {
    const made = await w.store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId: w.brand.id,
        ownerId: owner.actor.id,
        title,
        kind: "table",
        visibility: "shared",
        revision: {
          sourceBytes: Buffer.from(text),
          actorId: owner.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
        },
        audit: {
          actorId: owner.actor.id,
          action: "table-formula-query.fixture",
          requestId: randomUUID(),
        },
      }),
    );
    const id = made.document?.id ?? made.id;
    assert.match(id, /^[0-9a-f-]{36}$/);
    return id;
  };
  /** A Reader of `documentId` through its own grant (DG-301), with no folder grant. */
  const assetReader = (documentId, who) =>
    w.store.transaction(
      async (tx) => {
        await tx.query(
          "INSERT INTO asset_grants (id,document_id,tenant_id,principal_type,object_id,role) VALUES ($1,$2,$3,'user',$4,'reader')",
          [randomUUID(), documentId, tenantId, who.actor.objectId],
        );
        await tx.query(
          "INSERT INTO asset_access (document_id,tenant_id,version) VALUES ($1,$2,2) ON CONFLICT (document_id) DO UPDATE SET version=asset_access.version+1, updated_at=clock_timestamp()",
          [documentId, tenantId],
        );
      },
      { policyMutation: true },
    );
  const path = (id, rest = "") => `/api/v1/tables/${id}/rows${rest}`;
  const send = (who, method, target, json) => {
    const payload = JSON.stringify(json);
    return call(w.port, target, {
      method,
      headers: w.headers(who, {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(payload)),
      }),
      body: payload,
    });
  };
  const add = async (who, id, rows) => {
    const res = await send(who, "POST", path(id), {
      rows: rows.map((cells) => ({ cells })),
    });
    assert.equal(res.status, 201, res.body);
    return res.json.rows.map((row) => row.id);
  };
  const page = (who, id, { sort, filter, limit, after } = {}) => {
    const q = new URLSearchParams();
    if (sort) q.set("sort", sort);
    if (filter) q.set("filter", JSON.stringify(filter));
    if (limit) q.set("limit", String(limit));
    if (after) q.set("after", after);
    return w.get(who, path(id, `?${q}`));
  };
  const query = (who, id, body) => send(who, "POST", path(id, "/query"), body);
  /** Every row's `no`, walking the cursor `limit` rows a page. */
  const walk = async (who, id, sort, limit = 2) => {
    const out = [];
    let after = null;
    do {
      const res = await page(who, id, { sort, limit, after });
      assert.equal(res.status, 200, res.body);
      out.push(...res.json.rows.map((row) => row.cells.no));
      after = res.json.nextCursor;
    } while (after);
    return out;
  };
  const storeOf = async (documentId) =>
    (
      await w.db.query("SELECT id FROM table_stores WHERE document_id=$1", [
        documentId,
      ])
    ).rows[0].id;

  const suppliers = await table("Suppliers", suppliersText);
  const work = await table("Work", workText(suppliers));
  const [north] = await add(owner, suppliers, [{ name: "North", rate: 1450 }]);
  // Names whose order differs between ICU's root collation and byte order.
  const rows = [
    { no: "J-1", rate: 10, days: 2, due: "2020-01-03", name: "Äpfel" },
    { no: "J-2", rate: 9, days: 3, due: "2021-06-01", name: "banana" },
    { no: "J-3", rate: 1, days: 0, due: "2019-12-30", name: "_under" },
    { no: "J-4", rate: 8, days: 1, due: "2020-01-07", name: "apple" },
    { no: "J-5", due: "2020-02-01", name: "Zebra" },
    { no: "J-6", rate: 4, days: 8, due: "2020-01-02", name: "éclair" },
    { no: "J-7", rate: 7, days: 1, due: "2022-01-01", name: "a b" },
  ].map((row) => ({ ...row, lname: row.name.toLowerCase() }));
  rows[0].sup = [{ id: north }];
  await add(owner, work, rows);
  await assetReader(work, eva);

  await t.test(
    "sorting by a formula: values, then errors, then empty values, in both directions",
    async () => {
      // per: 5, 3, #DIV/0!, 8, empty, 0.5, 7
      assert.deepEqual(await walk(owner, work, "per"), [
        "J-6",
        "J-2",
        "J-1",
        "J-7",
        "J-4",
        "J-3",
        "J-5",
      ]);
      assert.deepEqual(await walk(owner, work, "-per"), [
        "J-4",
        "J-7",
        "J-1",
        "J-2",
        "J-6",
        "J-3",
        "J-5",
      ]);
      // price ({rate} * {days}): 20, 27, 0, 8, 0, 32, 7; equal values keep
      // their order by position in both directions.
      assert.deepEqual(await walk(owner, work, "-price", 3), [
        "J-6",
        "J-2",
        "J-1",
        "J-4",
        "J-7",
        "J-3",
        "J-5",
      ]);
    },
  );

  await t.test(
    "a formula without a SQL form sorts the same way, worked out in JavaScript",
    async () => {
      // root: SQRT(5)=2.236, 2, #NUM!, 1.732, empty, #NUM!, 1.414
      assert.deepEqual(await walk(owner, work, "root"), [
        "J-7",
        "J-4",
        "J-2",
        "J-1",
        "J-3",
        "J-6",
        "J-5",
      ]);
      assert.deepEqual(await walk(owner, work, "-root"), [
        "J-1",
        "J-2",
        "J-4",
        "J-7",
        "J-3",
        "J-6",
        "J-5",
      ]);
      const res = await page(owner, work, { limit: 1 });
      assert.deepEqual(res.json.unsortableColumns, []);
    },
  );

  await t.test(
    "a text formula orders as stored text, from SQL and from JavaScript alike",
    async () => {
      const stored = await walk(owner, work, "lname", 3);
      assert.deepEqual(await walk(owner, work, "low", 3), stored);
      assert.deepEqual(await walk(owner, work, "lowjs", 3), stored);
      assert.deepEqual(
        await walk(owner, work, "-low", 3),
        [...stored].reverse(),
      );
      assert.deepEqual(
        await walk(owner, work, "-lowjs", 3),
        [...stored].reverse(),
      );
    },
  );

  await t.test(
    "TODAY in the database is the request's day, bound, not CURRENT_DATE",
    async () => {
      const filter = [{ key: "soon", op: "is", value: "Soon" }];
      const res = await page(owner, work, { filter });
      assert.equal(res.status, 200, res.body);
      assert.deepEqual(res.json.rows.map((row) => row.cells.no).sort(), [
        "J-1",
        "J-3",
        "J-4",
        "J-6",
      ]);
      for (const row of res.json.rows) assert.equal(row.cells.soon, "Soon");
      const counted = await query(owner, work, { filter });
      assert.equal(counted.status, 200, counted.body);
      assert.equal(counted.json.count, 4);
      const empty = await query(owner, work, {
        filter: [{ key: "soon", op: "empty" }],
      });
      assert.equal(empty.json.count, 3);
    },
  );

  await t.test(
    "filtering, adding up and grouping by a formula in the database",
    async () => {
      const over = await query(owner, work, {
        filter: [{ key: "price", op: "gt", value: 10 }],
        sum: "price",
      });
      assert.equal(over.status, 200, over.body);
      assert.equal(over.json.count, 3);
      assert.deepEqual(over.json.sum, {
        column: "price",
        total: 79,
        n: 3,
        marked: 0,
      });
      // An error is skipped and counted, never a failure.
      const per = await query(owner, work, { sum: "per" });
      assert.equal(per.status, 200, per.body);
      assert.equal(per.json.sum.total, 23.5);
      assert.equal(per.json.sum.n, 5);
      assert.equal(per.json.sum.marked, 1);
      const grouped = await query(owner, work, {
        sum: "price",
        groupBy: "soon",
      });
      assert.equal(grouped.status, 200, grouped.body);
      assert.deepEqual(grouped.json.sum.groups, [
        { value: "Soon", total: 60, n: 4, marked: 0 },
        { value: null, total: 34, n: 3, marked: 0 },
      ]);
      // A text kind is not added up.
      const text = await query(owner, work, { sum: "soon" });
      assert.equal(text.status, 400, text.body);
    },
  );

  await t.test(
    "ALLROWS is worked out per read; a sort by it uses the whole table",
    async () => {
      // share = rate / 39
      const sorted = await walk(owner, work, "-share", 3);
      assert.deepEqual(sorted, [
        "J-1",
        "J-2",
        "J-4",
        "J-7",
        "J-6",
        "J-3",
        "J-5",
      ]);
      const res = await page(owner, work, {
        filter: [{ key: "share", op: "gt", value: 0.2 }],
      });
      assert.deepEqual(res.json.rows.map((row) => row.cells.no).sort(), [
        "J-1",
        "J-2",
        "J-4",
      ]);
    },
  );

  await t.test(
    "Eva, who may not open Suppliers, cannot sort, filter, group or add up by a formula reading it",
    async () => {
      const closed = await w.get(eva, path(suppliers));
      assert.equal(closed.status, 404, closed.body);
      for (const key of ["total", "cost"]) {
        const refusals = [
          await page(eva, work, { sort: key }),
          await page(eva, work, { sort: `-${key}` }),
          await page(eva, work, {
            filter: [{ key, op: "gt", value: 0 }],
          }),
          await query(eva, work, { sum: key }),
          await query(eva, work, { sum: "price", groupBy: key }),
          await query(eva, work, { filter: [{ key, op: "gt", value: 1000 }] }),
        ];
        for (const res of refusals) {
          assert.equal(res.status, 403, res.body);
          assert.equal(res.json.code, "hidden-source", res.body);
          assert.equal(res.json.key, key, res.body);
          assert.ok(!res.body.includes("1450"), res.body);
          assert.ok(!res.body.includes("2900"), res.body);
        }
      }
      // The owner reads Suppliers: the same sort works for them.
      assert.deepEqual((await walk(owner, work, "-total", 7))[0], "J-1");
      // What does not read Suppliers stays hers.
      const mine = await page(eva, work, { sort: "-price", limit: 1 });
      assert.equal(mine.status, 200, mine.body);
      assert.equal(mine.json.rows[0].cells.no, "J-6");
    },
  );

  await t.test(
    "hiddenColumns names the hidden formulas on an empty page too",
    async () => {
      const res = await page(eva, work, {
        filter: [{ key: "no", op: "is", value: "none" }],
      });
      assert.equal(res.status, 200, res.body);
      assert.equal(res.json.rows.length, 0);
      assert.ok(res.json.hiddenColumns.includes("total"), res.body);
      assert.ok(res.json.hiddenColumns.includes("cost"), res.body);
    },
  );

  await t.test(
    "past 100,000 rows: no sort without a SQL form, with the menu's words; SQL forms and ALLROWS still in the database",
    async () => {
      const big = await table("Big", workText(suppliers));
      await add(owner, big, [{ no: "B-0", rate: 2, days: 1, name: "first" }]);
      await w.db.query(
        `INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by)
         SELECT $1::uuid, gen_random_uuid(), 1000 + g,
                jsonb_build_object('no', 'B-' || g, 'rate', g % 50, 'days', 1), $2::uuid, $2::uuid
           FROM generate_series(1, 100000) AS g`,
        [await storeOf(big), owner.actor.id],
      );
      // As every real write does: the first page asks the counter, not the rows.
      await w.db.query(
        "UPDATE table_stores SET row_count = row_count + 100000 WHERE id = $1",
        [await storeOf(big)],
      );
      await w.db.query("ANALYZE table_rows");
      const first = await page(owner, big, { limit: 1 });
      assert.equal(first.status, 200, first.body);
      assert.ok(first.json.unsortableColumns.includes("root"), first.body);
      assert.ok(first.json.unsortableColumns.includes("lowjs"), first.body);
      assert.ok(!first.json.unsortableColumns.includes("price"), first.body);
      assert.ok(!first.json.unsortableColumns.includes("share"), first.body);
      // ALLROWS over 100,001 rows: the database works it out, no #CALC!.
      // rate g % 50 over g = 1..100,000 (2,000 rounds of 0..49), plus B-0's 2.
      const total = 2000 * 1225 + 2;
      const share = first.json.rows[0].cells.share;
      assert.equal(typeof share, "number", first.body);
      assert.ok(Math.abs(share - 2 / total) < 1e-12, first.body);
      for (const res of [
        await page(owner, big, { sort: "root" }),
        await page(owner, big, {
          filter: [{ key: "lowjs", op: "is", value: "x" }],
        }),
        await query(owner, big, { sum: "price", groupBy: "root" }),
      ]) {
        assert.equal(res.status, 422, res.body);
        assert.equal(res.json.code, "too-large-to-sort", res.body);
        assert.equal(res.json.error, WORDS, res.body);
      }
      const sorted = await page(owner, big, { sort: "-price", limit: 2 });
      assert.equal(sorted.status, 200, sorted.body);
      assert.deepEqual(
        sorted.json.rows.map((row) => row.cells.price),
        [49, 49],
      );
      // A later page leaves unsortableColumns out: it counts nothing.
      const later = await page(owner, big, {
        limit: 1,
        after: first.json.nextCursor,
      });
      assert.equal(later.status, 200, later.body);
      assert.equal(later.json.rows.length, 1, later.body);
      assert.ok(!("unsortableColumns" in later.json), later.body);

      // A float overflow in an ALLROWS formula's SQL past 100,000 rows: the
      // read made again works no formula out in the database, so every
      // ALLROWS cell answers #CALC!, and the page is answered.
      const huge = await table("Huge", hugeText);
      await add(owner, huge, [{ no: "H-0", rate: 3 }]);
      await w.db.query(
        `INSERT INTO table_rows (store_id, id, position, cells, created_by, updated_by)
         SELECT $1::uuid, gen_random_uuid(), position, cells, created_by, updated_by
           FROM table_rows WHERE store_id=$2::uuid AND position >= 1000`,
        [await storeOf(huge), await storeOf(big)],
      );
      await w.db.query("ANALYZE table_rows");
      const hot = await page(owner, huge, { limit: 2 });
      assert.equal(hot.status, 200, hot.body);
      // Each formula has a SQL form: #CALC! is the read made again.
      assert.deepEqual(hot.json.unsortableColumns, [], hot.body);
      assert.equal(hot.json.rows.length, 2, hot.body);
      for (const row of hot.json.rows) {
        assert.equal(row.cells.hot?.error, "#CALC!", hot.body);
        assert.equal(row.cells.share?.error, "#CALC!", hot.body);
        assert.equal(row.cells.twice, row.cells.rate * 2, hot.body);
      }
    },
  );
});
