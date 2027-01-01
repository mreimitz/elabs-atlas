// DG-584: the pure parts of the row store (server/managed/table-rows.mjs): the type check of a
// cell, fractional positions and the operator's limits. The SQL runs in
// scripts/integration/managed-table-rows.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
// One namespace, read at call time: a reverted module that lacks a function
// fails the test that calls it instead of failing the whole file's import.
import * as tableRows from "../../server/managed/table-rows.mjs";
import {
  loadManagedConfig,
  ManagedConfigError,
} from "../../server/managed/config.mjs";

const bad = (v) => ({ v, bad: true });

test("a cell that fits its column is stored typed; one that does not is kept and marked", () => {
  const number = { key: "n", type: "number" };
  assert.equal(tableRows.fitCell(number, 12), 12);
  assert.equal(tableRows.fitCell(number, " 12.5 "), 12.5);
  assert.deepEqual(tableRows.fitCell(number, "about 12"), bad("about 12"));
  assert.deepEqual(tableRows.fitCell(number, true), bad(true));
  const date = { key: "d", type: "date" };
  assert.equal(tableRows.fitCell(date, "2024-02-29"), "2024-02-29");
  assert.deepEqual(tableRows.fitCell(date, "2023-02-29"), bad("2023-02-29"));
  assert.deepEqual(tableRows.fitCell(date, "next week"), bad("next week"));
  assert.equal(tableRows.fitCell({ type: "check" }, false), false);
  assert.deepEqual(tableRows.fitCell({ type: "check" }, "yes"), bad("yes"));
  const choice = { type: "choice", options: ["Open", "Won"] };
  assert.equal(tableRows.fitCell(choice, "Won"), "Won");
  assert.deepEqual(tableRows.fitCell(choice, "Lost"), bad("Lost"));
  assert.deepEqual(tableRows.fitCell({ type: "person" }, "Ann"), bad("Ann"));
  assert.equal(tableRows.fitCell({ type: "text" }, 7), "7");
  // Empty leaves the cell; a marked value sent back is checked again.
  assert.equal(tableRows.fitCell(number, ""), undefined);
  assert.equal(tableRows.fitCell(number, null), undefined);
  assert.equal(tableRows.fitCell(number, bad("3")), 3);
  assert.throws(() => tableRows.fitCell(number, { v: 1 }), {
    code: "invalid-input",
  });
  assert.throws(() => tableRows.fitCell(number, Number.NaN), {
    code: "invalid-input",
  });
  assert.throws(
    () =>
      tableRows.fitCell(
        { type: "text" },
        "x".repeat(tableRows.TABLE_LIMIT_DEFAULTS.charactersPerCell + 1),
      ),
    (error) =>
      error instanceof tableRows.TableRowsError &&
      error.code === "capacity-exceeded" &&
      error.details.limit === "charactersPerCell",
  );
});

test("cells are checked against the columns; an unknown key is refused", () => {
  const columns = [
    { key: "Name", type: "text" },
    { key: "Amount", type: "number" },
  ];
  assert.deepEqual(
    tableRows.prepareCells(columns, { Name: "a", Amount: "about 12" }),
    {
      set: { Name: "a", Amount: bad("about 12") },
      clear: [],
      marked: 1,
    },
  );
  assert.deepEqual(tableRows.prepareCells(columns, { Name: "" }), {
    set: {},
    clear: ["Name"],
    marked: 0,
  });
  assert.throws(() => tableRows.prepareCells(columns, { Other: 1 }), {
    code: "unknown-column",
  });
  assert.throws(
    () => tableRows.prepareCells([{ key: "1bad", type: "text" }], {}),
    {
      code: "invalid-input",
    },
  );
});

test("a position between two others is exact, so a row moves with one write", () => {
  assert.equal(tableRows.positionBetween(null, null), "1");
  assert.equal(tableRows.positionBetween("1", "2"), "1.5");
  assert.equal(tableRows.positionBetween("1", "1.1"), "1.05");
  assert.equal(tableRows.positionBetween(null, "0.5"), "-0.5");
  assert.equal(tableRows.positionBetween("3", null), "4");
  let low = "1";
  const high = "2";
  for (let i = 0; i < 200; i++) {
    const mid = tableRows.positionBetween(low, high);
    assert.ok(mid.length < 220);
    assert.notEqual(mid, low);
    low = mid;
  }
  assert.throws(() => tableRows.positionBetween("2", "1"), {
    code: "invalid-input",
  });
  assert.throws(() => tableRows.positionBetween("1e3", null), {
    code: "invalid-input",
  });
});

