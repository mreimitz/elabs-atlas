// DG-593: which rows the values of a chart's fixed copy were worked out with (`rowsBehind`), and
// that a delete empties those cells before the rows go. Against a database that only answers; the
// proof on PostgreSQL is scripts/integration/managed-table-fixed-copies.test.mjs.
import assert from "node:assert/strict";
import test from "node:test";
import { createTableGraph } from "../../server/managed/table-links.mjs";
import { createColumnWalk } from "../../server/managed/table-internal-columns.mjs";
import {
  countErasure,
  deleteRows,
  rowsNaming,
} from "../../server/managed/table-rows.mjs";
import { removeAll } from "../../server/managed/table-history.mjs";

const uuid = (kind, n) =>
  `${kind}${String(n).padStart(7, "0")}-0000-4000-8000-000000000000`;
const doc = (n) => uuid("d", n);
const store = (n) => uuid("5", n);
const row = (n) => uuid("a", n);
const [AREAS, FIRMS, JOBS, HOURS] = [1, 2, 3, 4];

const plain = (key, type = "text") => ({ key, label: key, type });
const link = (key, to, many = false) => ({
  key,
  label: key,
  type: "link",
  table: `ws/${doc(to)}`,
  ...(many ? { many } : {}),
});
const lookup = (key, via, column) => ({
  key,
  label: key,
  type: "lookup",
  via,
  column,
});
const formula = (key, written) => ({
  key,
  label: key,
  type: "formula",
  formula: written,
});
const total = (key, agg, column, where) => ({
  key,
  label: key,
  type: "rollup",
  table: `ws/${doc(HOURS)}`,
  link: "job",
  agg,
  ...(column ? { column } : {}),
  ...(where ? { where } : {}),
});

const COLUMNS = {
  [AREAS]: [plain("name")],
  // Without a plain column a firm's name is worked out, from its area's.
  [FIRMS]: [
    link("area", AREAS),
    lookup("areaname", "area", "name"),
    formula("called", '"Firm in " & {areaname}'),
    formula("rate", "5"),
  ],
  [JOBS]: [
    plain("no"),
    link("firm", FIRMS),
    link("firms", FIRMS, true),
    link("after", JOBS),
    lookup("rate", "firm", "rate"),
    lookup("area", "firm", "areaname"),
    lookup("rates", "firms", "rate"),
    lookup("before", "after", "no"),
    formula("double", "{rate} * 2"),
    formula("both", "{rate} & {area}"),
    formula("most", "MAX(ALLROWS({rate}))"),
    total("sum", "sum", "n"),
    total("average", "average", "n"),
    total("count", "count"),
    total("largest", "largest", "n"),
    total("smallest", "smallest", "n"),
    total("last", "largest", "day"),
    total("open", "largest", "n", { key: "state", value: "open" }),
    total("dearest", "largest", "rate"),
  ],
  [HOURS]: [
    link("job", JOBS),
    plain("n", "number"),
    plain("day", "date"),
    plain("state"),
    lookup("rate", "job", "rate"),
  ],
};
const to = (...rows) => rows.map((n) => ({ id: row(n), t: "x", p: true }));
const ROWS = {
  [AREAS]: { 11: { name: "North" }, 12: { name: "South" } },
  [FIRMS]: {
    21: { area: to(11) },
    22: { area: to(12) },
  },
  [JOBS]: {
    31: { no: "a", firm: to(21), firms: to(21, 22, 29), after: to(32) },
    32: { no: "b", firm: to(22) },
    33: { no: "c" },
  },
  [HOURS]: {
    41: { job: to(31), n: 3, day: "2026-01-02", state: "open" },
    42: { job: to(31), n: 9, day: "2026-01-02", state: "done" },
    43: { job: to(31), n: 9, day: "2026-01-01", state: "done" },
    44: { job: to(32), n: 1, day: "2026-01-01", state: "open" },
  },
};

/**
 * What rowsById and linkingRows would answer from `tables`, `{ [table]: rows }`; `asked` gets the
 * stores read. `kept` are the origins that copies keep, `[copy, row, key, table, target]` each.
 */
