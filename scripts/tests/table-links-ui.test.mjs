/**
 * DG-586: what the table page knows about links: the entries of a linked cell and their words,
 * typed names, the columns with what the server said of them, what a linked table can show here,
 * the "Add up" sentence's first choice and result, the picker's list, the offers to connect, and
 * the way from a row to the row it names and back.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-links-ui.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { createTableGraph } from "../../server/managed/table-links.mjs";
import { TABLE_LIMIT_DEFAULTS } from "../../server/managed/table-rows.mjs";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const { act, createElement: h, useState } = await import("react");
const NO_ROWS = [];
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}src/managed/tables/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const links = await load("table-links.ts");
const linked = await load("table-linked-tables.ts");
const card = await load("table-column-links.tsx");
const visit = await load("table-row-visit.tsx");
const connect = await load("table-connect.tsx");
const picker = await load("table-cell-link-picker.tsx");
const client = await load("table-client.ts");
const editors = await load("table-cell-editors.tsx");

const SUPPLIERS = {
  id: "t-sup",
  title: "Suppliers",
  columns: [
    { key: "name", label: "Supplier", type: "text" },
    { key: "phone", label: "Phone", type: "text" },
    { key: "rate", label: "Day rate", type: "number" },
    { key: "contact", label: "Contact", type: "text" },
    { key: "parent", label: "Parent", type: "link", table: "ws/t-sup" },
  ],
};
const HERE = [
  { key: "point", label: "Point", type: "text" },
  { key: "sup", label: "Supplier", type: "link", table: "ws/t-sup" },
  {
    key: "phone",
    label: "Phone",
    type: "lookup",
    via: "sup",
    column: "phone",
  },
  { key: "due", label: "Due", type: "date" },
];
const ALDER = { id: "s1", text: "Alder & Co" };
const DELTA = { id: "s2", text: "Delta Works", deleted: true };

test("a linked cell reads as its names; the same rows are the same value", () => {
  assert.deepEqual(links.linkEntries(undefined), []);
  assert.deepEqual(links.linkEntries([ALDER, DELTA]), [ALDER, DELTA]);
  assert.match(links.linkText([ALDER, DELTA]), /Alder & Co.*Delta Works/);
  // A deleted row without a name adds no separator.
  const nameless = { ...DELTA, text: "" };
  assert.equal(links.linkText([ALDER, nameless]), "Alder & Co");
  assert.equal(links.linkText([nameless, ALDER]), "Alder & Co");
  assert.equal(links.linkText([nameless]), "");
  assert.equal(links.sameLinks([ALDER], [{ ...ALDER }]), true);
  assert.equal(links.sameLinks([ALDER], [DELTA]), false);
  assert.equal(links.sameLinks([ALDER], []), false);
  // The server's answer to a typed name is the row; another name typed since is not answered.
  assert.equal(links.answersLinks([{ text: "alder & co" }], [ALDER]), true);
  assert.equal(links.answersLinks([{ text: "Delta" }], [ALDER]), false);
});

test("typed text is one name, or each name between semicolons when a cell takes several", () => {
  const one = { key: "sup", type: "link" };
  assert.equal(links.parseLinkText(one, " Alder; Co "), "Alder; Co");
  const many = { ...one, many: true };
  assert.deepEqual(links.parseLinkText(many, "Alder; Delta;; alder "), [
    "Alder",
    "Delta",
  ]);
  assert.equal(links.parseLinkText(many, " ; "), null);
});

test("a shown column is drawn as what it shows; one nothing was said of stays the same object", () => {
  const next = links.withLinked(
    HERE,
    { phone: { type: "number", many: true } },
    ["sup"],
  );
  assert.equal(next[0], HERE[0]);
  assert.equal(next[1].closed, true);
  const drawn = links.drawnColumn(next[2]);
  assert.deepEqual([drawn.type, drawn.many], ["number", true]);
  assert.equal(links.drawnColumn(HERE[0]), HERE[0]);
  assert.equal(links.drawnColumn(HERE[2]).type, "text");
  assert.equal(links.withLinked(HERE, {}, []), HERE);
});

test("a value that cannot be worked out keeps its reason, and shows only a known code", () => {
  const hidden = links.cellProblem({ error: "hidden-source", message: "Why" });
  assert.deepEqual(hidden, { error: "hidden-source", message: "Why" });
  assert.equal(links.problemText(hidden), "");
  assert.equal(
    links.problemText(links.cellProblem({ error: "#REF!" })),
    "#REF!",
  );
  assert.equal(links.cellProblem([ALDER]), null);
  assert.equal(links.cellProblem("x"), null);
});

test("a cell draws a deleted row's name as deleted, and an unmatched name apart from a link", () => {
  const draw = (value) =>
    renderToStaticMarkup(
      h(editors.CellView, { column: { ...HERE[1], many: true }, raw: value }),
    );
  assert.match(draw([DELTA]), /Delta Works/);
  assert.match(draw([DELTA]), /deleted/);
  // A published copy keeps no name of a row that is gone.
  assert.match(draw([{ ...DELTA, text: "" }]), />Deleted row</);
  assert.doesNotMatch(draw([ALDER]), /deleted/);
  assert.notEqual(
    draw([{ text: "Alder & Co" }]),
    draw([ALDER]),
    "a name without a row is marked",
  );
});

test("a link offers the other table's columns, never the row's name or a link, and says what is shown", () => {
  const choices = linked.showChoices(HERE[1], SUPPLIERS, HERE);
  assert.deepEqual(
    choices.map((c) => [c.column.key, c.shown?.key ?? null]),
    [
      ["phone", "phone"],
      ["rate", null],
      ["contact", null],
    ],
  );
  assert.equal(
    linked.shownLabel(HERE[1], SUPPLIERS.columns[2], HERE),
    "Day rate",
  );
  assert.equal(
    linked.shownLabel(HERE[1], SUPPLIERS.columns[1], HERE),
    "Supplier phone",
  );
  assert.equal(linked.shownAfter(HERE[1], HERE), "phone");
});

test("a new column's name finds columns of linked tables that are not shown yet", () => {
  const tables = new Map([[SUPPLIERS.id, SUPPLIERS]]);
  assert.deepEqual(
    linked.nameSuggestions("Cont", HERE, tables).map((s) => s.column.key),
    ["contact"],
  );
  assert.deepEqual(linked.nameSuggestions("pho", HERE, tables), []);
  assert.deepEqual(linked.nameSuggestions("c", HERE, tables), []);
});

test("a shown value leads to its row only when exactly one live row is linked", () => {
  const at = (cells) =>
    linked.shownFromRow(HERE[2], { id: "r", version: 1, cells }, HERE);
  assert.deepEqual(at({ sup: [ALDER, DELTA] }), {
    tableId: "t-sup",
    rowId: "s1",
  });
  assert.equal(at({ sup: [DELTA] }).rowId, null);
  assert.equal(at({ sup: [ALDER, { id: "s3", text: "C" }] }).rowId, null);
  assert.equal(
    linked.shownFromRow(HERE[2], undefined, [
      { ...HERE[1], closed: true },
      HERE[2],
    ]),
    null,
  );
});

const GONE = { error: "#REF!", message: "Gone" };
const POINTS = {
  table: { id: "t-pts", title: "Points" },
  key: "sup",
  label: "Supplier",
  count: 2,
  rows: [],
  columns: [
    { key: "rate", label: "Day rate", type: "number" },
    { key: "days", label: "Days", type: "number" },
    { key: "due", label: "Due", type: "date" },
  ],
};

// Revert note: take `figures[0]` and the first choice adds up this table's own Day rate.
test("Add up starts with a figure this table does not have itself, or a count", () => {
  assert.deepEqual(card.firstAddUp(POINTS, SUPPLIERS.columns), {
    table: "ws/t-pts",
    link: "sup",
    agg: "sum",
    column: "days",
    where: null,
  });
  const bare = { ...POINTS, columns: [] };
  assert.equal(card.firstAddUp(bare).agg, "count");
  assert.equal(card.addableColumns(POINTS, "sum").length, 2);
  assert.equal(card.addableColumns(POINTS, "largest").length, 3);
  const draft = { type: "rollup", ...card.firstAddUp(bare) };
  assert.equal(card.addUpName(draft, [bare], SUPPLIERS.columns), "Points");
  assert.equal(
    card.addUpName(draft, [bare], [{ key: "p", label: "points" }]),
    "",
  );
});

test("the sentence's sample adds up, counts and takes the largest under its condition", () => {
  const rows = [
    { cells: { days: 3, st: "Open", due: "2026-01-02" } },
    { cells: { days: 4, st: "Done", due: "2026-03-01" } },
    { cells: { st: "Open" } },
  ];
  const value = (agg, column, where = null) =>
    card.addUpValue({ type: "rollup", agg, column, where }, rows);
  assert.equal(value("sum", "days"), "7");
  assert.equal(value("average", "days"), "3.5");
  assert.equal(value("count"), "3");
  assert.equal(value("count", undefined, { key: "st", value: "Open" }), "2");
  assert.equal(value("largest", "due"), "2026-03-01");
  assert.equal(value("smallest", "days"), "3");
  assert.equal(value("sum", "none"), null);
});

test("the picker leads with what the cell held, offers to keep an unknown name, and clears", () => {
  const rows = [
    { id: "s1", name: "Alder & Co" },
    { id: "s3", name: "Brightline" },
  ];
  const list = (text, held, ready = true) =>
    picker
      .linkPickerEntries(text, held, rows, { ready, filled: held.length > 0 })
      .map((e) => (e.kind === "row" ? e.entry.text : `${e.kind}:${e.text}`));
  assert.deepEqual(list("", [{ id: "s3", text: "Brightline" }]), [
    "Brightline",
    "Alder & Co",
    "clear:undefined",
  ]);
  assert.deepEqual(list("", []), ["Alder & Co", "Brightline"]);
  assert.equal(list("zzz", []).at(-1), "keep:zzz");
  assert.ok(!list("alder  & co", []).some((e) => e.startsWith("keep")));
  assert.ok(!list("zzz", [], false).some((e) => e.startsWith("keep")));
});

test("the tables that link here are read whole; a broken entry is left out", async () => {
  const asked = [];
  const transport = {
    read: async (path) => {
      asked.push(path);
      return {
        links: [
          {
            table: { id: "t-pts", title: "Points" },
            key: "sup",
            label: "Supplier",
            count: 2,
            columns: [{ key: "days", label: "Days", type: "number" }],
            rows: [{ id: "r1", name: "Kick-off" }, { name: "no id" }],
          },
          { key: "x" },
        ],
      };
    },
  };
  const found = await client.fetchLinkingColumns("t 1", {
    rowId: "s1",
    transport,
  });
  assert.deepEqual(asked, ["/api/v1/tables/t%201/linking-columns?row=s1"]);
  assert.equal(found.length, 1);
  assert.deepEqual(found[0].rows, [{ id: "r1", name: "Kick-off" }]);
  assert.equal(found[0].columns[0].key, "days");
  await assert.rejects(
    client.fetchLinkingColumns("t", { transport: { read: async () => ({}) } }),
  );
});

test("a linking table is read with its published table, and without one where none is said", async () => {
  const entry = { table: { id: "t-pts", title: "Points" }, key: "sup" };
  const read = async () => ({
    links: [{ ...entry, publishedTableId: "t-pub" }, entry],
  });
  const [both, alone] = await client.fetchLinkingColumns("t", {
    transport: { read },
  });
  assert.equal(both.publishedTableId, "t-pub");
  assert.ok(!("publishedTableId" in alone));
});

// Revert note: let `sourceOf` compare `link.table.id` alone, and the column stored with the
// published table's id shows nothing.
test("an Add up column shows its sentence by either id of its table, and keeps the one it has", async () => {
  const source = { ...POINTS, count: 0, publishedTableId: "t-pub" };
  for (const table of ["ws/t-pub", "ws/t-pts"]) {
    const box = document.createElement("div");
    document.body.append(box);
    const page = createRoot(box);
    const changes = [];
    let draft = {
      label: "Days",
      type: "rollup",
      table,
      link: "sup",
      agg: "sum",
      column: "days",
      where: null,
    };
    const show = (links) =>
      act(async () =>
        page.render(
          h(card.ColumnAddUpFields, {
            draft,
            links,
            here: SUPPLIERS.columns,
            firstId: undefined,
            firstName: null,
            onDraft: (change) => {
              changes.push(change);
              draft = { ...draft, ...change };
            },
          }),
        ),
      );
    await show([source]);
    assert.match(box.textContent, /Points/, table);
    // Typing on the closed choice takes the first one that begins so.
    const how = box.querySelector('[role="combobox"]');
    assert.match(how.textContent, /add up/);
    await act(async () =>
      how.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "c", bubbles: true }),
      ),
    );
    assert.deepEqual(changes, [{ agg: "count", column: undefined }]);
    assert.equal(draft.table, table);
    await show([source]);
    assert.match(box.textContent, /count/);
    await act(async () => page.unmount());
    box.remove();
  }
});

// Revert note: read `source.rows` by id for the published table too, and a fixed copy is sampled
// by the draft's rows.
test("the sample of an Add up column reads the table the column names", async () => {
  const source = {
    ...POINTS,
    publishedTableId: "t-pub",
    count: 1,
    rows: [{ id: "r1", name: "Kick-off" }],
  };
  const row = (id, sup) => ({ id, version: 1, cells: { days: 3, sup } });
  const reading = (first) => {
    const asked = [];
    const read = async (path) => {
      asked.push(path);
      return path.includes("ids=")
        ? { rows: [row("r1", [ALDER])], nextCursor: null }
        : { nextCursor: null, ...first };
    };
    return { asked, transport: { read } };
  };
  const ids = async (tableId, first) => {
    const { asked, transport } = reading(first);
    const read = await card.readSourceRows(source, tableId, "s1", {
      transport,
    });
    return [read && read.rows.map(({ id }) => id), asked.length, asked.at(-1)];
  };
  const copiedAt = "2027-01-01T00:00:00.000Z";
  const copy = { copiedAt, rows: [row("c1", [ALDER]), row("c2", [DELTA])] };

  const own = await ids("t-pts", copy);
  assert.deepEqual(own.slice(0, 2), [["r1"], 1]);
  assert.match(own[2], /\/t-pts\/rows\?ids=r1/);
  const fixed = await ids("t-pub", copy);
  assert.deepEqual(fixed.slice(0, 2), [["c1"], 1]);
  assert.match(fixed[2], /\/t-pub\/rows\?.*limit=200/);
  // Its rows moved there: they are the ones named.
  const moved = await ids("t-pub", { rows: copy.rows });
  assert.deepEqual(moved.slice(0, 2), [["r1"], 2]);
  assert.match(moved[2], /\/t-pub\/rows\?ids=r1/);
  // A copy that is not read whole, or not in that column, gives no sample.
  assert.equal((await ids("t-pub", { ...copy, nextCursor: "n" }))[0], null);
  assert.equal((await ids("t-pub", { ...copy, leftOut: ["sup"] }))[0], null);
});

// Revert note: let `sampleOf` answer `addUpValue` at once, and each `null` of a count is "0".
// Without `unread` in `held`, the hidden one is "1".
test("the sample says nothing of a column the published table does not show, and 0 for no match", async () => {
  const source = {
    ...POINTS,
    publishedTableId: "t-pub",
    count: 1,
    rows: [{ id: "r1", name: "Kick-off" }],
  };
  const row = (id, sup, cells) => ({
    id,
    version: 1,
    cells: { sup, ...cells },
  });
  const rows = [
    row("r1", [ALDER], { days: 3, st: "Open", secret: "Yes", broken: GONE }),
    row("r2", [DELTA], { days: 4, st: "Done", secret: "Yes", late: "Yes" }),
  ];
  const copiedAt = "2027-01-01T00:00:00.000Z";
  for (const kind of [{}, { copiedAt }]) {
    const read = async (path) => ({
      nextCursor: null,
      ...(path.includes("ids=")
        ? { rows: [rows[0]] }
        : { rows, hiddenColumns: ["secret"], ...kind }),
    });
    const given = async (tableId) => {
      const found = await card.readSourceRows(source, tableId, "s1", {
        transport: { read },
      });
      return (agg, column, key, value) =>
        card.sampleOf(
          { type: "rollup", agg, column, where: key ? { key, value } : null },
          found,
        );
    };
    const sample = await given("t-pub");
    const count = (key, value) => sample("count", undefined, key, value);
    assert.equal(count(), "1");
    assert.equal(count("st", "Open"), "1");
    assert.equal(count("st", "Done"), "0");
    assert.equal(count("st", "Never"), "0");
    assert.equal(
      count("late", "Yes"),
      "0",
      "only a row linked elsewhere has it",
    );
    assert.equal(count("fresh", "New"), null, "only the draft has it");
    assert.equal(count("secret", "Yes"), null, "hidden");
    assert.equal(count("broken", "Yes"), null, "cannot be worked out");
    assert.equal(sample("sum", "days"), "3");
    assert.equal(sample("sum", "fresh"), null);
    // The draft's own rows: every column offered is there, empty or not.
    const own = await given("t-pts");
    assert.equal(own("count", undefined, "fresh", "New"), "0");
  }
});

// Revert note: drop the `problem` lines of `addUpValue` and each broken sum is the sum of the
// other rows; keep broken cells out of `sampleOf`'s columns and a published all-broken one is null.
test("the sample shows a broken cell as the saved Add up column does", async () => {
  const uuid = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
  const [TOP, PTS, ONE] = [1, 2, 3].map(uuid);
  const tables = {
    [TOP]: [{ key: "name", label: "Name", type: "text" }],
    [PTS]: [
      { key: "sup", label: "Supplier", type: "link", table: `ws/${TOP}` },
      { key: "pay", label: "Pay", type: "number" },
      { key: "days", label: "Days", type: "number" },
      { key: "st", label: "State", type: "text" },
      { key: "rate", label: "Rate", type: "formula", formula: "{pay}/{days}" },
    ],
  };
  const row = (n, pay, days, st) => ({
    id: uuid(n),
    version: 1,
    cells: { sup: [{ id: ONE }], pay, days, st },
  });
  // In the other table's order; the second cannot be worked out.
  const stored = [
    row(4, 10, 2, "Open"),
    row(5, 10, 0, "Done"),
    row(6, 12, 3, "Open"),
  ];
  const graph = createTableGraph({
    tx: {
      query: async (sql) => ({
        rows: sql.includes("FROM table_links l")
          ? stored.map(({ id, cells }) => ({ to: ONE, id, cells }))
          : [],
      }),
    },
    today: 0,
    limits: TABLE_LIMIT_DEFAULTS,
    icuReady: async () => false,
    open: async (documentId) => ({
      documentId,
      storeId: documentId,
      title: "Points",
      table: { title: "Points", columns: tables[documentId] },
    }),
  });
  const rows = await graph.answered(
    { node: await nodeOf(PTS), keys: ["rate"] },
    stored,
  );
  function nodeOf(documentId) {
    return graph.top({
      documentId,
      storeId: documentId,
      table: { title: "Points", columns: tables[documentId] },
    });
  }
  // The rows API answers a link cell too; the names in it are not asked here.
  const answered = stored.map((one, i) => ({
    ...one,
    cells: { ...rows[i], sup: one.cells.sup },
  }));
  assert.equal(answered[1].cells.rate.error, "#DIV/0!");
  const saved = async (draft) => {
    const total = {
      key: "total",
      label: "Total",
      table: `ws/${PTS}`,
      ...draft,
    };
    const node = graph.top({
      documentId: TOP,
      storeId: TOP,
      table: { title: "Suppliers", columns: [...tables[TOP], total] },
    });
    const [cells] = await graph.answered({ node, keys: ["total"] }, [
      { id: ONE, cells: {} },
    ]);
    const value = cells.total;
    return value === undefined
      ? null
      : (links.cellProblem(value)?.error ??
          value.toLocaleString("en", { maximumFractionDigits: 2 }));
  };
  const source = {
    ...POINTS,
    table: { id: PTS, title: "Points" },
    publishedTableId: "t-pub",
    count: 3,
    rows: stored.map(({ id }) => ({ id, name: id })),
  };
  const copiedAt = "2027-01-01T00:00:00.000Z";
  const found = async (tableId, page, kind = {}) => {
    const read = async (path) => ({
      nextCursor: null,
      rows: page,
      ...(path.includes("ids=") ? {} : kind),
    });
    return card.readSourceRows(source, tableId, ONE, { transport: { read } });
  };
  const reads = [
    await found(PTS, answered),
    await found("t-pub", answered),
    await found("t-pub", answered, { copiedAt }),
  ];
  const where = (value) => ({ key: "st", value });
  for (const [draft, shown] of [
    [{ agg: "sum", column: "rate" }, "#DIV/0!"],
    [{ agg: "average", column: "rate" }, "#DIV/0!"],
    [{ agg: "largest", column: "rate" }, "#DIV/0!"],
    [{ agg: "smallest", column: "rate" }, "#DIV/0!"],
    // Every counted cell is broken.
    [{ agg: "sum", column: "rate", where: where("Done") }, "#DIV/0!"],
    // Left out by the condition, or in another column: nothing changes.
    [{ agg: "sum", column: "rate", where: where("Open") }, "9"],
  ]) {
    const add = { type: "rollup", link: "sup", where: null, ...draft };
    assert.equal(await saved(add), shown, `saved ${JSON.stringify(draft)}`);
    for (const read of reads)
      assert.equal(
        card.sampleOf(add, read),
        shown,
        `sample ${JSON.stringify(draft)}`,
      );
  }

  // Plain columns and counts are worked out by the database: only the sample is asked here.
  const pay = { type: "rollup", agg: "sum", column: "pay", where: null };
  for (const read of reads) assert.equal(card.sampleOf(pay, read), "32");
  const count = { type: "rollup", agg: "count", where: null };
  for (const read of reads) assert.equal(card.sampleOf(count, read), "3");

  // The first in the other table's order; one with no code to read gives no sample.
  const broken = (error) => ({ cells: { days: { error, message: "Gone" } } });
  const value = (...cells) =>
    card.addUpValue({ type: "rollup", agg: "sum", column: "days" }, cells);
  const number = { cells: { days: 3 } };
  assert.equal(value(number, broken("#REF!"), broken("#NUM!")), "#REF!");
  assert.equal(value(broken("#NUM!"), broken("#REF!")), "#NUM!");
  assert.equal(value(number, broken("closed")), null);

  // A published table whose only values in a column are broken ones.
  const only = [answered[1]];
  const lone = await found("t-pub", only, { copiedAt });
  const add = { type: "rollup", agg: "sum", column: "rate", where: null };
  assert.equal(card.sampleOf(add, lone), "#DIV/0!");
  assert.equal(
    card.sampleOf({ ...add, where: { key: "rate", value: "2" } }, lone),
    null,
  );
  const shut = await found("t-pub", only, { copiedAt, leftOut: ["rate"] });
  assert.equal(card.sampleOf(add, shut), null);
});

/**
 * DG-593: one point table with lists, texts and a column of another table of several rows, as the
 * saved column, the card's list of linking columns and the rows pages answer it. All three come
 * from the real calculation.
 */
