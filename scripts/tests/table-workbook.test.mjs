/** DG-587 (unit): tables made together, and the lists they share (src/spec/table-workbook.mjs). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadTable, parseTable } from "../../src/spec/table-source.mjs";
import {
  listColumns,
  listRenamesFit,
  listsLeft,
  listsNamed,
  listsOf,
  loadsAs,
  newTemplateText,
  newWorkbookText,
  pointedAt,
  tablesTogether,
  targetsFirst,
  templateParts,
  withList,
  withListChange,
  withLists,
  withPurpose,
  withoutLists,
} from "../../src/spec/table-workbook.mjs";

const SUPPLIERS = `table: 1
title: Suppliers
one: supplier
columns:
  - { key: name, label: Name, type: text }
  - { key: city, label: City, type: text }
  - { key: spent, label: Spent, type: rollup, table: ws/orders, link: supplier, calc: sum, column: price }
views:
  - { id: all, name: All, kind: grid }
`;
const ORDERS = `# who buys what
table: 1
title: Orders
one: order
columns:
  - { key: name, label: Name, type: text }
  - { key: supplier, label: Supplier, type: link, table: ws/suppliers }
  - { key: city, label: City, type: lookup, via: supplier, column: city }
  - { key: price, label: Price, type: number }
  - { key: twice, label: Twice, type: formula, formula: "{price} * 2" }
views:
  - { id: all, name: All, kind: grid }
examples:
  - { name: Bolts, supplier: Acme, price: 4 }
`;
const both = [
  { key: "suppliers", yaml: SUPPLIERS },
  { key: "orders", yaml: ORDERS },
];

test("tables that are all there keep their text to the byte", () => {
  const { tables, changed } = tablesTogether(both);
  assert.deepEqual(changed, []);
  assert.deepEqual(
    tables.map((t) => t.yaml),
    [SUPPLIERS, ORDERS],
  );
  assert.equal(tables[1].source.title, "Orders");
});

test("a table left out: links to it become text, what read through it goes", () => {
  const { tables, changed } = tablesTogether([both[1]]);
  assert.deepEqual(
    changed.map(({ column, now }) => [column, now]),
    [
      ["supplier", "text"],
      ["city", "gone"],
    ],
  );
  assert.match(tables[0].yaml, /^# who buys what/);
  assert.doesNotMatch(tables[0].yaml, /ws\//);
  assert.deepEqual(
    tables[0].source.columns.map((c) => [c.key, c.type]),
    [
      ["name", "text"],
      ["supplier", "text"],
      ["price", "number"],
      ["twice", "formula"],
    ],
  );
  assert.deepEqual(loadTable(tables[0].yaml).diagnostics, []);
  // The other way round the total over the missing orders goes.
  const other = tablesTogether([both[0]]);
  assert.deepEqual(
    other.changed.map(({ column, now }) => [column, now]),
    [["spent", "gone"]],
  );
  assert.deepEqual(loadTable(other.tables[0].yaml).diagnostics, []);
});

test("made tables point at their new ids and keep no example rows", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const text = pointedAt(ORDERS, new Map([["suppliers", id]]));
  assert.match(text, new RegExp(`table: ws/${id}`));
  assert.doesNotMatch(text, /examples|Bolts/);
  assert.deepEqual(loadTable(text).diagnostics, []);
});

test("linked tables come before the tables that name them", () => {
  const { tables } = tablesTogether([both[1], both[0]]);
  assert.deepEqual(targetsFirst(tables), ["suppliers", "orders"]);
});

test("a shared list fills the column's options, and leaves with the workbook", () => {
  const yaml = `table: 1
title: Tasks
one: task
columns:
- { key: name, label: Name, type: text }
- { key: status, label: Status, type: choice, list: status, options: [Old] }
views:
- { id: all, name: All, kind: grid }
`;
  const lists = { status: { options: ["Open", "Done"] } };
  const filled = withLists(yaml, lists);
  const { source, diagnostics } = loadTable(filled);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(source.columns[1].options, ["Open", "Done"]);
  assert.match(filled, /^columns:\n- /m);
  assert.equal(withLists(filled, lists), filled);
  assert.deepEqual(listsNamed(source), [
    { list: "status", key: "status", label: "Status" },
  ]);
  const alone = loadTable(withoutLists(filled)).source.columns[1];
  assert.equal(alone.list, undefined);
  assert.deepEqual(alone.options, ["Open", "Done"]);
});

test("a workbook's text", () => {
  const text = newWorkbookText({
    title: "Suppliers and orders",
    about: "Who delivers what",
    lists: { status: { options: ["Open", "Done"] } },
  });
  assert.equal(loadsAs(text, "workbook"), true);
  assert.equal(loadsAs(text, "table"), false);
  assert.equal(loadTable(withPurpose(text, null)).source.about, undefined);
  assert.equal(loadTable(withPurpose(text, " Why ")).source.about, "Why");
});

const BOARD = `table: 1
title: Tasks
one: task
columns:
  - { key: name, label: Name, type: text }
  - { key: state, label: State, type: choice, list: status, options: [Open, Done] }
  - { key: team, label: Team, type: link, table: ws/teams }
views:
  - { id: all, name: All, kind: grid, filters: [{ key: state, op: is, value: Open }] }
`;
const TEAMS = `table: 1
title: Teams
one: team
columns:
  - { key: name, label: Name, type: text } # stays
  - { key: open, label: Open tasks, type: rollup, table: ws/tasks, link: team, agg: count, where: { key: state, value: Open } }
  - { key: named, label: Named Open, type: rollup, table: ws/tasks, link: team, agg: count, where: { key: name, value: Open } }
  - { key: first, label: First, type: link, table: ws/tasks }
  - { key: is, label: First is, type: lookup, via: first, column: state }
views:
  - { id: all, name: All, kind: grid, filters: [{ key: is, op: is, value: Open }] }
colours:
  - { key: is, value: Open, tone: green }
`;
const LISTS = { status: { options: ["Running", "Done"] } };
const RENAMES = [{ key: "status", from: "Open", to: "Running" }];

test("the columns that show a shared list, looked up ones too", () => {
  assert.deepEqual(
    [
      ...listColumns([
        { id: "teams", yaml: TEAMS },
        { id: "tasks", yaml: BOARD },
      ]),
    ],
    [
      ["tasks/state", "status"],
      ["teams/is", "status"],
    ],
  );
});

test("a renamed shared choice reaches its neighbours' counts, filters and colours", () => {
  const shown = listColumns([
    { id: "teams", yaml: TEAMS },
    { id: "tasks", yaml: BOARD },
  ]);
  const own = withListChange(BOARD, {
    lists: LISTS,
    renames: RENAMES,
    id: "tasks",
    shown,
  });
  assert.deepEqual(own.renames, [
    { key: "state", from: "Open", to: "Running" },
  ]);
  assert.match(own.yaml, /options: \[ ?Running, Done ?\]/);
  assert.match(own.yaml, /op: is, value: Running/);

  const { yaml, renames } = withListChange(TEAMS, {
    lists: LISTS,
    renames: RENAMES,
    id: "teams",
    shown,
  });
  // None of this table's own cells hold the word.
  assert.deepEqual(renames, []);
  assert.match(yaml, /key: state, value: Running/);
  assert.match(yaml, /key: name, value: Open/, "another column's word stays");
  assert.match(yaml, /key: is, op: is, value: Running/);
  assert.match(yaml, /key: is, value: Running, tone: green/);
  assert.match(yaml, /# stays/);
  // Without its neighbours nothing of it changes, to the byte.
  assert.equal(
    withListChange(TEAMS, { lists: LISTS, renames: RENAMES }).yaml,
    TEAMS,
  );
});

test("the lists of a workbook and renames that fit them", () => {
  const book = `workbook: 1
title: Work
lists:
  status: { options: [Running, Done] }
`;
  assert.deepEqual(listsOf(book), LISTS);
  const before = book.replace("Running", "Open");
  assert.equal(listRenamesFit(before, book, RENAMES), null);
  for (const [renames, why] of [
    [[], /no option is renamed/],
    [[{ ...RENAMES[0], key: "phase" }], /no list phase/],
    [[{ ...RENAMES[0], from: "Later" }], /no option "Later"/],
    [[{ ...RENAMES[0], to: "Done" }], /already has the option "Done"/],
    [[{ ...RENAMES[0], to: " " }], /is empty/],
    // The saved text says another word than the rename.
    [[{ ...RENAMES[0], to: "Going" }], /./],
  ])
    assert.match(String(listRenamesFit(before, book, renames)), why);
});

test("the options of one shared list, written with the least change", () => {
  const book = `workbook: 1
title: Work
lists:
  status:
    options:
      # first
      - Open # waits
      - Done
  size: { options: [ S, L ] }
`;
  // A renamed one keeps its line, its comment and everything around it.
  assert.equal(
    withList(book, "status", ["Running", "Done"]),
    book.replace("- Open", "- Running"),
  );
  const more = withList(book, "status", ["Done", "Open", "Later"]);
  assert.deepEqual(listsOf(more).status.options, ["Done", "Open", "Later"]);
  assert.match(more, /- Open # waits/);
  assert.equal(withList(book, "status", ["Open", "Done"]), book);
  assert.equal(withList(book, "phase", ["Open"]), null);
  // Two words that change places are not renamed.
  assert.deepEqual(listsOf(withList(book, "size", ["L", "S"])).size.options, [
    "L",
    "S",
  ]);
});

test("a table does not change the choices it shares", () => {
  const table = (options, more = "") => `table: 1
title: Tasks
one: task
columns:
  - { key: name, label: Name, type: text }
  - { key: state, label: State, type: choice${more}, options: [${options}] }
views:
  - { id: all, name: All, kind: grid }
`;
  const shares = ", list: status";
  const head = table("Running, Done", shares);
  assert.deepEqual(
    listsLeft(head, table("Running, Done, Later", shares), LISTS),
    [{ index: 1, label: "State", list: "status" }],
  );
  // Its own choices, the shared ones taken up, and a column nobody touched.
  assert.deepEqual(listsLeft(head, table("Later"), LISTS), []);
  assert.deepEqual(listsLeft(table("Later"), head, LISTS), []);
  assert.equal(listsLeft(table("Later"), head, {}).length, 1);
  const old = table("Old", shares);
  assert.deepEqual(listsLeft(old, old.replace("Tasks", "Work"), LISTS), []);
});

const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";
const ID_OUT = "33333333-3333-4333-8333-333333333333";
const PERSON = "44444444-4444-4444-8444-444444444444";
const BUYING_ORDERS = `# Bea's private note
table: 1
title: Orders
one: Order
columns:
  - { key: name, label: Order, type: text }
  - { key: supplier, label: Supplier, type: link, table: ws/${ID_B} }
  - { key: city, label: City, type: lookup, via: supplier, column: city }
  - { key: site, label: Site, type: link, table: ws/${ID_OUT} }
  - { key: owner, label: Owner, type: person }
  - { key: state, label: State, type: choice, options: [Open, Done], list: state }
  - { key: margin, label: Margin, type: number, internal: true }
rows: { change: some, own: owner, people: [${PERSON}] }
views:
  - id: all
    name: All
    kind: grid
    filters:
      - { key: owner, op: is, value: ${PERSON} }
      - { key: state, op: is, value: Open }
  - { id: mine, name: Mine, kind: grid, filters: [{ key: owner, op: is, value: "@me" }] }
colours:
  - { key: owner, op: is, value: ${PERSON}, tone: chart-1, scope: row }
`;
const BUYING_SUPPLIERS = `table: 1
title: Suppliers
one: Supplier
columns:
  - { key: name, label: Supplier, type: text }
  - { key: city, label: City, type: text }
views:
  - { id: all, name: All, kind: grid }
`;
const given = (rows) => ({
  title: "Buying",
  about: "What we buy.",
  lists: { state: { options: ["Open", "Done"] } },
  tables: [
    { id: ID_A, yaml: BUYING_ORDERS, rows: rows?.[0] ?? null },
    { id: ID_B, yaml: BUYING_SUPPLIERS, rows: rows?.[1] ?? null },
  ],
});

test("a template holds copies of the tables, connected only to each other", () => {
  const yaml = newTemplateText(given(null));
  assert.deepEqual(loadTable(yaml).diagnostics, []);
  for (const secret of [ID_A, ID_B, ID_OUT, PERSON, "private note"])
    assert.ok(!yaml.includes(secret), secret);
  const parts = templateParts(yaml);
  assert.equal(parts.title, "Buying");
  assert.equal(parts.about, "What we buy.");
  assert.deepEqual(parts.lists, { state: { options: ["Open", "Done"] } });
  assert.deepEqual(
    parts.tables.map(({ key, title }) => [key, title]),
    [
      ["orders", "Orders"],
      ["suppliers", "Suppliers"],
    ],
  );
  const orders = parseTable(parts.tables[0].yaml).value;
  const types = Object.fromEntries(orders.columns.map((c) => [c.key, c.type]));
  assert.equal(orders.columns[1].table, "ws/suppliers");
  assert.equal(types.city, "lookup");
  assert.equal(types.site, "text");
  assert.equal(orders.rows, undefined);
  assert.equal(orders.examples, undefined);
  assert.deepEqual(orders.views[0].filters, [
    { key: "state", op: "is", value: "Open" },
  ]);
  assert.equal(orders.views[1].filters.length, 1);
  assert.deepEqual(orders.colours ?? [], []);
});

test("a template's example rows carry no person, no internal value and no name that is not in it", () => {
  const link = (text) => [{ id: "7", text }];
  const yaml = newTemplateText(
    given([
      [
        {
          name: "Cable",
          supplier: link("Nord"),
          site: link("Hall 1"),
          owner: PERSON,
          state: "Open",
          margin: 4321,
        },
        { name: "Rack", supplier: link("Gone GmbH"), state: "Done" },
      ],
      [{ name: "Nord", city: "Kiel" }],
    ]),
  );
  assert.deepEqual(loadTable(yaml).diagnostics, []);
  assert.ok(!yaml.includes("4321") && !yaml.includes(PERSON));
  const [orders, suppliers] = templateParts(yaml).tables.map(
    (table) => parseTable(table.yaml).value.examples,
  );
  assert.deepEqual(orders, [
    { name: "Cable", supplier: "Nord", site: "Hall 1", state: "Open" },
    { name: "Rack", state: "Done" },
  ]);
  assert.deepEqual(suppliers, [{ name: "Nord", city: "Kiel" }]);
});

test("a template that points at a table that exists is refused", () => {
  const yaml = newTemplateText(given(null)).replace(
    "ws/<suppliers>",
    `ws/${ID_B}`,
  );
  assert.ok(
    loadTable(yaml).diagnostics.some(({ code }) => code === "template-link"),
  );
  assert.equal(templateParts(yaml), null);
  assert.equal(templateParts("workbook: 1\ntitle: Plain\n"), null);
  assert.equal(templateParts(BUYING_SUPPLIERS), null);
});