const answering = (tables, asked = [], kept = []) => ({
  async query(given, listed) {
    const sql = given.text ?? given;
    const values = given.values ?? listed;
    asked.push(values[0]);
    const of = (at) =>
      Object.entries(tables).find(
        ([n]) => store(n) === at || uuid("c", n) === at,
      )?.[1] ?? {};
    if (sql.includes('l.target_row_id AS "to"')) {
      const [, from, key, , ids, most] = values;
      const rows = Object.entries(of(from)).flatMap(([n, cells]) =>
        (cells[key] ?? [])
          .filter((entry) => ids.includes(entry.id))
          .map((entry) => ({ to: entry.id, id: row(n), cells })),
      );
      return { rows: rows.slice(0, most) };
    }
    if (
      /^SELECT row_id, target_store_id, target_row_id FROM table_links/.test(
        sql,
      )
    )
      return {
        rows: kept
          .filter(
            ([copy, at, key]) =>
              uuid("c", copy) === values[0] &&
              key === values[1] &&
              values[2].includes(row(at)),
          )
          .slice(0, values[3])
          .map(([, at, , table, target]) => ({
            row_id: row(at),
            target_store_id: store(table),
            target_row_id: row(target),
          })),
      };
    assert.match(
      sql,
      /FROM table_rows r\s+WHERE r\.store_id=\$1::uuid AND r\.id/,
    );
    return {
      rows: Object.entries(of(values[0]))
        .filter(([n]) => values[2].includes(row(n)))
        .map(([n, cells]) => ({ id: row(n), cells })),
    };
  },
});

/** A graph over `tables`; `asked` gets the stores it reads. */
const graphOf = (tables, others = {}, asked = [], kept = []) =>
  createTableGraph({
    tx: answering(tables, asked, kept),
    today: 46000,
    limits: { tablesPerChain: 8, rowsPerFormula: 1000 },
    icuReady: async () => true,
    open: async (documentId) => {
      const n = [AREAS, FIRMS, JOBS, HOURS].find(
        (one) => doc(one) === documentId,
      );
      if (others[n] === null) return null;
      return {
        documentId,
        table: { title: `T${n}`, columns: COLUMNS[n] },
        storeId: store(n),
        ...others[n],
      };
    },
  });

/** `rowsBehind` of the column `key` of Jobs: `{ [job]: ["table/row"] }`. */
async function behind(
  key,
  {
    jobs = [31, 32, 33],
    tables = ROWS,
    most = 1000,
    others = {},
    asked = [],
    kept = [],
  } = {},
) {
  const graph = graphOf(tables, others, asked, kept);
  const node = await graph.nodeAt(doc(JOBS));
  const { origins, unclear } = await graph.rowsBehind(
    node,
    new Map([[key, jobs.map(row)]]),
    { most, over: () => new Error("over") },
  );
  const short = (id) => Number(id.slice(1, 8));
  const out = {};
  for (const one of origins) {
    assert.equal(one.key, key);
    (out[short(one.rowId)] ??= []).push(
      `${one.storeId[0] === "5" ? "" : "copy "}${short(one.storeId)}/${short(one.targetId)}`,
    );
  }
  for (const list of Object.values(out)) list.sort();
  return unclear.length
    ? { ...out, unclear: unclear.map(({ rowId }) => short(rowId)) }
    : out;
}

test("a cell names every row on the way to its value", async () => {
  for (const [key, expected] of [
    ["no", {}],
    // The name of a firm is made from its area's.
    ["firm", { 31: ["1/11", "2/21"], 32: ["1/12", "2/22"] }],
    ["rate", { 31: ["2/21"], 32: ["2/22"] }],
    // Over two tables.
    ["area", { 31: ["1/11", "2/21"], 32: ["1/12", "2/22"] }],
    // Of several links each counts; row 29 is gone, or is a private answer.
    ["rates", { 31: ["2/21", "2/22"] }],
    // Another row of the same table.
    ["before", { 31: ["3/32"] }],
    ["double", { 31: ["2/21"], 32: ["2/22"] }],
    // ALLROWS: what its own row reads, and a known limit for the others.
    ["most", { 31: ["2/21"], 32: ["2/22"] }],
  ])
    assert.deepEqual(await behind(key), expected, key);
});

