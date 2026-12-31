/**
 * DG-592: a workbook worked out by Atlas against the numbers Excel saved. The budget file comes
 * first, held against the server's own rules (`createTableGraph`); its expected numbers stand once,
 * in BUDGET. Every other value is worked out by hand here.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  analyseWorkbook,
  importValue,
} from "../../src/spec/table-import/index.mjs";
import { translatePlan } from "../../src/spec/table-import/formulas.mjs";
import {
  closeEnough,
  compareWorkbook,
  TOLERANCE,
} from "../../src/spec/table-import/compare.mjs";
import {
  openWorkbook,
  readWorkbook,
} from "../../src/spec/xlsx/read-workbook.mjs";
import { serialToIso } from "../../src/spec/formula/values.mjs";
import { cellName } from "../../src/spec/xlsx/ranges.mjs";
import { createTableGraph } from "../../server/managed/table-links.mjs";
import { prepareCells } from "../../server/managed/table-rows.mjs";
import { FIXTURE } from "./helpers/budget-2027-fixture.mjs";
import { makeBook, STYLE } from "./helpers/table-import-book.mjs";

const bytes = new Uint8Array(readFileSync(FIXTURE));
const plan = await analyseWorkbook(bytes, { fileName: "budget-2027.xlsx" });
const translation = translatePlan(plan);
const result = await compareWorkbook(bytes, plan, translation);

const VALUE = { error: "#VALUE!" };
/** What the comparison of `budget-2027.xlsx` gives: `[cell, Excel, Atlas, the cell it starts at]`. */
const BUDGET = {
  calculated: { total: 16, same: 10 },
  shown: { total: 8, same: 7 },
  different: [
    ["Projects!E6", 4170, VALUE, "Orders!D8"],
    ["Projects!F6", 4830, VALUE, "Orders!D8"],
    ["Projects!E7", 22180, 14500, "Orders!B7"],
    ["Projects!F7", -2180, 5500, "Orders!B7"],
    ["Orders!E7", 1280, null, "Orders!B7"],
    ["Orders!F7", 7680, 0, "Orders!B7"],
    ["Orders!F8", null, VALUE, "Orders!D8"],
  ],
};

/** `lower(btrim(x))` in the database: only ordinary spaces go. */
const sqlName = (text) =>
  String(text).replace(/^ +/, "").replace(/ +$/, "").toLowerCase();