async function listedTables() {
  const uuid = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
  const [TOP, PTS, ONE, EXT] = [1, 2, 3, "a"].map(uuid);
  const formula = (key, text) => ({
    key,
    label: key,
    type: "formula",
    formula: text,
  });
  const lookup = (key, column) => ({
    key,
    label: key,
    type: "lookup",
    via: "more",
    column,
  });
  const tables = {
    [TOP]: [{ key: "name", label: "Name", type: "text" }],
    [EXT]: [
      // The first plain column: a link to a row of this table reads as it.
      { key: "name", label: "Name", type: "text" },
      { key: "pay", label: "Pay", type: "number" },
      { key: "days", label: "Days", type: "number" },
      { key: "st", label: "State", type: "choice", options: ["Open", "Done"] },
      formula("rate", "{pay}/{days}"),
      formula("word", 'IF({pay}/{days}>0,"a","b")'),
    ],
    [PTS]: [
      { key: "sup", label: "Supplier", type: "link", table: `ws/${TOP}` },
      {
        key: "more",
        label: "More",
        type: "link",
        table: `ws/${EXT}`,
        many: true,
      },
      { key: "pay", label: "Pay", type: "number" },
      lookup("vals", "pay"),
      lookup("rates", "rate"),
      lookup("states", "st"),
      // A column the other table does not have, and one with a broken cell among its texts.
      lookup("lost", "nope"),
      lookup("words", "word"),
      { key: "flag", label: "Flag", type: "check" },
      formula("big", "{pay}>11"),
      formula("half2", "{pay}/2"),
      formula("flist", "{vals}"),
      formula("half", "{pay}/2"),
      formula("same", "{pay}"),
      formula("textf", 'IF({pay}>0,"yes","no")'),
      formula("brokent", 'IF({pay}/({pay}-10)>0,"yes","no")'),
      formula("mixed", 'IF({pay}>11,"high",{pay})'),
      { key: "due", label: "Due", type: "date" },
      formula("by", "{due}"),
    ],
  };
  const other = [
    { id: uuid("c"), cells: { name: "Acme", pay: 1, days: 1, st: "Open" } },
    { id: uuid("d"), cells: { name: "Bolt", pay: 2, days: 0, st: "Done" } },
    { id: uuid("e"), cells: { name: "Core", pay: 6, days: 3, st: "Open" } },
    // Gives its linking row nothing to add.
    { id: uuid("f"), cells: { name: "Dune", st: "Open" } },
  ];
  const row = (n, more, pay, due, flag) => ({
    id: uuid(n),
    version: 1,
    cells: {
      sup: [{ id: ONE }],
      more: more.map((id) => ({ id: uuid(id) })),
      pay,
      due,
      flag,
    },
  });
  const stored = [
    row(4, ["c", "d", "f"], 10, "2027-03-01", true),
    row(5, ["e"], 12, "2027-02-01", false),
    row(6, ["f"], { v: "abc", bad: true }, { v: "soon", bad: true }),
  ];
  const graph = createTableGraph({
    tx: {
      query: async (sql, values) => ({
        rows: sql.includes("FROM table_links l")
          ? stored.map(({ id, cells }) => ({ to: ONE, id, cells }))
          : other.filter(({ id }) => values[2].includes(id)),
      }),
    },
    today: 0,
    limits: TABLE_LIMIT_DEFAULTS,
    icuReady: async () => false,
    open: async (documentId) => ({
      documentId,
      storeId: documentId,
      title: "Points",
      table: { title: "Points", columns: tables[documentId] },
    }),
  });
  const node = graph.top({
    documentId: PTS,
    storeId: PTS,
    table: { title: "Points", columns: tables[PTS] },
  });
  const columns = await graph.readableColumns(node);
  const linkedColumns = graph.described(await graph.access(node));
  const values = await graph.answered(
    {
      node,
      keys: tables[PTS].slice(1).map(({ key }) => key),
    },
    stored,
  );
  const answered = stored.map((one, i) => ({
    ...one,
    cells: { ...values[i], sup: one.cells.sup, pay: one.cells.pay },
  }));
  const saved = async (draft) => {
    const total = {
      key: "total",
      label: "Total",
      table: `ws/${PTS}`,
      ...draft,
    };
    const top = graph.top({
      documentId: TOP,
      storeId: TOP,
      table: { title: "Suppliers", columns: [...tables[TOP], total] },
    });
    const [cells] = await graph.answered({ node: top, keys: ["total"] }, [
      { id: ONE, cells: {} },
    ]);
    const value = cells.total;
    return value === undefined
      ? null
      : (links.cellProblem(value)?.error ??
          value.toLocaleString("en", { maximumFractionDigits: 2 }));
  };
  /** The sample over the draft itself, or over a published table naming `types` otherwise. */
  const sample = async (draft, { published = false, types = {} } = {}) => {
    const source = {
      ...POINTS,
      table: { id: PTS, title: "Points" },
      publishedTableId: "t-pub",
      columns: columns.map((column) => ({
        ...column,
        type: types[column.key] ?? column.type,
      })),
      count: stored.length,
      rows: stored.map(({ id }) => ({ id, name: id })),
    };
    const read = async () => ({
      nextCursor: null,
      rows: answered,
      linkedColumns,
    });
    return card.sampleOf(
      draft,
      await card.readSourceRows(source, published ? "t-pub" : PTS, ONE, {
        transport: { read },
      }),
    );
  };
  const add = (agg, column, only) => ({
    type: "rollup",
    link: "sup",
    agg,
    ...(column ? { column } : {}),
    where: only ? { key: "states", value: only } : null,
  });
  /** `agg` of `column` over the rows whose `key` is `value`. */
  const only = (agg, column, key, value) => ({
    ...add(agg, column),
    where: { key, value },
  });
  return { add, only, saved, sample };
}