test("the largest and the smallest value are of their rows, a sum, an average and a count are not", async () => {
  for (const [key, expected] of [
    ["sum", {}],
    ["average", {}],
    ["count", {}],
    // Two rows have the same one.
    ["largest", { 31: ["4/42", "4/43"], 32: ["4/44"] }],
    ["smallest", { 31: ["4/41"], 32: ["4/44"] }],
    ["last", { 31: ["4/41", "4/42"], 32: ["4/44"] }],
    // Only of those the condition keeps.
    ["open", { 31: ["4/41"], 32: ["4/44"] }],
    // What the value itself was looked up through: the job and its firm.
    [
      "dearest",
      {
        31: ["2/21", "3/31", "4/41", "4/42", "4/43"],
        32: ["2/22", "3/32", "4/44"],
      },
    ],
  ])
    assert.deepEqual(await behind(key), expected, key);
});

test("each column names the rows of its own cells only", async () => {
  // Two columns shown of two different rows: the rows each one's list names are not the same.
  const graph = graphOf(ROWS);
  const { origins } = await graph.rowsBehind(
    await graph.nodeAt(doc(JOBS)),
    new Map([
      ["rate", [row(31)]],
      ["double", [row(32)]],
    ]),
    { most: 1000, over: () => new Error("over") },
  );
  assert.deepEqual(
    origins.map((one) => [one.key, one.rowId, one.targetId]),
    [
      ["rate", row(31), row(21)],
      ["double", row(32), row(22)],
    ],
  );
});

test("only cells that are stored count", async () => {
  assert.deepEqual(await behind("rate", { jobs: [32] }), { 32: ["2/22"] });
  assert.deepEqual(await behind("rate", { jobs: [] }), {});
});

test("rows read from a fixed copy are named by the table itself", async () => {
  const others = { [FIRMS]: { storeId: uuid("c", 2), linkStoreId: store(2) } };
  assert.deepEqual(await behind("area", { others }), {
    31: ["1/11", "2/21"],
    32: ["1/12", "2/22"],
  });
  // A table that cannot be opened shows nothing, so it is the origin of nothing.
  assert.deepEqual(await behind("rate", { others: { [FIRMS]: null } }), {});
});

test("a cell made from rows of two tables with the same id is not kept", async () => {
  // Somebody gave a firm the id of its area.
  const tables = {
    ...ROWS,
    [AREAS]: { ...ROWS[AREAS], 21: { name: "East" } },
    [FIRMS]: { ...ROWS[FIRMS], 21: { area: to(21) } },
  };
  assert.deepEqual(await behind("area", { tables }), {
    32: ["1/12", "2/22"],
    unclear: [31],
  });
});

test("more rows than a copy can keep are refused, also on the way", async () => {
  assert.deepEqual(Object.keys(await behind("rates", { most: 2 })), ["31"]);
  await assert.rejects(behind("rates", { most: 1 }), /over/);
  await assert.rejects(behind("largest", { most: 3 }), /over/);
  // The columns count together: two cells each.
  const both = async (most) => {
    const graph = graphOf(ROWS);
    const jobs = [31, 32].map(row);
    return graph.rowsBehind(
      await graph.nodeAt(doc(JOBS)),
      new Map(["rate", "double"].map((key) => [key, jobs])),
      { most, over: () => new Error("over") },
    );
  };
  assert.equal((await both(4)).origins.length, 4);
  await assert.rejects(both(3), /over/);
});

/** Jobs as it stands in Public: copy 2 of plain values for its firms, copy 9 for its totals. */
const SHOWN = {
  [JOBS]: {
    shown: {
      sources: new Map([
        [
          doc(FIRMS),
          {
            table: { title: "Firms", columns: [plain("areaname")] },
            storeId: uuid("c", 2),
            linkStoreId: store(FIRMS),
          },
        ],
      ]),
      numbers: {
        storeId: uuid("c", 9),
        types: { largest: "number", sum: "number", count: "number" },
      },
      leftOut: new Set(),
    },
  },
};
const PUBLIC_ROWS = {
  [JOBS]: ROWS[JOBS],
  [FIRMS]: { 21: { areaname: "North" }, 22: { areaname: "South" } },
};