test("the limits are operator settings; a malformed one never lifts a limit", () => {
  assert.deepEqual(tableRows.tableLimits({}), tableRows.TABLE_LIMIT_DEFAULTS);
  assert.deepEqual(
    tableRows.tableLimits({ ATLAS_TABLE_ROWS_PER_TABLE: "500" }),
    {
      ...tableRows.TABLE_LIMIT_DEFAULTS,
      rowsPerTable: 500,
    },
  );
  assert.equal(tableRows.TABLE_LIMIT_DEFAULTS.rowsPerTable, 1_000_000);
  assert.equal(tableRows.TABLE_LIMIT_DEFAULTS.bytesPerTable, 1_000_000_000);
  assert.equal(tableRows.TABLE_LIMIT_DEFAULTS.bytesPerRow, 32 * 1024);
  assert.equal(tableRows.TABLE_LIMIT_DEFAULTS.rowsPerWorkspace, 10_000_000);
  for (const value of ["0", "-1", "1e9", "lots"])
    assert.throws(() =>
      tableRows.tableLimits({ ATLAS_TABLE_BYTES_PER_ROW: value }),
    );
});

// The server's start reads the same settings (config.mjs, tableLimitsFrom):
// none set leaves the row store's defaults, each is accepted on its own, and
// a value that is not a positive whole number stops the start, naming it.
test("ATLAS_TABLE_*: the start takes each limit and refuses a malformed one with ManagedConfigError", () => {
  const limitsOf = (env) => loadManagedConfig(env).services.tableLimits;
  assert.equal(limitsOf({}), undefined);
  assert.equal(limitsOf({ ATLAS_TABLE_ROWS_PER_TABLE: "" }), undefined);
  const settings = Object.entries(tableRows.TABLE_LIMIT_SETTINGS);
  // Five row limits (DG-584) and three restore limits (DG-594) and four link limits (DG-586).
  assert.equal(settings.length, 12);
  for (const [name, variable] of settings) {
    assert.deepEqual(limitsOf({ [variable]: "7" }), {
      ...tableRows.TABLE_LIMIT_DEFAULTS,
      [name]: 7,
    });
    assert.ok(Object.isFrozen(limitsOf({ [variable]: "7" })));
    for (const value of [
      "lots",
      "0",
      "-1",
      "1.5",
      "1e9",
      " 7",
      "07",
      // Above the largest whole number a limit can hold.
      "9007199254740993",
      "99999999999999999",
    ])
      assert.throws(
        () => limitsOf({ ATLAS_TABLE_ROWS_PER_TABLE: "9", [variable]: value }),
        (error) =>
          error instanceof ManagedConfigError &&
          error.setting === variable &&
          error.message.startsWith(`${variable} must be a positive whole`),
        `${variable}=${value}`,
      );
  }
});

test("about 500 inserts into one gap exhaust it: position-exhausted, never a malformed position", () => {
  let low = "1";
  let n = 0;
  let caught = null;
  try {
    for (; n < 2000; n++) low = tableRows.positionBetween(low, "2");
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof tableRows.TableRowsError);
  assert.equal(caught.code, "position-exhausted");
  assert.ok(n >= 400 && n <= 600, String(n));
  // The last position given still reads as a position.
  assert.equal(typeof tableRows.positionBetween(null, low), "string");
});

test("a lock wait, a statement timeout, a deadlock or a serialization failure asks the caller to retry", async () => {
  for (const sqlstate of ["55P03", "57014", "40P01", "40001"]) {
    const cause = Object.assign(new Error("db"), { code: sqlstate });
    const db = { query: async () => Promise.reject(cause) };
    await assert.rejects(tableRows.runStatement(db, "SELECT 1"), (error) => {
      assert.ok(error instanceof tableRows.TableRowsError);
      assert.equal(error.code, "transaction-retry-required");
      assert.equal(error.details.sqlstate, sqlstate);
      assert.equal(error.cause, cause);
      return true;
    });
  }
  // Any other database error is the caller's to see as it is.
  const other = Object.assign(new Error("db"), { code: "23505" });
  await assert.rejects(
    tableRows.runStatement(
      { query: async () => Promise.reject(other) },
      "SELECT 1",
    ),
    (error) => error === other,
  );
  // A read maps it too, as every write does.
  const timeout = Object.assign(new Error("db"), { code: "55P03" });
  await assert.rejects(
    tableRows.readPage(
      { query: async () => Promise.reject(timeout) },
      {
        storeId: "00000000-0000-4000-8000-000000000001",
        columns: [{ key: "Name", type: "text" }],
      },
    ),
    (error) => error.code === "transaction-retry-required",
  );
});