const AGGREGATES = ["sum", "average", "largest", "smallest"];

// Revert notes: take `row.cells[column]` unflattened and the lists give no sample; compare
// `cellText(row.cells[where.key])` and "Done" counts 0 rows.
test("the sample adds the items of a cell with several as the saved column does", async () => {
  const { add, saved, sample } = await listedTables();
  const expect = async (draft, shown, over = [false, true]) => {
    const name = JSON.stringify(draft);
    assert.equal(await saved(draft), shown, `saved ${name}`);
    for (const published of over)
      assert.equal(
        await sample(draft, { published }),
        shown,
        `sample ${published ? "published " : ""}${name}`,
      );
  };
  for (const column of ["vals", "flist"])
    for (const [i, shown] of ["9", "3", "6", "1"].entries())
      await expect(add(AGGREGATES[i], column), shown);
  // A broken item inside a list, after a number.
  for (const agg of AGGREGATES) await expect(add(agg, "rates"), "#DIV/0!");
  // The condition is on a cell with several values: one of them is enough.
  await expect(add("count", null, "Done"), "1");
  await expect(add("sum", "vals", "Done"), "3");
  // The database adds up the plain column: what the saved column shows is its one counted row.
  await expect(add("sum", "pay", "Done"), "10");
});

// Revert notes: without the `!fits` line the text columns give a code of a cell, or a text; without
// the number filter the largest of `{pay}` is the "abc" typed into one row, and without the day
// filter the largest day is "soon".
test("the sample adds up no column the saved column refuses for its type", async () => {
  const { add, saved, sample } = await listedTables();
  for (const column of ["textf", "brokent", "mixed", "states"])
    for (const agg of AGGREGATES) {
      const draft = add(agg, column);
      assert.equal(await saved(draft), "#VALUE!", `saved ${agg} ${column}`);
      assert.equal(await sample(draft), "#VALUE!", `sample ${agg} ${column}`);
    }
  for (const [agg, shown] of [
    ["largest", "12"],
    ["smallest", "10"],
    ["sum", "22"],
  ]) {
    const draft = add(agg, "same");
    assert.equal(await saved(draft), shown, `saved ${agg} same`);
    assert.equal(await sample(draft), shown, `sample ${agg} same`);
    // One row answers the words typed into it: of a published table that leaves the type open.
    assert.equal(await sample(draft, { published: true }), null, `${agg} same`);
  }
  // Days: a text typed into a date cell is none, and days are not added up.
  for (const [agg, shown] of [
    ["largest", "2027-03-01"],
    ["smallest", "2027-02-01"],
    ["sum", "#VALUE!"],
  ]) {
    const draft = add(agg, "by");
    assert.equal(await saved(draft), shown, `saved ${agg} by`);
    assert.equal(await sample(draft), shown, `sample ${agg} by`);
    assert.equal(await sample(draft, { published: true }), null, `${agg} by`);
  }

  for (const [agg, column, shown] of [
    ["sum", "flist", "9"],
    ["largest", "flist", "6"],
  ])
    assert.equal(
      await sample(add(agg, column), { published: true }),
      shown,
      `${agg} ${column}`,
    );

  // Of a published table the rows page says what a lookup holds, whatever the draft holds now.
  assert.equal(
    await sample(add("sum", "states"), {
      published: true,
      types: { states: "number" },
    }),
    "#VALUE!",
  );
  // It says nothing of a formula: where the draft's type or the values leave it open, no line.
  for (const column of ["textf", "brokent", "mixed"])
    assert.equal(
      await sample(add("sum", column), { published: true }),
      null,
      `published ${column}`,
    );
  assert.equal(
    await sample(add("sum", "mixed"), {
      published: true,
      types: { mixed: "number" },
    }),
    null,
    "texts among numbers",
  );
  assert.equal(
    await sample(add("sum", "half"), {
      published: true,
      types: { half: "text" },
    }),
    null,
    "a draft that holds text by now",
  );
});