// Reverts: `false` for `node.given` in `mayHaveOrigins` leaves the areas out; without `copy` in
// `behindCells` the totals and the areas are both gone.
test("what a published table shows of others carries its origins on", async () => {
  const kept = [
    [2, 21, "areaname", AREAS, 11],
    [2, 22, "areaname", AREAS, 12],
    // Of another column, and of another row.
    [2, 21, "other", AREAS, 13],
    [2, 23, "areaname", AREAS, 14],
    [9, 31, "largest", HOURS, 42],
    [9, 31, "largest", HOURS, 43],
    [9, 32, "largest", HOURS, 44],
  ];
  const given = { tables: PUBLIC_ROWS, others: SHOWN, kept };
  assert.deepEqual(await behind("area", given), {
    31: ["1/11", "2/21"],
    32: ["1/12", "2/22"],
  });
  assert.deepEqual(await behind("largest", given), {
    31: ["4/42", "4/43"],
    32: ["4/44"],
  });
  // More than a copy can keep is refused here too.
  assert.ok(await behind("largest", { ...given, most: 3 }));
  await assert.rejects(behind("largest", { ...given, most: 2 }), /over/);
  await assert.rejects(behind("area", { ...given, most: 3 }), /over/);
  // A copy from before they were kept has only the row that is linked itself to give.
  const old = { tables: PUBLIC_ROWS, others: SHOWN };
  assert.deepEqual(await behind("area", old), { 31: ["2/21"], 32: ["2/22"] });
  assert.deepEqual(await behind("largest", old), {});
});

test("nothing is asked for a sum, an average, a count or a plain column", async () => {
  for (const others of [{}, SHOWN])
    for (const key of ["no", "sum", "average", "count"]) {
      const asked = [];
      assert.deepEqual(await behind(key, { others, asked }), {});
      assert.deepEqual(asked, [], key);
    }
});

// The total alone would refuse it too, but only after everything was read.
test("a step with too many rows is refused before the next one is read", async () => {
  const read = async (most) => {
    const stores = [];
    const graph = graphOf(ROWS, {}, stores);
    const node = await graph.nodeAt(doc(JOBS));
    const done = graph.rowsBehind(
      node,
      new Map([["both", [31, 32].map(row)]]),
      { most, over: () => new Error("over") },
    );
    const said = await done.then(
      () => "kept",
      ({ message }) => message,
    );
    return [said, stores.includes(store(AREAS))];
  };
  assert.deepEqual(await read(1000), ["kept", true]);
  assert.deepEqual(await read(1), ["over", false]);
});

/** A database that answers deletes: `answers` one after the other, and what it was sent. */
function deleting(...answers) {
  const sent = [];
  return {
    sent,
    async query(given, listed) {
      const sql = given.text ?? given;
      sent.push([sql, given.values ?? listed]);
      if (sql.includes("empty_copied_cells")) return { rows: [{ copies: 1 }] };
      return { rows: [answers.shift()] };
    },
  };
}
const GUARD = {
  actorId: uuid("e", 1),
  epoch: 1,
  credential: { kind: "session", id: uuid("f", 1), version: 1 },
};
const remove = async (...answers) => {
  const db = deleting(...answers.map((one) => ({ admitted: 1, ...one })));
  const done = deleteRows(db, {
    storeId: store(1),
    guard: GUARD,
    rows: [{ id: row(1) }, { id: row(2) }],
    via: "browser",
  });
  return { db, done };
};
const DONE = { chk: { origins: null }, applied: 1, seq: "9", deleted: 2 };