test("a write whose statement hits a serialization failure asks the caller to retry", async () => {
  const cause = Object.assign(new Error("db"), { code: "40001" });
  let sent = 0;
  const db = {
    query: async () => {
      sent++;
      throw cause;
    },
  };
  await assert.rejects(
    tableRows.addRows(db, {
      storeId: "00000000-0000-4000-8000-000000000001",
      guard: {
        actorId: "00000000-0000-4000-8000-000000000002",
        epoch: 1,
        credential: {
          kind: "session",
          id: "00000000-0000-4000-8000-000000000003",
          version: 1,
        },
      },
      columns: [{ key: "Name", type: "text" }],
      via: "browser",
      rows: [{ cells: { Name: "x" } }],
    }),
    (error) => {
      assert.ok(error instanceof tableRows.TableRowsError);
      assert.equal(error.code, "transaction-retry-required");
      assert.equal(error.details.sqlstate, "40001");
      assert.equal(error.cause, cause);
      return true;
    },
  );
  // One statement, sent once: the retry is the caller's.
  assert.equal(sent, 1);
});

test("a whole-table read whose settings did not hold (a bare connection outside a transaction) is refused", async () => {
  const seen = [];
  const bare = {
    query: async (text) => {
      seen.push(text);
      return /set_config/.test(text)
        ? { rows: [{}] }
        : {
            rows: [{ change_seq: 1, marked: 0, settings_on: false, id: null }],
          };
    },
  };
  await assert.rejects(
    tableRows.readPage(bare, {
      storeId: "00000000-0000-4000-8000-000000000001",
      columns: [{ key: "Name", type: "text" }],
      sort: { key: "Name" },
    }),
    (error) => error.code === "invalid-input",
  );
  assert.match(seen[0], /set_config\('enable_nestloop','off',true\)/);
});