// Revert note: compare a link entry by `cellText` and each count over "More" is 0.
test("the sample keeps the rows a condition on a link column keeps", async () => {
  const { only, saved, sample } = await listedTables();
  for (const [draft, shown] of [
    // One link in the cell, of one row and of another; several in one.
    [only("count", null, "more", "Core"), "1"],
    [only("sum", "pay", "more", "Core"), "12"],
    [only("sum", "vals", "more", "Core"), "6"],
    [only("count", null, "more", "Dune"), "2"],
    [only("sum", "pay", "more", "Dune"), "10"],
    [only("count", null, "more", "Bolt"), "1"],
    [only("sum", "vals", "more", "Bolt"), "3"],
  ]) {
    const name = JSON.stringify(draft);
    assert.equal(await saved(draft), shown, `saved ${name}`);
    for (const published of [false, true])
      assert.equal(await sample(draft, { published }), shown, `sample ${name}`);
  }
});

// Revert note: without the `ofPublished` branch the broken lookup gives "#VALUE!".
test("the sample of a published lookup never shows another code than the saved one", async () => {
  const { add, only, saved, sample } = await listedTables();
  for (const [column, shown] of [
    // Broken itself: the rows page calls it text, and its cells say why not.
    ["lost", "#REF!"],
    // A text column with a broken cell: refused for its type all the same.
    ["words", "#VALUE!"],
  ]) {
    assert.equal(await saved(add("sum", column)), shown, `saved ${column}`);
    assert.equal(
      await sample(add("sum", column), { published: true }),
      null,
      `published ${column}`,
    );
  }
  // With no row left to count, nothing tells the broken lookup from a text one.
  const empty = only("sum", "lost", "states", "Never");
  assert.equal(await saved(empty), "#REF!");
  assert.equal(await sample(empty, { published: true }), null);
  assert.equal(await sample(add("sum", "words")), "#VALUE!");
  assert.equal(
    await sample(add("sum", "states"), { published: true }),
    "#VALUE!",
  );
});