// Reverts: without the second `send` nothing is deleted, without the helper the cells stay.
test("a delete empties the cells made from its rows first, and only where there are any", async () => {
  const usual = await remove(DONE);
  assert.equal((await usual.done).deleted, 2);
  assert.equal(usual.db.sent.length, 1);

  const shown = await remove(
    { chk: { origins: [row(2)] }, applied: 0, seq: null, deleted: 0 },
    DONE,
  );
  assert.equal((await shown.done).deleted, 2);
  const { sent } = shown.db;
  assert.equal(sent.length, 3);
  assert.equal(sent[0][0], sent[2][0]);
  assert.match(
    sent[0][0],
    /go AS \(SELECT \* FROM chk WHERE [^)]*origins IS NULL\)/,
  );
  assert.match(sent[1][0], /ORDER BY st\.id FOR NO KEY UPDATE OF st/);
  assert.deepEqual(sent[1][1], [store(1), [row(2)]]);
});

// Reverts: without the call in `removeAll` the first statement is a delete, and each delete that
// finds such a cell holds its copies in a list of its own.
test("a restore that removes more rows than one delete takes holds all copies in one list first", async () => {
  const removing = async (count) => {
    const gone = Array.from({ length: count }, (_, n) => ({
      id: row(n + 1),
      version: 1,
    }));
    const calls = Math.ceil(count / 500);
    const db = deleting(
      ...Array.from({ length: calls }, (_, n) => ({
        admitted: 1,
        ...DONE,
        seq: String(n + 1),
      })),
    );
    const seqs = [];
    await removeAll(
      db,
      { storeId: store(1), guard: GUARD, rows: gone, via: "browser" },
      (seq) => seqs.push(seq),
    );
    return { sent: db.sent, seqs, ids: gone.map(({ id }) => id) };
  };
  const many = await removing(1001);
  assert.deepEqual(
    many.sent.map(([sql]) => sql.includes("empty_copied_cells")),
    [true, false, false, false],
  );
  assert.deepEqual(many.sent[0][1], [store(1), many.ids]);
  assert.deepEqual(many.seqs, [1, 2, 3]);
  // One delete does it itself, and only where there is such a cell.
  const few = await removing(500);
  assert.equal(few.sent.length, 1);
  assert.deepEqual(few.seqs, [1]);
});

test("a refused delete empties nothing", async () => {
  const { db, done } = await remove({
    chk: { origins: [row(1)], clashes: 1 },
    applied: 0,
    clashes: [{ id: row(1), found: true, version: 2 }],
  });
  await assert.rejects(done, ({ code }) => code === "cell-changed");
  assert.equal(db.sent.length, 1);
});

test("whoever counts links leaves the origins out", async () => {
  const sent = [];
  const db = {
    async query(given) {
      sent.push(given.text ?? given);
      return { rows: [] };
    },
  };
  await rowsNaming(db, { storeId: store(1), rowIds: [row(1)], limit: 5 });
  // Before the limit, so they use up no place of the list.
  assert.match(
    sent[0],
    /JOIN table_stores ts ON ts\.id=l\.store_id AND NOT \(ts\.kind IN \('source', 'numbers'\)\)[\s\S]*LIMIT/,
  );
  await countErasure(db, {
    storeId: store(1),
    guard: GUARD,
    rows: [{ id: row(1) }],
  }).catch(() => undefined);
  assert.match(sent[1], /count\(\*\) FROM cl WHERE NOT origin\)::int AS links/);
});

test("a column of a chart's copy is not taken for a link that names somebody", async () => {
  const sent = [];
  const tx = {
    async query(sql, [of]) {
      if (sql.startsWith("WITH root"))
        return { rows: [{ document_id: of, revision_document_id: of }] };
      sent.push(sql);
      return { rows: [{ names_private: false }] };
    },
  };
  const graph = graphOf(ROWS);
  const walk = await createColumnWalk(
    tx,
    graph,
    await graph.nodeAt(doc(JOBS)),
    async (_tx, _revision, of) => ({
      table: {
        columns:
          COLUMNS[[AREAS, FIRMS, JOBS, HOURS].find((n) => doc(n) === of)],
      },
    }),
  );
  assert.equal(await walk.givesAway("firm"), false);
  assert.ok(sent.length);
  for (const sql of sent)
    assert.match(
      sql,
      /WHERE NOT \(st\.kind IN \('source', 'numbers'\)\)\s+AND \(document_id/,
    );
});