// DG-583: a formula is worked out once a row. Before, PostgreSQL pasted the
// formula's expression into every sort key and filter that named its value
// or its error, so a sort by {rate} * {days} read each cell about 28 times a
// row (1.76 s on a million rows, over the 1.5 s bound). The SQL keeps the
// read cells and the formula in laterals that end in OFFSET 0, and the keys
// name only their columns.
test("a formula sort or count works the formula out once a row: the keys read the lateral, never the cells", async () => {
  const { parse } = await import("../../src/spec/formula/parse.mjs");
  const columns = [
    { key: "rate", type: "number" },
    { key: "days", type: "number" },
  ];
  const formulas = () =>
    new Map([
      [
        "price",
        {
          key: "price",
          kind: "number",
          reads: ["rate", "days"],
          ast: parse("{rate} * {days}").ast,
          today: 46000,
        },
      ],
    ]);
  const sent = [];
  const db = {
    query: async (text) => {
      sent.push(text);
      if (/set_config/.test(text)) return { rows: [{}] };
      return {
        rows: [{ change_seq: 1, marked: 0, settings_on: true, id: null, n: 0 }],
      };
    },
  };
  const count = (text, part) => text.split(part).length - 1;
  await tableRows.readPage(db, {
    storeId: "00000000-0000-4000-8000-000000000001",
    columns,
    sort: { key: "price", dir: "desc" },
    formulas: formulas(),
  });
  const page = sent.find((text) => /\bp AS \(/.test(text));
  assert.ok(page, "the page statement was sent");
  const p = page.slice(page.indexOf("p AS ("), page.indexOf("\nSELECT"));
  // Each read cell leaves r.cells once, in the lateral fxr.
  assert.match(
    p,
    /CROSS JOIN LATERAL \(SELECT r\.cells->'rate' AS c0, r\.cells->'days' AS c1 OFFSET 0\) fxr/,
  );
  assert.equal(count(p, "r.cells->'rate'"), 1);
  assert.equal(count(p, "r.cells->'days'"), 1);
  // The formula is one lateral, worked out once a row.
  assert.match(
    p,
    /CROSS JOIN LATERAL \(SELECT .+ AS v, .+ AS e OFFSET 0\) fx0/,
  );
  assert.equal(count(p, " * "), 1, "the product appears once");
  // The sort keys name the lateral's columns only.
  const order = p.slice(p.indexOf("ORDER BY "), p.lastIndexOf(" LIMIT "));
  assert.ok(order.includes("fx0.e") && order.includes("fx0.v"), order);
  assert.doesNotMatch(order, /cells|fxr/);
  // The marked count scans without these joins: it reads r.cells itself.
  const outside = page.replace(p, "");
  assert.doesNotMatch(outside, /fxr|fx0/);
  assert.match(outside, /jsonb_typeof\(r\.cells->'rate'\)='number'/);

  sent.length = 0;
  await tableRows.countRows(db, {
    storeId: "00000000-0000-4000-8000-000000000001",
    columns,
    filter: [{ key: "price", op: "gt", value: 10 }],
    formulas: formulas(),
  });
  const counted = sent.find((text) => /AS n,/.test(text));
  assert.ok(counted, "the count statement was sent");
  const match = counted.slice(
    counted.indexOf("count(*) FILTER (WHERE "),
    counted.indexOf(")::int AS n"),
  );
  assert.ok(match.includes("fx0.v"), match);
  assert.doesNotMatch(match, /cells|fxr/);
  assert.equal(count(counted, " * "), 1, "the product appears once");
});

// DG-585 (gap G1): `GET /rows?ids=` reads the rows a write touched again, so a formula cell follows
// the edit. Revert note: without `ids` in `pageQuery` (routes/table-rows.mjs) parseQuery refuses
// the unknown key, so the accepted cases throw invalid-request; without the stand-alone check the
// combinations parse and the refusals do not throw; without ROWS_BY_ID_MAX the 101 ids parse.
test("GET rows ids: 1 to 100 row ids, any case, read lowercased and once; alone, never with view, filter, sort, after or limit", async () => {
  const routes = await import("../../server/managed/routes/table-rows.mjs");
  const A = "0b6c1a52-3f0e-4c8a-9d2b-7e5f4a3c2b1d";
  const B = "5d1e7c3a-8b2f-4e6d-a9c0-1f2e3d4c5b6a";
  const at = (query) => `/api/v1/tables/${A}/rows?${query}`;
  assert.deepEqual(routes.pageQuery(at(`ids=${A},${B}`)).ids, [A, B]);
  assert.deepEqual(
    routes.pageQuery(at(`ids=${A.toUpperCase()}%2C${B}%2C${A}`)).ids,
    [A, B],
    "an encoded comma, any case, a repeated id once",
  );
  const hundred = Array.from(
    { length: 100 },
    (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  );
  assert.equal(
    routes.pageQuery(at(`ids=${hundred.join(",")}`)).ids.length,
    100,
  );
  const refused = (query) =>
    assert.throws(
      () => routes.pageQuery(at(query)),
      (error) => error.code === "invalid-request",
      query,
    );
  refused(`ids=${[...hundred, A].join(",")}`);
  refused("ids=");
  refused(`ids=${A},`);
  refused(`ids=${A},not-a-row`);
  refused(`ids=${A}&ids=${B}`);
  for (const other of [
    "view=all",
    `filter=${encodeURIComponent('[{"key":"no","op":"is","value":"x"}]')}`,
    "sort=no",
    "after=abc",
    "limit=5",
  ]) {
    refused(`ids=${A}&${other}`);
    refused(`${other}&ids=${A}`);
  }
  // Without ids the page query is as before.
  assert.equal(routes.pageQuery(at("limit=5&sort=-no")).limit, 5);
});

// Revert note: without `ids` in readPage the page statement carries no `r.id = ANY(` and the ids
// are not among its values; without its check, ids with a sort or a cursor reach the database.
test("readPage with ids keeps only those rows (outside the formula scope), in position order, and stands alone", async () => {
  const A = "0B6C1A52-3F0E-4C8A-9D2B-7E5F4A3C2B1D";
  const sent = [];
  const db = {
    query: async (text, values) => {
      sent.push({ text, values });
      return {
        rows: [{ change_seq: 4, marked: 0, settings_on: true, id: null }],
      };
    },
  };
  const page = await tableRows.readPage(db, {
    storeId: "00000000-0000-4000-8000-000000000001",
    columns: [{ key: "no", type: "text" }],
    ids: [A, A.toLowerCase()],
    limit: 2,
  });
  assert.deepEqual(page.rows, []);
  assert.equal(page.next, null);
  const { text, values } = sent.find((s) => /\bp AS \(/.test(s.text));
  const p = text.slice(text.indexOf("p AS ("), text.indexOf("\nSELECT"));
  const bound = /r\.id = ANY\(\$(\d+)::uuid\[\]\)/.exec(p);
  assert.ok(bound, p);
  assert.deepEqual(values[Number(bound[1]) - 1], [A.toLowerCase()]);
  assert.match(p, /ORDER BY r\.position, r\.id/);
  // The marked count reads the table's scope, never the named rows only.
  assert.doesNotMatch(text.slice(text.indexOf("\nSELECT")), /ANY\(/);
  const store = "00000000-0000-4000-8000-000000000001";
  const columns = [{ key: "no", type: "text" }];
  for (const extra of [
    { ids: [] },
    { ids: Array.from({ length: 101 }, () => A) },
    { ids: ["not-a-row"] },
    { ids: [A], sort: { key: "no" } },
    { ids: [A], filter: [{ key: "no", op: "empty" }] },
    { ids: [A], after: { p: "1", i: A.toLowerCase() } },
  ])
    await assert.rejects(
      tableRows.readPage(db, { storeId: store, columns, ...extra }),
      (error) => error.code === "invalid-input",
      JSON.stringify(Object.keys(extra)),
    );
});

// DG-593: what the database takes as a link's name is what `linkCells` shows.
const STORE = "11111111-1111-4111-8111-111111111111";
const FIRMS = "22222222-2222-4222-8222-222222222222";
/** The statements `run` sends. */
async function sentBy(run) {
  const sent = [];
  await run({
    async query(text, values) {
      sent.push({ text, values });
      return { rows: [] };
    },
  });
  return sent;
}
/** The one statement that works out the names of the link `sup`. */
async function namesOfLink(via, many = false) {
  const sent = await sentBy((db) =>
    tableRows.viaRows(db, {
      storeId: STORE,
      formulas: new Map([
        [
          "sup",
          { kind: "text", many, via: { type: "name", linkKey: "sup", ...via } },
        ],
      ]),
      rowIds: ["33333333-3333-4333-8333-333333333333"],
    }),
  );
  assert.equal(sent.length, 1);
  return sent[0].text;
}
const ID_TEXT = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const TAKEN = (e) => `((${e}->'p') = 'true'::jsonb) IS TRUE`;
const KEPT = (e) =>
  `CASE WHEN ${TAKEN(e)} AND ${e}->>'t' ~* '${ID_TEXT}' THEN NULL ELSE ${e}->>'t' END`;
const JOINED =
  /LEFT JOIN table_rows t ON t\.store_id=\$\d+::uuid AND t\.id=\(n->>'id'\)::uuid AND NOT t\.private_answer/g;

test("a linked row whose name is empty gives the database no name, never the older one", async () => {
  for (const many of [false, true]) {
    const text = await namesOfLink(
      { targetStoreId: FIRMS, column: { key: "name", type: "text" } },
      many,
    );
    const cell = "t.cells->'name'";
    const name = `CASE WHEN t.id IS NOT NULL THEN CASE WHEN jsonb_typeof(${cell})='array' THEN NULL ELSE (CASE WHEN jsonb_typeof(${cell})='object' THEN ${cell}->>'v' ELSE ${cell}#>>'{}' END) END ELSE ${KEPT("n")} END`;
    // Empty is no value; each entry by its own rule, also where there are several.
    assert.equal(
      text.split(`NULLIF(${name}, '')`).length - 1 >= (many ? 2 : 1),
      true,
      text,
    );
    assert.ok(!text.includes("COALESCE((CASE"), text);
    assert.equal(text.match(JOINED)?.length, 1, "one join, as before");
  }
});

test("a linked row of a table without a name column gives only the words somebody typed", async () => {
  const text = await namesOfLink({ targetStoreId: FIRMS, column: null });
  assert.ok(
    text.includes(
      `NULLIF(CASE WHEN t.id IS NOT NULL THEN CASE WHEN ${TAKEN("n")} THEN NULL ELSE n->>'t' END ELSE ${KEPT("n")} END, '')`,
    ),
    text,
  );
  assert.equal(text.match(JOINED)?.length, 1);
});

test("a link into a table without rows keeps its text, without a name that holds an id", async () => {
  const text = await namesOfLink({ targetStoreId: null, column: null });
  assert.ok(text.includes(`NULLIF(${KEPT("n")}, '')`), text);
  assert.ok(!text.includes("LEFT JOIN table_rows t"), text);
});

test("the names that name no row leave out a name Atlas took that holds an id", async () => {
  const [{ text }] = await sentBy((db) =>
    tableRows.unmatchedNames(db, { storeId: STORE, keys: ["sup"], max: 5 }),
  );
  assert.ok(text.startsWith(`SELECT ${KEPT("e")} AS name`), text);
  assert.ok(text.includes(`AND ${KEPT("e")} IS NOT NULL GROUP BY 1`), text);
});

// What the page shows for the same texts: table-person-origin.test.mjs.
test("the pattern of an id reads the same in JavaScript and PostgreSQL", () => {
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  assert.equal(tableRows.ID_PATTERN, ID_TEXT);
  // Nothing in it that JavaScript and PostgreSQL read in two ways.
  assert.ok(!/\\|\$|\^|\(\?[^:]/.test(tableRows.ID_PATTERN));
  const page = new RegExp(tableRows.ID_PATTERN, "i");
  for (const [text, holds] of [
    [id, true],
    [id.toUpperCase(), true],
    [`Ana (${id})`, true],
    [`x${id}9`, true],
    [id.slice(1), false],
    [id.replaceAll("-", ""), false],
    [id.replace("f", "g"), false],
    ["North", false],
    ["", false],
  ])
    assert.equal(page.test(text), holds, text);
});

test("the log is asked which texts were typed once for all, and not for none", async () => {
  assert.deepEqual(
    await sentBy((db) =>
      tableRows.typedTexts(db, { storeId: STORE, key: "who", texts: [] }),
    ),
    [],
  );
  const texts = ["Ana", "Beta"].map((text) => ({ rowId: FIRMS, text }));
  let values;
  const said = await tableRows.typedTexts(
    {
      async query(text, sent) {
        values = sent;
        assert.match(
          text,
          /JOIN table_row_changes c ON c\.store_id=\$1::uuid AND c\.row_id=l\.id/,
        );
        return { rows: [{ o: 1 }] };
      },
    },
    { storeId: STORE, key: "who", texts },
  );
  assert.deepEqual(said, [true, false]);
  assert.deepEqual(JSON.parse(values[1]), [
    { id: FIRMS, o: 0, t: "Ana" },
    { id: FIRMS, o: 1, t: "Beta" },
  ]);
});

test("a word written as text counts as typed only while the log can tell, wherever a link stood", async () => {
  const [{ text }] = await sentBy((db) =>
    tableRows.typedTexts(db, {
      storeId: STORE,
      key: "who",
      texts: [{ rowId: FIRMS, text: "Ana" }],
    }),
  );
  // An older link in the row proves nothing: older texts can have been removed.
  assert.match(
    text,
    /AS oldest, \(\(c\.before IS NULL AND c\.via IN \('form', 'import'\)\) OR \(lg\.whole AND NOT \(lg\.copied AND c\.before IS NULL\)\)\) AS sure FROM l/,
  );
  // The changes of a row are read once, never joined back.
  assert.equal(text.match(/\bJOIN ev\b/g), null);
  assert.equal(text.match(/FROM ev\b/g).length, 1);
});

test("words are compared without the white space JavaScript takes off", async () => {
  const all = Array.from({ length: 0x10000 }, (_, code) =>
    String.fromCharCode(code),
  );
  assert.deepEqual(
    all.filter((one) => one.trim() === ""),
    [...tableRows.BLANKS].sort(),
  );
  const [{ text }] = await sentBy((db) =>
    tableRows.typedTexts(db, {
      storeId: STORE,
      key: "who",
      texts: [{ rowId: FIRMS, text: "Ana" }],
    }),
  );
  const word = `btrim(u.w, '${tableRows.BLANKS}')`;
  assert.ok(text.includes(`lower(${word}) AS word`));
  assert.ok(text.includes(`ty.word=lower(${word})`));
  assert.ok(!text.includes("btrim(u.w)"), text);
});