// Revert note: without the `TYPED` line the "Yes" counts give the rows that read "Yes", and the
// number and date conditions give a figure.
test("no sample where the condition compares a tick, a number or a day", async () => {
  const { only, saved, sample } = await listedTables();
  const none = async (draft) => {
    for (const published of [false, true])
      assert.equal(
        await sample(draft, { published }),
        null,
        `sample ${published} ${JSON.stringify(draft)}`,
      );
  };
  // A worked-out tick: "Yes" is no value of it, though its cell reads so.
  const big = only("count", null, "big", "Yes");
  assert.equal(await saved(big), "0");
  await none(big);
  // Over a worked-out column these are worked out here too: nothing kept, nothing to add.
  const tick = only("sum", "vals", "flag", "Yes");
  assert.equal(await saved(tick), null);
  await none(tick);
  for (const [key, value] of [
    ["half2", "6"],
    ["due", "2027-03-01"],
  ]) {
    const draft = only("sum", "vals", key, value);
    assert.equal(await saved(draft), key === "due" ? "3" : "6", `saved ${key}`);
    await none(draft);
  }
  // A plain column counted by the database: no saved value from this stub.
  await none(only("count", null, "flag", "Yes"));
  await none(only("count", null, "due", "2027-03-01"));
});

// Revert note: without the line on a number in a date cell, `largest` answers the kept cell itself
// and the card reads "[object Object]". The saved column takes such a number as a day when the
// server works it out and leaves it out when the database does, so the sample says nothing.
test("no sample of a date column that holds a number", () => {
  const day = (due) => ({ cells: { due } });
  const kept = { v: 12, bad: true };
  for (const sure of [true, false])
    for (const agg of ["largest", "smallest"]) {
      const value = (...cells) =>
        card.addUpValue(
          { type: "rollup", agg, column: "due", where: null },
          cells.map(day),
          new Map([["due", { type: "date", sure }]]),
        );
      assert.equal(value("2027-02-01"), "2027-02-01", agg);
      assert.equal(value(kept), null, `${agg}, alone`);
      assert.equal(value(kept, "2027-02-01"), null, `${agg}, kept`);
      assert.equal(value("2027-02-01", 12), null, `${agg}, plain`);
      // A text kept there is no day for either.
      assert.equal(
        value({ v: "soon", bad: true }, "2027-02-01"),
        "2027-02-01",
        `${agg}, text`,
      );
    }
});