const WORKED = ["link", "formula", "lookup", "rollup"];
const uuid = (kind, n) =>
  `${String(kind).padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;

/**
 * Every calculated cell of the file as the server's own link and sum rules answer it
 * (server/managed/table-links.mjs), `Map<"Sheet!A1", value>`. Only the database is stood in for,
 * and it only fetches rows. What the database itself works out is not proven here: finding the row
 * of a name (`rowsByName`; the stand-in follows its SQL, see `sqlName`), a shown value asked for on its own and an added-up plain column
 * (`viaRows`, which fails the test). A shown value is therefore read through a formula, whose
 * input the server's code fetches itself.
 */
async function byServer(file, { tables }, thePlan) {
  const book = await readWorkbook(file);
  const at = new Map(tables.map(({ key }, i) => [key, i + 1]));
  const stores = new Map();
  for (const { key, definition } of tables) {
    const own = thePlan.tables.find((table) => table.key === key);
    const columns = definition.columns.map((column) => ({
      ...column,
      ...(column.table
        ? { table: `ws/${uuid(1, at.get(column.table.slice(3)))}` }
        : {}),
    }));
    for (const { key: shown, type } of definition.columns)
      if (type === "lookup")
        columns.push({
          key: `through_${shown}`,
          type: "formula",
          label: `Through ${shown}`,
          formula: `{${shown}}`,
        });
    const typed = definition.columns.filter(
      (column) => !["formula", "lookup", "rollup"].includes(column.type),
    );
    const rows = [];
    for (let row = own.rows.first; row <= own.rows.last; row += 1) {
      const cells = {};
      for (const { key: name, type } of typed) {
        const from = own.columns.find((column) => column.key === name);
        const cell = book.sheets[own.sheetIndex].cells.find(
          (one) => one.row === row && one.column === from.column,
        );
        const { value } = importValue(cell, from);
        if (value !== null)
          cells[name] = type === "link" ? String(value) : value;
      }
      rows.push({ id: uuid(3 + at.get(key), row), row, given: cells });
    }
    stores.set(uuid(2, at.get(key)), {
      documentId: uuid(1, at.get(key)),
      storeId: uuid(2, at.get(key)),
      table: { ...definition, columns },
      own,
      rows,
    });
  }
  const picked = (cells, keys) =>
    Object.fromEntries(
      keys.filter((key) => key in cells).map((key) => [key, cells[key]]),
    );
  const query = async (sql, values) => {
    if (sql.includes("WITH q AS")) {
      const [store, texts] = values;
      const { rows, table } = stores.get(store);
      const name = table.columns[0].key;
      const wanted = new Set(texts.map(sqlName));
      return {
        rows: rows
          .filter((row) => wanted.has(sqlName(row.cells[name] ?? "")))
          .map((row) => ({
            k: sqlName(row.cells[name]),
            id: row.id,
            name: row.cells[name],
          })),
      };
    }
    if (sql.includes("FROM table_links l")) {
      const [target, source, link, keys, ids] = values;
      assert.ok(stores.has(target));
      return {
        rows: stores.get(source).rows.flatMap((row) =>
          (row.cells[link] ?? [])
            .filter((entry) => entry.id && ids.includes(entry.id))
            .map((entry) => ({
              to: entry.id,
              id: row.id,
              cells: picked(row.cells, keys),
            })),
        ),
      };
    }
    if (sql.includes("r.id = ANY($3::uuid[])")) {
      const [store, keys, ids] = values;
      return {
        rows: stores
          .get(store)
          .rows.filter((row) => ids.includes(row.id))
          .map((row) => ({ id: row.id, cells: picked(row.cells, keys) })),
      };
    }
    // `columnRows`: a formula over the whole table.
    if (sql.includes("ORDER BY r.position, r.id") && values.length === 3) {
      const [store, keys, limit] = values;
      return {
        rows: stores
          .get(store)
          .rows.slice(0, limit)
          .map((row) => ({ id: row.id, cells: picked(row.cells, keys) })),
      };
    }
    throw new Error(`the database works this out itself: ${sql.slice(0, 80)}`);
  };
  const graph = createTableGraph({
    tx: { query },
    open: async (documentId) =>
      [...stores.values()].find((store) => store.documentId === documentId) ??
      null,
    today: 46000,
    limits: {
      tablesPerChain: 20,
      linkDepth: 5,
      rowsPerFormula: 1000,
      charactersPerCell: 10_000,
      linksPerCell: 50,
    },
    icuReady: async () => true,
  });
  const nodes = new Map();
  for (const store of stores.values())
    nodes.set(
      store,
      graph.top({
        documentId: store.documentId,
        storeId: store.storeId,
        table: store.table,
      }),
    );
  // The plain cells of every table first: names are looked for among them.
  for (const store of stores.values())
    for (const row of store.rows) {
      const links = new Set(
        store.table.columns.filter((c) => c.type === "link").map((c) => c.key),
      );
      row.cells = prepareCells(
        store.table.columns.filter((c) => !WORKED.includes(c.type)),
        Object.fromEntries(
          Object.entries(row.given).filter(([key]) => !links.has(key)),
        ),
      ).set;
      row.links = Object.fromEntries(
        Object.entries(row.given).filter(([key]) => links.has(key)),
      );
    }
  for (const [store, node] of nodes) {
    const access = await graph.access(node);
    const { rows } = await graph.resolve(
      access,
      store.rows.map(({ id, links }) => ({ id, cells: links })),
    );
    rows.forEach((row, i) => Object.assign(store.rows[i].cells, row.cells));
  }
  const out = new Map();
  for (const [store, node] of nodes) {
    const access = await graph.access(node);
    const lookups = new Set(
      store.table.columns.filter((c) => c.type === "lookup").map((c) => c.key),
    );
    const answered = await graph.answered(
      { ...access, keys: access.keys.filter((key) => !lookups.has(key)) },
      store.rows.map(({ id, cells }) => ({ id, cells })),
    );
    for (const column of store.table.columns) {
      if (!["formula", "lookup", "rollup"].includes(column.type)) continue;
      const from = store.own.columns.find((one) => one.key === column.key);
      if (!from) continue;
      const key = lookups.has(column.key)
        ? `through_${column.key}`
        : column.key;
      answered.forEach((cells, i) => {
        const value = cells[key] ?? null;
        out.set(
          `${store.own.sheet}!${cellName(store.rows[i].row, from.column)}`,
          value?.error ? { error: value.error } : value,
        );
      });
    }
  }
  return out;
}

const placesOf = (compared) =>
  compared.causes.flatMap((cause) =>
    cause.places.map((place) => ({ ...place, cause })),
  );

test("budget-2027.xlsx: the server's own rules give the same value for every cell", async () => {
  const server = await byServer(bytes, translation, plan);
  assert.equal(
    server.size,
    BUDGET.calculated.total + BUDGET.shown.total,
    "16 calculated cells and 8 day rates",
  );
  // What Excel saved in those cells, read from the file here.
  const book = await readWorkbook(bytes);
  const excel = new Map(
    book.sheets.flatMap((sheet) =>
      sheet.cells.map((cell) => [
        `${sheet.name}!${cellName(cell.row, cell.column)}`,
        cell.value === "" ? null : cell.value,
      ]),
    ),
  );
  const wrong = [...server]
    .filter(
      ([ref, value]) =>
        JSON.stringify(value) !== JSON.stringify(excel.get(ref) ?? null),
    )
    .map(([ref, value]) => [ref, excel.get(ref) ?? null, value]);
  const byRef = (a, b) => (a[0] < b[0] ? -1 : 1);
  assert.deepEqual(
    wrong.sort(byRef),
    BUDGET.different.map((cell) => cell.slice(0, 3)).sort(byRef),
  );
  // And the comparison names exactly those, with the same values.
  assert.deepEqual(
    placesOf(result)
      .map((place) => [`${place.sheet}!${place.ref}`, place.saved, place.atlas])
      .sort(byRef),
    wrong,
  );
});

test("budget-2027.xlsx: 10 of 16, and 7 of 8 day rates", () => {
  assert.equal(result.error, null);
  assert.equal(result.complete, true);
  for (const kind of ["calculated", "shown"]) {
    const { total, same } = BUDGET[kind];
    assert.deepEqual(result[kind], {
      total,
      compared: total,
      same,
      different: total - same,
      unsaved: 0,
      changing: 0,
    });
  }
  assert.deepEqual(result.unexplained, {
    calculated: 0,
    shown: 0,
    places: [],
  });
});

test("budget-2027.xlsx: every difference, its values and the cell it starts at", () => {
  assert.deepEqual(
    placesOf(result)
      .map((place) => [
        `${place.sheet}!${place.ref}`,
        place.saved,
        place.atlas,
        `${place.cause.sheet}!${place.cause.ref}`,
      ])
      .sort(),
    [...BUDGET.different].sort(),
  );
  assert.deepEqual(
    result.causes.map((cause) => [
      cause.kind,
      cause.holds,
      cause.calculated,
      cause.shown,
      cause.words,
      cause.ways,
    ]),
    [
      [
        "name-missing",
        "Brightlne",
        3,
        1,
        "“Brightlne” (Orders B7) is not in Suppliers, so Atlas finds nothing for it there. In Excel, Orders E7 came from another file.",
        "Correct Orders B7 in Excel and import again, or correct the value in Atlas afterwards.",
      ],
      [
        "not-a-number",
        "tbc",
        3,
        0,
        "Orders D8 holds “tbc”, which is not a number, so Atlas shows an error where it works with Days. The file has no formula in Orders F8; in Atlas the formula of Price applies to every row.",
        "Correct Orders D8 in Excel and import again, or correct the value in Atlas afterwards.",
      ],
    ],
  );
  const [, tbc] = result.causes;
  assert.deepEqual(
    tbc.places.map((place) => [place.label, place.name, place.noFormula]),
    [
      ["Ordered", "Archive", false],
      ["Left", "Archive", false],
      ["Price", tbc.places[2].name, true],
    ],
  );
});

/** A book analysed, translated and compared. */
async function run(sheets, options = {}, book = {}) {
  const file = makeBook(sheets, book);
  const made = await analyseWorkbook(file);
  const translated = translatePlan(made);
  return {
    file,
    plan: made,
    translated,
    compared: await compareWorkbook(file, made, translated, options),
  };
}
/** Columns of cells: `grid("A1", [["Name", 1], …])` row by row. */
const grid = (rows) =>
  Object.fromEntries(
    rows.flatMap((row, r) =>
      row.flatMap((value, c) =>
        value === null ? [] : [[cellName(r, c), value]],
      ),
    ),
  );
const f = (formula, v, more = {}) => ({ f: formula, v, ...more });
const short = (compared) =>
  compared.causes.map((cause) => [
    cause.kind,
    `${cause.sheet}!${cause.ref}`,
    cause.places.map((place) => [place.ref, place.saved, place.atlas]),
  ]);

const PRICES = (rows) => ({
  name: "Prices",
  cells: grid([
    ["Item", "Count", "Each", "Total"],
    ...rows.map(([item, count, each, total], i) => [
      item,
      count,
      each,
      total === undefined ? null : f(`B${i + 2}*C${i + 2}`, total),
    ]),
  ]),
});

test("an error in one row stops neither the other rows nor the comparison", async () => {
  const { compared, translated } = await run([
    PRICES([
      ["Lamp", 2, 10, 20],
      ["Desk", 3, 5, 15],
      ["Chair", "many", 7, 7],
      ["Shelf", 4, 25, 101],
      ["Table", 1, 80, 80],
      ["Clock", 6, 2, 12],
      ["Rug", 1, 9, 9],
      ["Plant", 2, 4, 8],
      ["Vase", 5, 3, 15],
      ["Sofa", 1, 700, 700],
      ["Bed", 2, 300, 600],
    ]),
  ]);
  assert.ok(translated.entries[0].ok, translated.entries[0].words);
  assert.deepEqual(compared.calculated, {
    total: 11,
    compared: 11,
    same: 9,
    different: 2,
    unsaved: 0,
    changing: 0,
  });
  assert.deepEqual(short(compared), [
    ["not-a-number", "Prices!B4", [["D4", 7, VALUE]]],
  ]);
  // 4 x 25 is 100 and the file says 101: no cell accounts for it, and the result says so.
  assert.deepEqual(
    compared.unexplained.places.map((p) => [p.ref, p.saved, p.atlas]),
    [["D5", 101, 100]],
  );
  assert.equal(compared.unexplained.calculated, 1);
});

test("numbers are equal within a billionth of the larger, and no further", async () => {
  assert.equal(closeEnough(1e6, 1e6 * (1 + TOLERANCE * 0.9)), true);
  assert.equal(closeEnough(1e6, 1e6 * (1 + TOLERANCE * 1.1)), false);
  assert.equal(closeEnough(0, 0.9e-9), true);
  assert.equal(closeEnough(0, 1.1e-9), false);
  assert.equal(closeEnough(-5, 5), false);
  const { compared } = await run([
    PRICES([
      ["Lamp", 2, 500, 1000.0000009],
      ["Desk", 2, 500, 1000.0000011],
      ["Rug", 0.1, 3, 0.3],
    ]),
  ]);
  assert.equal(compared.calculated.same, 2);
  assert.deepEqual(
    compared.unexplained.places.map((p) => p.ref),
    ["D3"],
  );
});

test("the same kind of error is equal, an error against a value or nothing is not", async () => {
  const rows = [
    ["Lamp", 0, f("10/B2", "#DIV/0!", { t: "e" })],
    ["Desk", 0, f("10/B3", "#VALUE!", { t: "e" })],
    ["Rug", 0, f("10/B4", 0)],
    ["Vase", 5, f("10/B5", 2)],
  ];
  const { compared } = await run([
    { name: "S", cells: grid([["Item", "Count", "Each"], ...rows]) },
  ]);
  assert.equal(compared.calculated.same, 2);
  assert.equal(compared.calculated.different, 2);
  const places = [...compared.unexplained.places, ...placesOf(compared)];
  assert.deepEqual(
    places.map((p) => [p.ref, p.saved, p.atlas]),
    [
      ["C3", VALUE, { error: "#DIV/0!" }],
      ["C4", 0, { error: "#DIV/0!" }],
    ],
  );
});

const PEOPLE = (names) => ({
  name: "People",
  cells: grid([
    ["Person", "Hours", "City"],
    ...names.map(([name, saved], i) => [
      name,
      f(`SUMIFS(Work!C:C,Work!B:B,A${i + 2})`, saved),
      ["Bern", "Basel", "Chur"][i % 3],
    ]),
  ]),
});
const WORK = (rows) => ({
  name: "Work",
  cells: grid([["Task", "Who", "Time"], ...rows]),
});

test("a sum without rows: Excel shows 0, Atlas leaves it empty, and nothing is lost", async () => {
  const { compared } = await run([
    PEOPLE([
      ["Ada", 5],
      ["Ben", 0],
      ["Cleo", 0],
    ]),
    WORK([
      ["Draw", "Ada", 2],
      ["Build", "Ada", 3],
    ]),
  ]);
  assert.deepEqual(short(compared), [
    [
      "nothing-to-add",
      "People!B3",
      [
        ["B3", 0, null],
        ["B4", 0, null],
      ],
    ],
  ]);
  assert.equal(
    compared.causes[0].words,
    "Excel shows 0, Atlas leaves it empty: no row in Work has a number to add up here. Nothing is lost.",
  );
  assert.equal(compared.causes[0].ways, null);
  assert.deepEqual(compared.causes[0].cells, ["People!B3", "People!B4"]);
});

test("a name two rows have connects none of them, as on the server", async () => {
  const { compared } = await run([
    PEOPLE([
      ["Ada", 5],
      ["ada", 5],
      ["Ben", 4],
    ]),
    WORK([
      ["Draw", "Ada", 5],
      ["Build", "Ben", 4],
    ]),
  ]);
  assert.deepEqual(short(compared), [
    ["name-twice", "People!A2", [["B2", 5, null]]],
    ["name-twice", "People!A3", [["B3", 5, null]]],
  ]);
  assert.equal(
    compared.causes[0].words,
    "“Ada” (People A2) is the name of more than one row in People. Excel adds up the same rows for each, Atlas connects none until the names differ.",
  );
  const shown = await asServer(
    TASKS(
      [
        ["Draw", "Ada", CITY(2, "Bern")],
        ["Build", "Ben", CITY(3, "Basel")],
        ["Paint", "Cleo", CITY(4, "Chur")],
      ],
      [...CITIES, ["ada", "Biel"]],
    ),
  );
  // The cells that use the name are right; its rows in People need names of their own.
  for (const { ways } of [...compared.causes.slice(0, 1), ...shown.causes])
    assert.equal(
      ways,
      "Give the rows named “Ada” in People different names, in Excel or in Atlas afterwards, and choose the right one in the cells that name them.",
    );
  assert.match(
    shown.causes[0].words,
    /Excel shows the first of them, Atlas connects none/,
  );
});

/** Every calculated cell of the book: the server's own rules against what the comparison says. */
async function asServer(sheets) {
  const made = await run(sheets);
  assert.ok(
    made.translated.entries.every((entry) => entry.ok),
    made.translated.entries.map((entry) => entry.words).join("; "),
  );
  const server = await byServer(made.file, made.translated, made.plan);
  const places = [
    ...placesOf(made.compared),
    ...made.compared.unexplained.places,
  ];
  const { calculated, shown } = made.compared;
  assert.equal(server.size, calculated.compared + shown.compared);
  // What the comparison calls different has the server's value; the rest is what Excel saved.
  const excel = new Map(
    (await readWorkbook(made.file)).sheets.flatMap((sheet) =>
      sheet.cells.map((cell) => [
        `${sheet.name}!${cellName(cell.row, cell.column)}`,
        cell.type === "error" ? { error: cell.value } : cell.value,
      ]),
    ),
  );
  const said = new Map(excel);
  for (const place of places)
    said.set(`${place.sheet}!${place.ref}`, place.atlas);
  for (const [ref, value] of server)
    assert.deepEqual(value, said.get(ref) ?? null, ref);
  return made.compared;
}
const CITY = (r, v) => f(`XLOOKUP(B${r},People!A:A,People!B:B)`, v);
const NO_CITY = (r) => ({ ...CITY(r, "#N/A"), t: "e" });
/** Tasks with a person each, a city shown from People and `more`; People as `[name, city]`. */
const TASKS = (tasks, people, more = []) => [
  {
    name: "Tasks",
    cells: grid([["Task", "Who", "City", ...more], ...tasks]),
  },
  { name: "People", cells: grid([["Person", "City"], ...people]) },
];
const CITIES = [
  ["Ada", "Bern"],
  ["Ben", "Basel"],
  ["Cleo", "Chur"],
];
/** What a no-break space looks like in a cell. */
const HARD = "\u00a0";

test("a connected name reads as its own table writes it, as on the server", async () => {
  const compared = await asServer(
    TASKS(
      [
        [
          "Draw",
          "ada",
          CITY(2, "Bern"),
          f('B2&"x"', "adax"),
          f("D2&1", "adax1"),
        ],
        [
          "Build",
          "Ben",
          CITY(3, "Basel"),
          f('B3&"x"', "Benx"),
          f("D3&1", "Benx1"),
        ],
        [
          "Paint",
          "Cleo",
          CITY(4, "Chur"),
          f('B4&"x"', "nobody"),
          f("D4&1", "nobody1"),
        ],
      ],
      CITIES,
      ["Text", "Longer"],
    ),
  );
  assert.deepEqual(short(compared), [
    [
      "name-written",
      "Tasks!B2",
      [
        ["D2", "adax", "Adax"],
        ["E2", "adax1", "Adax1"],
      ],
    ],
  ]);
  assert.equal(
    compared.causes[0].words,
    "“ada” (Tasks B2) is written “Ada” in People. Atlas shows the name as it stands there, Excel as it stands in the cell.",
  );
  assert.match(compared.causes[0].ways, /^Correct Tasks B2 in Excel/);
  // A name spelt the same way explains nothing.
  assert.deepEqual(
    compared.unexplained.places.map((p) => p.ref),
    ["D4", "E4"],
  );
});

/** Orders with a person and a place, both connected, and one more column `extra(row)`. */
const ORDERS = (orders, extra, places = CITIES_TAX) => [
  {
    name: "Orders",
    cells: grid([
      ["Order", "Who", "Place", "Rate", "Tax", "Text"],
      ...orders.map(([order, who, place, rate, tax], i) => [
        order,
        who,
        place,
        f(`XLOOKUP(B${i + 2},People!A:A,People!B:B)`, rate),
        f(`XLOOKUP(C${i + 2},Cities!A:A,Cities!B:B)`, tax),
        extra(i + 2),
      ]),
    ]),
  },
  {
    name: "People",
    cells: grid([
      ["Name", "Rate"],
      ["Ada", 10],
      ["Bea", 20],
      ["Cem", 30],
    ]),
  },
  { name: "Cities", cells: grid(places) },
];
const CITIES_TAX = [
  ["City", "Tax"],
  ["Rome", 1],
  ["Bonn", 2],
  ["Oslo", 3],
];
const TYPED = [
  ["a", "ada", "rome", 10, 1],
  ["b", "Bea", "Bonn", 20, 2],
  ["c", "Cem", "Oslo", 30, 3],
];

test("of two names written differently, only the one that makes the difference is named", async () => {
  const saved = (list) => (formula) => (r) =>
    f(formula.replaceAll("#", r), list[r - 2]);
  const second = await asServer(
    ORDERS(TYPED, saved(["3rome", "3Bonn", "3Oslo"])("LEN(B#)&C#")),
  );
  assert.deepEqual(short(second), [
    ["name-written", "Orders!C2", [["F2", "3rome", "3Rome"]]],
  ]);
  assert.match(second.causes[0].words, /^“rome” \(Orders C2\) .* in Cities\./);
  assert.equal(second.causes[0].also, undefined);
  const first = await asServer(
    ORDERS(TYPED, saved(["ada4", "Bea4", "Cem4"])("B#&LEN(C#)")),
  );
  assert.deepEqual(short(first), [
    ["name-written", "Orders!B2", [["F2", "ada4", "Ada4"]]],
  ]);
});

test("where no single name makes the difference, all the formula reads are named", async () => {
  const compared = await asServer(
    ORDERS(TYPED, (r) =>
      f(`B${r}&C${r}`, ["adarome", "BeaBonn", "CemOslo"][r - 2]),
    ),
  );
  assert.deepEqual(short(compared), [
    ["name-written", "Orders!B2", [["F2", "adarome", "AdaRome"]]],
  ]);
  const [cause] = compared.causes;
  assert.deepEqual(cause.cells, ["Orders!B2", "Orders!C2"]);
  assert.deepEqual(
    cause.also.map((one) => [one.ref, one.holds, one.written, one.target]),
    [["C2", "rome", "Rome", { table: "c", title: "Cities" }]],
  );
  assert.equal(
    cause.words,
    "These names are written differently in the cells than in the tables they come from: “ada” (Orders B2, “Ada” in People) and “rome” (Orders C2, “Rome” in Cities). Atlas shows them as the tables write them, Excel as they stand in the cells. Together that accounts for the difference.",
  );
  assert.equal(
    cause.ways,
    "Correct Orders B2 and Orders C2 in Excel and import again. Not every one of them need matter. In Atlas nothing needs correcting.",
  );
  // Past the limit of trying, no single cell is claimed, though C2 alone makes the difference.
  const { compared: past } = await run(
    ORDERS(TYPED, (r) =>
      f(`LEN(B${r})&C${r}`, ["3rome", "3Bonn", "3Oslo"][r - 2]),
    ),
    { tries: 0 },
  );
  assert.deepEqual(
    past.causes.map((one) => [one.cells, one.count]),
    [[["Orders!B2", "Orders!C2"], 2]],
  );
});

test("over a whole table, the name that makes the difference is named, not the first one", async () => {
  // Three rows; the length of a name counts only from the second row on.
  const sheets = (names, lengthsSaved = true) => [
    {
      name: "Tasks",
      cells: grid([
        ["Task", "Who", "Count", "City", "Length", "Share"],
        ...names.map((name, i) => {
          const lengths = names.map((one, at) => (at ? one.length : 0));
          const all = lengths.reduce((sum, n) => sum + n, 0);
          const r = i + 2;
          return [
            `Task ${r}`,
            name,
            i + 1,
            { ...CITY(r, ["Bern", "Basel", "Chur"][i % 3]) },
            lengthsSaved
              ? f(`IF(C${r}>1,LEN(B${r}),0)`, lengths[i])
              : { f: `IF(C${r}>1,LEN(B${r}),0)` },
            f(`E${r}/SUM(E$2:E$${names.length + 1})`, lengths[i] / all),
          ];
        }),
      ]),
    },
    { name: "People", cells: grid([["Person", "City"], ...CITIES]) },
  ];
  const { compared } = await run(sheets(["Ada ", "Ben ", "Cleo"]));
  const written = compared.causes.filter((c) => c.kind === "name-written");
  assert.deepEqual(
    written.map((cause) => [cause.cells, cause.places.map((p) => p.ref)]),
    [[["Tasks!B3"], ["E3", "F3", "F4"]]],
  );
  // The same when the lengths were saved without a result and only the shares can tell.
  const named = async (names) => {
    const { compared: found } = await run(sheets(names, false));
    assert.equal(found.calculated.unsaved, names.length);
    return [
      found.causes
        .filter((cause) => cause.kind === "name-written")
        .map((cause) => cause.cells),
      found.unexplained.calculated > 0,
    ];
  };
  assert.deepEqual(await named(["Ada ", "Ben ", "Cleo"]), [
    [["Tasks!B3"]],
    false,
  ]);
  // Too many names to try one by one: the first are named, the others counted.
  const many = Array.from({ length: 12 }, (_, i) => `${CITIES[i % 3][0]} `);
  const { compared: more } = await run(sheets(many, false));
  assert.equal(more.unexplained.calculated, 0);
  const [all] = more.causes.filter((cause) => cause.kind === "name-written");
  assert.deepEqual(
    [all.count, all.cells.length, all.also.length, all.calculated],
    [12, 8, 7, 11],
  );
  assert.match(
    all.words,
    /“Ben ” \(Tasks B9, “Ben” in People\) and 4 more cells\. /,
  );
  assert.match(
    all.ways,
    /^Correct Tasks B2, .* Tasks B9 and 4 more cells in Excel/,
  );
});

/**
 * Tasks with names of People in B and on, a rate shown for each after them, then `more`: columns
 * `[title, (row) => formula, saved]`.
 */
const NAMED = (rows, ...more) => {
  const people = [
    ["Ada", 10],
    ["Bea", 20],
    ["Cem", 30],
    ["Dan", 40],
  ];
  const letter = (c) => cellName(0, c).slice(0, -1);
  // Excel passes over capital letters, not over spaces.
  const rate = (name) =>
    people.find(([one]) => one.toLowerCase() === name.toLowerCase())?.[1];
  return [
    {
      name: "Tasks",
      cells: grid([
        [
          "Task",
          ...rows[0].map((_, i) => `Who ${i + 1}`),
          ...rows[0].map((_, i) => `Rate ${i + 1}`),
          ...more.map(([title]) => title),
        ],
        ...rows.map((names, i) => [
          `Task ${i + 1}`,
          ...names,
          ...names.map((name, c) => {
            const text = `XLOOKUP(${letter(c + 1)}${i + 2},People!A:A,People!B:B)`;
            return rate(name)
              ? f(text, rate(name))
              : f(text, "#N/A", { t: "e" });
          }),
          ...more.map(([, formula, saved]) => f(formula(i + 2), saved[i])),
        ]),
      ]),
    },
    { name: "People", cells: grid([["Name", "Rate"], ...people]) },
  ];
};
const writtenIn = (compared) =>
  compared.causes
    .filter((cause) => cause.kind === "name-written")
    .map((cause) => [cause.cells, cause.places.map((place) => place.ref)]);
const CLEAN = [
  ["Ada", "Bea", "Cem"],
  ["Bea", "Cem", "Ada"],
];

test("one name is named only when correcting it alone makes both agree", async () => {
  // Only B2 typed gives 7, and all but B2 typed gives Atlas's 8. D2 plays no part.
  const alone = await asServer(
    NAMED(
      [["Ada ", "Bea ", "Cem "], ...CLEAN],
      [
        "Points",
        (r) => `IF(LEN(B${r})=4,IF(LEN(C${r})>LEN(D${r}),9,7),8)`,
        [7, 8, 8],
      ],
    ),
  );
  assert.deepEqual(writtenIn(alone), [[["Tasks!B2"], ["H2"]]]);
});

test("names are listed together when several would do, or one passes only one try", async () => {
  // B2 or C2 would do, so neither is said to be the one.
  const either = await asServer(
    NAMED(
      [["Ada ", "Bea ", "Cem "], ...CLEAN],
      ["Points", (r) => `LEN(B${r})+LEN(C${r})-LEN(D${r})`, [4, 3, 3]],
    ),
  );
  assert.deepEqual(writtenIn(either), [
    [["Tasks!B2", "Tasks!C2", "Tasks!D2"], ["H2"]],
  ]);
  for (const points of [
    // All but B2 typed gives Atlas's 3, but B2 alone typed gives 2, not Excel's 1.
    (r) => `IF(LEN(B${r})=4,IF(LEN(C${r})=4,1,2),3)`,
    // B2 alone typed gives Excel's 1, but all but B2 typed gives 2, not Atlas's 3.
    (r) => `IF(LEN(B${r})=4,1,IF(LEN(C${r})=4,2,3))`,
  ]) {
    const half = await asServer(
      NAMED(
        [
          ["Ada ", "Bea "],
          ["Bea", "Cem"],
          ["Cem", "Ada"],
        ],
        ["Points", points, [1, 3, 3]],
      ),
    );
    assert.deepEqual(writtenIn(half), [[["Tasks!B2", "Tasks!C2"], ["F2"]]]);
  }
});

test("another spelling is no cause when the names as typed do not give Excel's value", async () => {
  const other = await asServer(
    NAMED(
      [["Ada "], ["Bea"], ["Cem"]],
      ["Length", (r) => `LEN(B${r})`, [99, 3, 3]],
    ),
  );
  assert.deepEqual(writtenIn(other), []);
  assert.deepEqual(
    other.unexplained.places.map((place) => place.ref),
    ["D2"],
  );
});

test("a name of its own and names listed together are causes apart", async () => {
  const shares = await asServer(
    NAMED(
      [["Ada "], ["Ada "], ["Cem"], ["Dan"]],
      ["Length", (r) => `LEN(B${r})`, [4, 4, 3, 3]],
      ["Share", (r) => `D${r}/SUM(D$2:D$5)`, [4 / 14, 4 / 14, 3 / 14, 3 / 14]],
    ),
  );
  assert.deepEqual(writtenIn(shares), [
    [
      ["Tasks!B2", "Tasks!B3"],
      ["E2", "E3", "E4", "E5"],
    ],
    [
      ["Tasks!B2", "Tasks!B3"],
      ["D2", "D3"],
    ],
  ]);
  const [together, own] = shares.causes.filter(
    (cause) => cause.kind === "name-written",
  );
  assert.match(together.ways, /^Correct Tasks B2 and Tasks B3 in Excel/);
  assert.equal(together.also.length, 1);
  assert.equal(own.also, undefined);
  assert.equal(
    own.words,
    "“Ada ” (Tasks B2 and 1 more cell) is written “Ada” in People. Atlas shows the name as it stands there, Excel as it stands in the cell.",
  );
  assert.equal(
    own.ways,
    "Correct Tasks B2 and 1 more cell in Excel and import again. In Atlas nothing needs correcting.",
  );
});

const both = (saved) => ["Both", (r) => `B${r}&C${r}`, saved];

test("two cells with the same spelling are not the cause of one of them", async () => {
  const pairs = await asServer(
    NAMED(
      [
        ["ada", "ada"],
        ["ada", "Cem"],
        ["Bea", "Dan"],
      ],
      both(["adaada", "adaCem", "BeaDan"]),
    ),
  );
  assert.deepEqual(writtenIn(pairs), [
    [["Tasks!B2", "Tasks!C2"], ["F2"]],
    [["Tasks!B3"], ["F3"]],
  ]);
});

test("names listed together are one cause only for the same cells", async () => {
  const sets = await asServer(
    NAMED(
      [
        ["ada", "bea"],
        ["ada", "bea"],
        ["ADA", "BEA"],
        ["Cem", "Dan"],
      ],
      both(["adabea", "adabea", "ADABEA", "CemDan"]),
    ),
  );
  assert.deepEqual(writtenIn(sets), [
    [["Tasks!B2", "Tasks!C2"], ["F2"]],
    [["Tasks!B3", "Tasks!C3"], ["F3"]],
    [["Tasks!B4", "Tasks!C4"], ["F4"]],
  ]);
});

test("one cause covers cells with exactly the same spelling, and counts them", async () => {
  const compared = await asServer(
    NAMED(
      [["ada"], ["ADA"], ["ada"], ["Eve"], ["Eve"], ["eve"], ["Bea"]],
      [
        "Text",
        (r) => `B${r}&"!"`,
        ["ada!", "ADA!", "ada!", "Eve!", "Eve!", "eve!", "Bea!"],
      ],
    ),
  );
  assert.deepEqual(
    compared.causes.map((cause) => [cause.kind, cause.cells, cause.count]),
    [
      ["name-written", ["Tasks!B2", "Tasks!B4"], 2],
      ["name-missing", ["Tasks!B5", "Tasks!B6"], 2],
      ["name-written", ["Tasks!B3"], 1],
      ["name-missing", ["Tasks!B7"], 1],
    ],
  );
  const missing = compared.causes[1];
  assert.match(
    missing.words,
    /^“Eve” \(Tasks B5 and 1 more cell\) is not in People,/,
  );
  assert.match(missing.ways, /^Correct Tasks B5 and 1 more cell in Excel/);
});

test("a column that connects two tables cannot be added up, as on the server", async () => {
  const compared = await asServer([
    {
      name: "Codes",
      cells: grid([
        ["Code", "Sum"],
        ...[101, 102, 103].map((code, i) => [
          code,
          f(`SUMIFS(Work!B:B,Work!B:B,A${i + 2})`, code),
        ]),
      ]),
    },
    {
      name: "Work",
      cells: grid([
        ["Task", "Code"],
        ["Draw", 101],
        ["Build", 102],
        ["Paint", 103],
      ]),
    },
  ]);
  assert.deepEqual(
    compared.unexplained.places.map((p) => [
      p.ref,
      p.saved,
      p.atlas,
      p.message,
    ]),
    [101, 102, 103].map((code, i) => [
      `B${i + 2}`,
      code,
      VALUE,
      "These values cannot be added up",
    ]),
  );
});

test("the latest date is worked out, a sum of dates is refused, as on the server", async () => {
  const names = ["Ada", "Bea", "Cem", "Dan"];
  const {
    file,
    plan: made,
    translated,
    compared,
  } = await run([
    {
      name: "People",
      cells: grid([
        ["Person", "Latest", "After", "Sum", "City"],
        ...names.map((name, i) => [
          name,
          f(`_xlfn.MAXIFS(Work!D:D,Work!B:B,A${i + 2})`, 46001 + i),
          f(`B${i + 2}+1`, 46002 + i),
          f(`SUMIFS(Work!D:D,Work!B:B,A${i + 2})`, 46001 + i),
          ["Bern", "Basel", "Chur"][i % 3],
        ]),
      ]),
    },
    {
      name: "Work",
      cells: grid([
        ["Task", "Who", "Start", "Next"],
        ...names.map((name, i) => [
          `Task ${i}`,
          name,
          { v: 46000 + i, s: STYLE.date },
          f(`C${i + 2}+1`, 46001 + i),
        ]),
      ]),
    },
    {
      // Latest and After are dates themselves, so they cannot be added up either.
      name: "Cities",
      cells: grid([
        ["City", "Region", "Of latest", "Of after"],
        ...["Bern", "Basel", "Chur"].map((city, i) => [
          city,
          ["West", "North", "East"][i],
          f(
            `SUMIFS(People!B:B,People!E:E,A${i + 2})`,
            [92005, 46002, 46003][i],
          ),
          f(
            `SUMIFS(People!C:C,People!E:E,A${i + 2})`,
            [92007, 46003, 46004][i],
          ),
        ]),
      ]),
    },
  ]);
  assert.deepEqual(
    translated.entries.filter((entry) => !entry.ok).map((entry) => entry.words),
    [],
  );
  assert.deepEqual(compared.causes, []);
  assert.deepEqual(
    compared.unexplained.places
      .map((p) => [`${p.sheet} ${p.ref}`, p.atlas])
      .sort(),
    [
      ...["C", "D"].flatMap((col) => [2, 3, 4].map((r) => `Cities ${col}${r}`)),
      ...names.map((_, i) => `People D${i + 2}`),
    ].map((place) => [place, VALUE]),
  );
  assert.equal(compared.calculated.same, 12);
  // The server writes a date as its day.
  const server = await byServer(file, translated, made);
  const day = (serial) => serialToIso(serial);
  names.forEach((_, i) => {
    assert.equal(server.get(`People!B${i + 2}`), day(46001 + i));
    assert.equal(server.get(`People!C${i + 2}`), day(46002 + i));
    assert.deepEqual(server.get(`People!D${i + 2}`), VALUE);
  });
  for (const r of [2, 3, 4])
    for (const col of ["C", "D"])
      assert.deepEqual(server.get(`Cities!${col}${r}`), VALUE);
});

test("no two causes share an id, however long their names", async () => {
  const long = "x".repeat(600);
  const { compared } = await run(
    TASKS(
      [
        ["Draw", `${long}a`, CITY(2, "Bern")],
        ["Build", `${long}b`, CITY(3, "Basel")],
        ["Paint", "Cleo", CITY(4, "Chur")],
      ],
      CITIES,
    ),
  );
  assert.deepEqual(
    compared.causes.map((cause) => [cause.kind, cause.ref]),
    [
      ["name-missing", "B2"],
      ["name-missing", "B3"],
    ],
  );
  assert.equal(new Set(compared.causes.map((cause) => cause.id)).size, 2);
});

test("a sum over a shown column has the row limit, a sum over a plain one has none", async () => {
  const sheets = (source) => [
    {
      name: "People",
      cells: grid([
        ["Person", "Rate", "Sum"],
        ...["Ada", "Ben", "Cleo"].map((name, i) => [
          name,
          10,
          f(`SUMIFS(Work!${source}:${source},Work!B:B,A${i + 2})`, 10),
        ]),
      ]),
    },
    {
      name: "Work",
      cells: grid([
        ["Task", "Who", "Time", "Rate"],
        ...["Ada", "Ben", "Cleo"].map((name, i) => [
          `Task ${i}`,
          name,
          10,
          f(`XLOOKUP(B${i + 2},People!A:A,People!B:B)`, 10),
        ]),
      ]),
    },
  ];
  const leftOf = async (source) =>
    (await run(sheets(source), { together: 2 })).compared.left.map(
      (one) => one.label,
    );
  // The server reads the connected rows itself for the one, and leaves the other to the database.
  await asServer(sheets("D"));
  assert.deepEqual(await leftOf("D"), ["Sum"]);
  await assert.rejects(
    asServer(sheets("C")),
    /the database works this out itself/,
  );
  assert.deepEqual(await leftOf("C"), []);
  // The server's own limit cannot be widened.
  const count = 100_001;
  const many = sheets("D");
  const work = [["Task", "Who", "Time", "Rate"]];
  for (let r = 2; r <= count + 1; r += 1)
    work.push([
      `Task ${r}`,
      "Ada",
      10,
      f(`XLOOKUP(B${r},People!A:A,People!B:B)`, 10),
    ]);
  many[1].cells = grid(work);
  const { compared } = await run(many, { together: 1_000_000 });
  assert.deepEqual(
    compared.left.map((one) => one.label),
    ["Sum"],
  );
});

test("everything agrees only when nothing at all is open", async () => {
  const rows = [
    ["Lamp", 1, 1, 1],
    ["Desk", 2, 1, 2],
    ["Sofa", 3, 1, 3],
  ];
  const good = await run([PRICES(rows)]);
  assert.equal(good.compared.agrees, true);
  const total = PRICES(rows);
  Object.assign(total.cells, { A5: "Total", D5: f("SUM(D2:D4)", 777) });
  const { compared } = await run([total]);
  assert.deepEqual(
    [compared.complete, compared.calculated.different, compared.agrees],
    [true, 0, false],
  );
  assert.deepEqual(
    compared.unchecked.map((one) => one.words),
    ["Sum at the bottom of Total (Prices D5) was not compared."],
  );
  const wrong = [["Lamp", 1, 1, 5], ...rows.slice(1)];
  assert.equal((await run([PRICES(wrong)])).compared.agrees, false);
  const open = await run([PRICES(rows)], { cells: 5 });
  assert.equal(open.compared.agrees, false);
  const unsaved = [["Lamp", 1, 1, 1], ...rows.slice(1)];
  const unread = PRICES(unsaved);
  delete unread.cells.D2.v;
  const saved = await run([unread]);
  assert.equal(saved.compared.calculated.unsaved, 1);
  assert.equal(saved.compared.agrees, false);
  // Nothing calculated, nothing compared: no agreement to speak of.
  const none = await run([
    PRICES(rows.map(([item, count, each]) => [item, count, each])),
  ]);
  assert.equal(none.compared.agrees, false);
});

const PERSONS = Array.from({ length: 130 }, (_, i) => `Person ${i}`);
/** Their hours added up in a block; from its second row on, `odd` cells are typed. */
const BLOCK = (odd, before = []) => [
  ...before,
  { name: "People", cells: grid([["Person"], ...PERSONS.map((n) => [n])]) },
  WORK(PERSONS.map((n, i) => [`Task ${i}`, n, 5])),
  {
    name: "Overview",
    cells: grid([
      ["Person", "Hours"],
      ...PERSONS.map((n, i) => [
        n,
        i > 0 && i <= odd ? 9 : f(`SUMIFS(Work!C:C,Work!B:B,A${i + 2})`, 5),
      ]),
    ]),
  },
];

test("odd cells of a block are counted, and a list that was cut says at least", async () => {
  const said = async (...given) =>
    (await run(BLOCK(...given))).compared.unchecked
      .at(-1)
      .words.split("in People. ")[1];
  assert.equal(
    await said(3),
    "Overview B3 and 2 more cells there do not follow its formula.",
  );
  assert.equal(
    await said(60),
    "Overview B3 and at least 49 more cells there do not follow its formula.",
  );
  // More than 500 single cells of another sheet stand before the block.
  const letters = "CDEFGHIJKLMN";
  const wide = {
    name: "Early",
    cells: grid([
      ["Item", "Count", ...[...letters].map((c) => `Col ${c}`)],
      ...Array.from({ length: 120 }, (_, i) => [
        `Item ${i}`,
        i,
        ...[...letters].map((_, c) =>
          i > 0 && i <= 50 ? 7 : f(`B${i + 2}*${c + 2}`, i * (c + 2)),
        ),
      ]),
    ]),
  };
  const early = await run(BLOCK(3, [wide]));
  assert.ok(early.translated.moreEntries > 0);
  assert.equal(
    await said(3, [wide]),
    "Overview B3 and 2 more cells there do not follow its formula.",
  );
});

test("a list that was cut says there may be more when the formula is not the first cell's", async () => {
  // Only B2 differs, so the list of what differs from it was cut and says little about the rest.
  for (const rows of [60, 130]) {
    const sheets = BLOCK(0);
    for (const [name, sheet] of [
      ["People", sheets[0]],
      ["Overview", sheets.at(-1)],
    ])
      for (let r = rows + 2; r <= 131; r += 1)
        for (const column of name === "People" ? ["A"] : ["A", "B"])
          delete sheet.cells[`${column}${r}`];
    sheets.at(-1).cells.B2 = f("SUMIFS(Work!C:C,Work!B:B,A2)*2", 10);
    const { unchecked } = (await run(sheets)).compared;
    assert.match(
      unchecked.at(-1).words,
      /in People\. Overview B2 there does not follow its formula; there may be more\.$/,
    );
    assert.deepEqual(unchecked.at(-1).cells, ["Overview!B2"]);
  }
});

test("a row named with a no-break space is not found, as on the server", async () => {
  const people = [[`Ada${HARD}`, "Bern"], ...CITIES.slice(1)];
  const rest = [
    ["Build", "Ben", CITY(3, "Basel")],
    ["Paint", "Cleo", CITY(4, "Chur")],
  ];
  // In both tables, so Excel finds it; then in the row's own name only.
  for (const [who, city, saved] of [
    [`Ada${HARD}`, CITY(2, "Bern"), "Bern"],
    ["Ada", CITY(2, "Bern"), "Bern"],
  ]) {
    const compared = await asServer(
      TASKS([["Draw", who, city], ...rest], people),
    );
    assert.deepEqual(short(compared), [
      ["name-hidden", "People!A2", [["C2", saved, null]]],
    ]);
    assert.match(
      compared.causes[0].words,
      /^“Ada” \(People A2\) has a sign at the start or end that looks like a space/,
    );
    assert.match(compared.causes[0].ways, /^Correct People A2 in Excel/);
  }
  // Only where it is typed: Atlas finds the row, Excel does not.
  const typed = await asServer(
    TASKS([["Draw", `Ada${HARD}`, NO_CITY(2)], ...rest], CITIES),
  );
  assert.deepEqual(short(typed), [
    ["name-spaces", "Tasks!B2", [["C2", { error: "#N/A" }, "Bern"]]],
  ]);
  // Added up by that name: the same cell is to blame.
  const { compared } = await run([
    PEOPLE([
      [`Ada${HARD}`, 5],
      ["Ben", 4],
    ]),
    WORK([
      ["Draw", `Ada${HARD}`, 5],
      ["Build", "Ben", 4],
    ]),
  ]);
  assert.deepEqual(short(compared), [
    ["name-hidden", "People!A2", [["B2", 5, null]]],
  ]);
});

test("a space too many is named in the cell that has it", async () => {
  const compared = await asServer(
    TASKS(
      [
        ["Draw", "Ada", NO_CITY(2)],
        ["Build", "Ben ", NO_CITY(3)],
        ["Paint", "Cleo", CITY(4, "Chur")],
      ],
      [["Ada ", "Bern"], ...CITIES.slice(1)],
    ),
  );
  assert.deepEqual(
    compared.causes.map((cause) => [cause.words, cause.ways]),
    [
      [
        "“Ben ” (Tasks B3) has a space at the start or end that the same name in People does not have. Excel does not find it, Atlas does.",
        "Correct Tasks B3 in Excel and import again. In Atlas nothing needs correcting.",
      ],
      [
        "“Ada ” (People A2) has a space at the start or end that the same name in Tasks does not have. Excel does not find it, Atlas does.",
        "Correct People A2 in Excel and import again. In Atlas nothing needs correcting.",
      ],
    ],
  );
});

test("a cell is blamed for an error only when the error names it", async () => {
  const list = {
    after:
      '<dataValidations count="1"><dataValidation type="list" sqref="B2:B9"><formula1>"open,done"</formula1></dataValidation></dataValidations>',
  };
  const rows = Array.from({ length: 8 }, (_, i) => [
    `Item ${i}`,
    i === 2 ? "closed" : "open",
    i === 2 ? 0 : 2,
    f(`IF(B${i + 2}="x",0,10/C${i + 2})`, 5),
  ]);
  const { compared, plan: made } = await run([
    {
      name: "S",
      cells: grid([["Item", "State", "Count", "Each"], ...rows]),
      ...list,
    },
  ]);
  assert.equal(made.tables[0].columns[1].type, "choice");
  assert.deepEqual(compared.causes, []);
  assert.deepEqual(
    compared.unexplained.places.map((p) => [p.ref, p.saved, p.atlas]),
    [["D4", 5, { error: "#DIV/0!" }]],
  );
  // A long text is cut in the message and still found.
  const long = "a text of more than twenty-four letters";
  const other = await run([
    PRICES([
      ...Array.from({ length: 8 }, (_, i) => [`Item ${i}`, 1, 2, 2]),
      ["Last", long, 2, 2],
    ]),
  ]);
  assert.deepEqual(short(other.compared), [
    ["not-a-number", "Prices!B10", [["D10", 2, VALUE]]],
  ]);
});

test("totals rows and added-up blocks are said not to be compared, with their odd cells", async () => {
  const time = (r) => `SUMIFS(Work!C:C,Work!B:B,A${r})`;
  const { compared } = await run([
    {
      name: "People",
      cells: grid([
        ["Person", "Budget", "City"],
        ["Ada", 10, "Bern"],
        ["Ben", 20, "Basel"],
        ["Cleo", 30, "Chur"],
        ["Total", f("SUM(B2:B4)", 61)],
      ]),
    },
    WORK([
      ["Draw", "Ada", 5],
      ["Build", "Ben", 7],
      ["Paint", "Cleo", 9],
    ]),
    {
      name: "Overview",
      cells: grid([
        ["Person", "Hours"],
        ["Ada", f(time(2), 5)],
        ["Ben", 999],
        ["Cleo", f(`${time(4)}*2`, 18)],
      ]),
    },
  ]);
  assert.equal(compared.calculated.total, 0);
  assert.deepEqual(
    compared.unchecked.map(({ label, cells, words }) => [label, cells, words]),
    [
      [
        "Budget",
        [],
        "Sum at the bottom of Budget (People B5) was not compared.",
      ],
      [
        "Hours",
        ["Overview!B3", "Overview!B4"],
        "Hours (from Overview B2) was not compared: Atlas works it out in People. Overview B3 and 1 more cell there do not follow its formula.",
      ],
    ],
  );
});

test("what depends on how many rows Atlas reads together is not compared", async () => {
  const half = (r) => f(`C${r}/2`, 1);
  const sheets = [
    {
      name: "People",
      cells: grid([
        ["Person", "Hours", "Twice", "City"],
        ...["Ada", "Ben", "Cleo"].map((name, i) => [
          name,
          f(`SUMIFS(Work!D:D,Work!B:B,A${i + 2})`, 1),
          f(`B${i + 2}*2`, 2),
          "Bern",
        ]),
      ]),
    },
    {
      name: "Work",
      cells: grid([
        ["Task", "Who", "Time", "Half"],
        ["Draw", "Ada", 2, half(2)],
        ["Build", "Ben", 2, half(3)],
        ["Paint", "Cleo", 2, half(4)],
      ]),
    },
  ];
  const whole = await run(sheets, { together: 3 });
  assert.equal(whole.compared.calculated.same, 9);
  assert.equal(whole.compared.complete, true);
  // One row for each person, three together: more than Atlas may read at once.
  const { compared } = await run(sheets, { together: 2 });
  assert.equal(compared.complete, false);
  const { total, same, different } = compared.calculated;
  assert.deepEqual([total, same, different], [9, 3, 0]);
  assert.deepEqual(
    compared.left.map(({ label, cells, words }) => [label, cells, words]),
    [
      [
        "Hours",
        3,
        "Hours was not compared: it adds up more than 2 rows, and Atlas may show an error instead.",
      ],
      [
        "Twice",
        3,
        "Twice was not compared, because it reads Hours, which was not compared.",
      ],
    ],
  );
  const share = await run(
    [
      {
        name: "S",
        cells: grid([
          ["Item", "Count", "Share"],
          ...[1, 2, 5].map((n, i) => [
            `Item ${n}`,
            n,
            f(`B${i + 2}/SUM(B$2:B$4)`, n / 8),
          ]),
        ]),
      },
    ],
    { together: 2 },
  );
  assert.deepEqual(
    share.compared.left.map(({ words }) => words),
    [
      "Share was not compared: it reads all rows of a table with more than 2, and Atlas may show an error instead.",
    ],
  );
  assert.equal(share.compared.calculated.compared, 0);
});

test("a formula saved without a result is counted apart, and so is one that changes every day", async () => {
  const saved = await run([
    {
      name: "S",
      cells: grid([
        ["Item", "Count", "Double"],
        ["Lamp", 1, f("B2*2", 2)],
        ["Desk", 2, { f: "B3*2" }],
        ["Rug", 3, f("B4*2", 6)],
      ]),
    },
  ]);
  assert.deepEqual(saved.compared.calculated, {
    total: 3,
    compared: 2,
    same: 2,
    different: 0,
    unsaved: 1,
    changing: 0,
  });
  const daily = await run([
    {
      name: "S",
      cells: grid([
        ["Item", "Start", "Age", "Twice"],
        ...[2, 3, 4].map((row) => [
          `Item ${row}`,
          { v: 46000 + row, s: STYLE.date },
          f(`TODAY()-B${row}`, 1),
          f(`C${row}*2`, 2),
        ]),
      ]),
    },
  ]);
  assert.ok(
    daily.translated.entries.every((entry) => entry.ok),
    daily.translated.entries.map((entry) => entry.words).join("; "),
  );
  assert.equal(daily.compared.calculated.changing, 6);
  assert.equal(daily.compared.calculated.compared, 0);
});

test("dates are compared by day, also in a file that counts from 1904", async () => {
  for (const date1904 of [false, true]) {
    const { compared, translated } = await run(
      [
        {
          name: "S",
          cells: grid([
            ["Item", "Start", "Same day"],
            ...[2, 3, 4].map((row) => [
              `Item ${row}`,
              { v: 44000 + row, s: STYLE.date },
              f(`B${row}`, row === 4 ? 44005 : 44000 + row, { s: STYLE.date }),
            ]),
          ]),
        },
      ],
      {},
      { date1904 },
    );
    assert.ok(translated.entries[0].ok, translated.entries[0].words);
    assert.equal(compared.calculated.same, 2, `1904: ${date1904}`);
    // Serial 44004 is 2020-06-22 counted from 1900, and 1462 days later from 1904.
    const [place] = compared.unexplained.places;
    assert.deepEqual(
      [place.saved, place.atlas],
      date1904 ? ["2024-06-24", "2024-06-23"] : ["2020-06-23", "2020-06-22"],
    );
  }
});

test("percentages are compared as Atlas keeps them", async () => {
  const { compared, plan: made } = await run([
    {
      name: "S",
      cells: grid([
        ["Item", "Part", "All", "Share"],
        ["Lamp", 1, 4, f("B2/C2", 0.25, { s: STYLE.percent })],
        ["Desk", 1, 2, f("B3/C3", 0.5, { s: STYLE.percent })],
        ["Rug", 3, 4, f("B4/C4", 0.7, { s: STYLE.percent })],
      ]),
    },
  ]);
  assert.equal(made.tables[0].columns[3].scale, 100);
  assert.equal(compared.calculated.same, 2);
  assert.deepEqual(
    compared.unexplained.places.map((p) => [p.saved, p.atlas]),
    [[70, 75]],
  );
});

test("lists of differences end at a limit, the counts never do", async () => {
  const rows = Array.from({ length: 50 }, (_, i) => [`Item ${i}`, "x", 1, 1]);
  const { compared } = await run(
    [PRICES([...rows, ...rows.map(([n]) => [`${n} b`, 2, 1, 2])])],
    { places: 3, causes: 4 },
  );
  const listed = compared.causes.reduce((sum, c) => sum + c.calculated, 0);
  assert.equal(compared.causes.length <= 4, true);
  assert.equal(
    listed + compared.moreCauses.calculated + compared.unexplained.calculated,
    compared.calculated.different,
  );
});

test("causes past the ones held in memory are still counted", async () => {
  const many = 10_050;
  const { compared } = await run(
    TASKS(
      Array.from({ length: many }, (_, i) => [
        `Task ${i}`,
        `Nobody ${i}`,
        CITY(i + 2, "Bern"),
      ]),
      CITIES,
    ),
    { causes: 5 },
  );
  assert.equal(compared.shown.different, many);
  assert.equal(compared.causes.length, 5);
  assert.deepEqual(compared.moreCauses, {
    causes: many - 5,
    calculated: 0,
    shown: many - 5,
  });
});

test("a file past the limit says what was compared of how many", async () => {
  const sheet = PRICES([
    ["Lamp", 2, 10, 20],
    ["Desk", 3, 5, 15],
  ]);
  // The total and the two columns it reads: three columns of two rows.
  const whole = await run([sheet], { cells: 6 });
  assert.equal(whole.compared.complete, true);
  const { compared } = await run([sheet], { cells: 5 });
  assert.equal(compared.complete, false);
  assert.deepEqual(
    [compared.calculated.compared, compared.calculated.total],
    [0, 2],
  );
  assert.deepEqual(
    compared.left.map(({ label, cells }) => [label, cells]),
    [["Total", 2]],
  );
  assert.match(compared.left[0].words, /^Total was not compared/);
});

test("a large file: each sheet is read once and each row a fixed number of times", async () => {
  const people = Array.from({ length: 1500 }, (_, i) => [`Person ${i}`, 6]);
  const work = Array.from({ length: 4500 }, (_, i) => [
    `Task ${i}`,
    `Person ${i % 1500}`,
    2,
  ]);
  const file = makeBook([PEOPLE(people), WORK(work)]);
  const made = await analyseWorkbook(file);
  const reads = new Map();
  let largest = 0;
  const compared = await compareWorkbook(file, made, translatePlan(made), {
    open: async (...given) => {
      const book = await openWorkbook(...given);
      return {
        ...book,
        readSheet: (index, options) => {
          reads.set(index, (reads.get(index) ?? 0) + 1);
          return book.readSheet(index, {
            ...options,
            onRows: (rows) => {
              largest = Math.max(largest, rows.length);
              return options.onRows(rows);
            },
          });
        },
      };
    },
  });
  assert.deepEqual(compared.calculated, {
    total: 1500,
    compared: 1500,
    same: 1500,
    different: 0,
    unsaved: 0,
    changing: 0,
  });
  assert.deepEqual(
    [...reads],
    [
      [0, 1],
      [1, 1],
    ],
  );
  assert.ok(largest <= 1000, `${largest} rows at once`);
});

test("names a script could trip over are only names", async () => {
  const { compared } = await run([
    PEOPLE([
      ["__proto__", 2],
      ["constructor", 3],
      ["toString", 0],
    ]),
    WORK([
      ["Draw", "__proto__", 2],
      ["Build", "constructor", 3],
    ]),
  ]);
  assert.equal(compared.calculated.same, 2);
  assert.deepEqual(short(compared), [
    ["nothing-to-add", "People!B4", [["B4", 0, null]]],
  ]);
});

test("a file that cannot be read gives an error, never a comparison", async () => {
  const broken = await compareWorkbook(
    new Uint8Array([1, 2, 3]),
    plan,
    translation,
  );
  assert.ok(broken.error);
  assert.equal(broken.complete, false);
});