// Revert note: without `read.rowId === rowId` in `useSourceRows` the first row's figure stands
// under the second while that one is read.
test("the sample of one row never stands under another", async (t) => {
  const waiting = [];
  t.mock.method(globalThis, "fetch", (path) => {
    const answer = Promise.withResolvers();
    waiting.push({ path: String(path), answer });
    return answer.promise;
  });
  const row = { id: "c1", version: 1, cells: { days: 3, sup: [ALDER] } };
  const copiedAt = "2027-01-01T00:00:00.000Z";
  const source = { ...POINTS, publishedTableId: "t-pub" };
  const box = document.createElement("div");
  const page = createRoot(box);
  const show = (firstId, firstName) =>
    act(async () =>
      page.render(
        h(card.ColumnAddUpFields, {
          draft: {
            label: "Days",
            type: "rollup",
            table: "ws/t-pub",
            link: "sup",
            agg: "sum",
            column: "days",
            where: null,
          },
          links: [source],
          here: [],
          firstId,
          firstName,
          onDraft: () => {},
        }),
      ),
    );
  await show("s1", "Alder");
  assert.equal(waiting.length, 1);
  await act(async () =>
    waiting[0].answer.resolve(
      Response.json({ rows: [row], nextCursor: null, copiedAt }),
    ),
  );
  assert.match(box.textContent, /First row: Alder, 3/);
  await show("s9", "Birch");
  assert.equal(waiting.length, 2);
  assert.doesNotMatch(box.textContent, /First row/);
  await act(async () => page.unmount());
});

test("a visit opens the row over there, and Back retraces each step", () => {
  const opened = [];
  let time = 0;
  const visits = visit.createVisits(
    (id) => opened.push(id),
    () => time,
  );
  const a = { tableId: "A", rowId: "a1" };
  const b = { tableId: "B", rowId: "b1" };
  const c = { tableId: "C", rowId: "c1" };
  visits.visit(b, a);
  assert.equal(visits.take("A"), null);
  assert.equal(visits.take("B"), "b1");
  assert.equal(visits.take("B"), null, "asked once");
  assert.equal(visits.came(b), true);
  visits.visit(c, b);
  visits.back();
  assert.equal(visits.take("B"), "b1");
  assert.equal(visits.came(b), true);
  visits.back();
  assert.equal(visits.take("A"), "a1");
  assert.equal(visits.came(a), false);
  assert.deepEqual(opened, ["B", "C", "B", "A"]);
  // A table that never came on screen is forgotten; a visit from elsewhere starts anew.
  visits.visit(b, a);
  time = 60_001;
  assert.equal(visits.take("B"), null);
  visits.visit(c, a);
  assert.equal(visits.get().trail.length, 1);
});

test("offers are asked for on opening and a while after a saved cell; only a new one is announced", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const offer = (key) => ({
    key,
    table: { id: "t-sup", title: "Suppliers" },
  });
  let answer = [offer("sup")];
  let reads = 0;
  const news = [];
  let drop;
  let shown;
  const read = async () => {
    reads += 1;
    return answer;
  };
  function Page({ saved }) {
    const [offers, dropOffer] = connect.useTableOffers(
      "t",
      true,
      "1",
      saved,
      (o) => news.push(o.key),
      read,
    );
    shown = offers.map((o) => o.key);
    drop = dropOffer;
    return null;
  }
  const page = createRoot(document.createElement("div"));
  await act(async () => page.render(h(Page, { saved: 0 })));
  assert.deepEqual([reads, shown, news], [1, ["sup"], []]);
  answer = [offer("sup"), offer("site")];
  await act(async () => page.render(h(Page, { saved: 1 })));
  await act(async () => t.mock.timers.tick(connect.OFFERS_PAUSE_MS - 1));
  assert.equal(reads, 1);
  await act(async () => t.mock.timers.tick(1));
  assert.deepEqual([reads, shown, news], [2, ["sup", "site"], ["site"]]);
  await act(async () => drop(offer("sup")));
  assert.deepEqual(shown, ["site"]);
  assert.equal(connect.offerFor([offer("site")], "site").key, "site");
  assert.equal(connect.offerFor([offer("site")], "sup"), null);
  await act(async () => page.unmount());
});

test("a column of words about to be linked says how many are not found there", async () => {
  const asked = [];
  const fits = {
    "t-sup": { leftCount: 2, table: { id: "t-sup", title: "Suppliers" } },
    "t-one": { leftCount: 1, table: { id: "t-one", title: "Sites" } },
    "t-all": { leftCount: 0, table: { id: "t-all", title: "Staff" } },
  };
  const readFit = async (tableId, key, table) => {
    asked.push([tableId, key, table]);
    return fits[table] ?? null;
  };
  const deps = { client: () => ({}), editing: () => ({}) };
  const box = document.createElement("div");
  const page = createRoot(box);
  const show = (table, from = "sup") =>
    act(async () =>
      page.render(
        h(card.ColumnLinkFields, {
          tableId: "t",
          ...(from ? { from } : {}),
          draft: { label: "Supplier", type: "link", table: `ws/${table}` },
          tables: new Map(),
          deps,
          onDraft: () => {},
          readFit,
        }),
      ),
    );
  const line = () =>
    box.querySelector('[data-slot="table-column-link-left"]').textContent;
  await show("t-sup");
  assert.equal(
    line(),
    "2 names are not in Suppliers. They stay as text, marked.",
  );
  await show("t-one");
  assert.equal(line(), "1 name is not in Sites. It stays as text, marked.");
  await show("t-all");
  assert.equal(line(), "");
  assert.equal(asked.length, 3);
  // A new column, or one whose cells hold no words, asks nothing.
  await show("t-sup", null);
  await act(async () => page.unmount());
  assert.deepEqual(asked.at(-1), ["t", "sup", "t-all"]);
});

test("only the column of an offer carries the mark, and the mark opens that offer", async () => {
  const offer = { key: "point", table: { id: "t-sup", title: "Suppliers" } };
  const opened = [];
  const open = (key) => opened.push(key);
  const def = { id: "point", header: () => "Point", meta: { wide: true } };
  assert.equal(connect.withConnectMark(def, null, HERE, open), def);
  const marked = connect.withConnectMark(def, offer, HERE, open);
  assert.deepEqual(marked.meta, { wide: true, label: "Point" });
  const box = document.createElement("div");
  document.body.append(box);
  const page = createRoot(box);
  await act(async () => page.render(marked.header({})));
  assert.match(box.textContent, /Point/);
  const mark = box.querySelector('[data-slot="table-connect-mark"]');
  assert.equal(mark.title, "Connect Point to Suppliers?");
  await act(async () => mark.click());
  assert.deepEqual(opened, ["point"]);
  await act(async () => page.unmount());
  box.remove();
});

test("a visited row the page has not loaded is read by itself; one that is gone closes again", async () => {
  const visits = visit.createVisits(() => {});
  const failed = [];
  const reads = [];
  let there = [{ id: "s1", cells: { name: "Alder" } }];
  let state;
  let opened;
  const readRows = async (tableId, ids) => {
    reads.push([tableId, ...ids]);
    return { rows: there };
  };
  function Page() {
    const [openRow, setOpenRow] = useState(null);
    opened = openRow;
    state = visit.useRowVisit("t-sup", {
      openRow,
      onOpenRow: setOpenRow,
      rows: NO_ROWS,
      ready: true,
      revision: "1",
      visits,
      readRows,
      failed: (message) => failed.push(message),
    });
    return null;
  }
  const page = createRoot(document.createElement("div"));
  await act(async () => page.render(h(Page)));
  const go = (rowId) =>
    act(async () =>
      visits.visit({ tableId: "t-sup", rowId }, { tableId: "t", rowId: "r1" }),
    );
  await go("s1");
  assert.deepEqual([opened, state.visited.id], ["s1", "s1"]);
  assert.equal(typeof state.onBack, "function");
  assert.deepEqual(failed, []);
  there = [];
  await go("s2");
  assert.deepEqual(reads, [
    ["t-sup", "s1"],
    ["t-sup", "s2"],
  ]);
  assert.deepEqual([opened, state.visited], [null, null]);
  assert.deepEqual(failed, ["That row cannot be opened."]);
  await act(async () => page.unmount());
});
