/**
 * DG-585 (tools bar): the pure state of the table page's tools (filter, sort, group, hidden columns,
 * row height), how it becomes a rows request, how a refusal changes it, and how the browser keeps
 * it. React free: nothing here renders.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-view-state.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const state = await load("src/managed/tables/table-view-state.ts");
const client = await load("src/managed/tables/table-client.ts");
const labels = await load("src/managed/tables/labels.ts");

const COLUMNS = [
  { key: "name", label: "Order", type: "text" },
  { key: "status", label: "Status", type: "choice", options: ["Open", "Done"] },
  { key: "days", label: "Days", type: "number" },
  { key: "paid", label: "Paid", type: "check" },
  { key: "due", label: "Due", type: "date" },
  { key: "owner", label: "Owner", type: "person" },
];
const none = state.emptyViewState();
const WORDS = { yes: "Yes", no: "No" };
const TOKEN = "t".repeat(40);
const reply = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

test("the conditions each column type offers are the prototype's words", () => {
  const words = (key) =>
    state
      .opsFor(COLUMNS.find((c) => c.key === key))
      .map((op) => labels.CONDITION_WORDS[op]);
  assert.deepEqual(words("name"), ["contains", "is", "is empty"]);
  assert.deepEqual(words("status"), ["is", "is not", "is empty"]);
  // A person is picked from the people list (its id), never typed (review round 2, F3).
  assert.deepEqual(words("owner"), [
    "is",
    "is not",
    "is empty",
    "is not empty",
  ]);
  assert.deepEqual(words("days"), ["is above", "is below", "is empty"]);
  assert.deepEqual(words("due"), ["is before", "is after", "is empty"]);
  assert.deepEqual(words("paid"), ["is"]);
});

test("filters are sent in the API's words, typed, and a half-typed one is not sent", () => {
  const filters = [
    { key: "status", op: "isNot", value: "Done" },
    { key: "days", op: "above", value: "3" },
    { key: "paid", op: "is", value: "true" },
    { key: "name", op: "has", value: "ab" },
    { key: "due", op: "before", value: "2026-01-01" },
    { key: "owner", op: "empty", value: "" },
    { key: "name", op: "is", value: "" },
    { key: "days", op: "below", value: "abc" },
    { key: "gone", op: "is", value: "x" },
  ];
  assert.deepEqual(state.toApiFilter(filters, COLUMNS), [
    { key: "status", op: "is-not", value: "Done" },
    { key: "days", op: "gt", value: 3 },
    { key: "paid", op: "is", value: true },
    { key: "name", op: "contains", value: "ab" },
    { key: "due", op: "lt", value: "2026-01-01" },
    { key: "owner", op: "empty" },
  ]);
  assert.equal(state.filterParam([], COLUMNS), null);
  assert.equal(
    state.filterParam([{ key: "status", op: "is", value: "Open" }], COLUMNS),
    '[{"key":"status","op":"is","value":"Open"}]',
  );
});

test("a filter and a sort reach the rows address as exact query text", () => {
  const filter = state.filterParam(
    [{ key: "status", op: "is", value: "Open" }],
    COLUMNS,
  );
  const sort = state.sortParam({
    ...none,
    sort: { key: "days", desc: true },
  });
  assert.equal(sort, "-days");
  assert.equal(
    client.rowsPageAddress("t-1", null, null, 100, { filter, sort }),
    "/api/v1/tables/t-1/rows?limit=100&filter=%5B%7B%22key%22%3A%22status%22%2C%22op%22%3A%22is%22%2C%22value%22%3A%22Open%22%7D%5D&sort=-days",
  );
  assert.equal(
    client.rowsPageAddress("t-1", "open", "c1", 50, { sort: "status" }),
    "/api/v1/tables/t-1/rows?limit=50&view=open&sort=status&after=c1",
  );
  // Without the person's conditions the address is what it was.
  assert.equal(
    client.rowsPageAddress("t-1", "open", null),
    "/api/v1/tables/t-1/rows?limit=100&view=open",
  );
  assert.equal(
    state.sortParam({ ...none, sort: { key: "days", desc: false } }),
    "days",
  );
});

test("a board asks for the view's own sort, never its lanes' column; a grid grouped asks for the group column", () => {
  const grouped = {
    ...none,
    group: "status",
    sort: { key: "days", desc: true },
  };
  // A grid: the saved view sends its grouping, a changed look its own sort (the group first).
  assert.equal(
    state.rowsSort(grouped, { dirty: false, board: false }),
    "status",
  );
  assert.equal(
    state.rowsSort(grouped, { dirty: true, board: false }),
    "status",
  );
  // A board by Status: sorting by Status would load only the first lanes (Doing, then Done).
  assert.equal(state.rowsSort(grouped, { dirty: false, board: true }), null);
  assert.equal(state.rowsSort(grouped, { dirty: true, board: true }), "-days");
  assert.equal(
    state.rowsSort({ ...grouped, sort: null }, { dirty: true, board: true }),
    null,
  );
});

test("grouping sorts the server's rows by the group column; the person's sort then orders inside groups", () => {
  const grouped = {
    ...none,
    group: "status",
    sort: { key: "days", desc: true },
  };
  assert.equal(state.sortParam(grouped), "status");
  const rows = [
    { id: "1", cells: { status: "Open", days: 1 } },
    { id: "2", cells: { status: "Open", days: 5 } },
    { id: "3", cells: { status: "Open", days: null } },
    { id: "4", cells: { status: "Done", days: 2 } },
    { id: "5", cells: { status: "Done", days: 9 } },
  ];
  assert.deepEqual(
    state.arrangeRows(rows, grouped, COLUMNS).map((r) => r.id),
    ["2", "1", "3", "5", "4"],
  );
  // Without a group the server's order stands.
  assert.equal(
    state.arrangeRows(rows, { ...none, sort: grouped.sort }, COLUMNS),
    rows,
  );
});

test("count and rows requests carry the same filter; the count body is exact", async () => {
  const calls = [];
  const fetcher = async (path, init = {}) => {
    if (path === "/api/auth/csrf") return reply(200, { token: TOKEN });
    calls.push({ path, body: init.body ? JSON.parse(init.body) : null });
    return reply(200, { documentId: "t-1", count: 7, marked: 0 });
  };
  const transport = client.createTableTransport(fetcher);
  const filter = state.toApiFilter(
    [{ key: "status", op: "is", value: "Open" }],
    COLUMNS,
  );
  assert.equal(
    await client.fetchRowCount("t-1", { view: null, filter, transport }),
    7,
  );
  await client.fetchRowCount("t-1", { view: "open", filter, transport });
  await client.fetchRowCount("t-1", { view: "open", transport });
  assert.deepEqual(
    calls.map((c) => c.body),
    [
      { filter: [{ key: "status", op: "is", value: "Open" }] },
      { view: "open", filter: [{ key: "status", op: "is", value: "Open" }] },
      { view: "open" },
    ],
  );
});

test("a page answer names unsortable columns when the server does, and none when it does not", async () => {
  const seen = [];
  const answer = (extra) => async (path) => {
    seen.push(path);
    return reply(200, { rows: [], nextCursor: null, marked: 0, ...extra });
  };
  const withList = await client.fetchRowsPage("t-1", {
    view: null,
    after: null,
    sort: "-days",
    fetcher: answer({ unsortableColumns: ["notes"] }),
  });
  assert.deepEqual(withList.unsortableColumns, ["notes"]);
  const without = await client.fetchRowsPage("t-1", {
    view: null,
    after: null,
    fetcher: answer({}),
  });
  assert.deepEqual(without.unsortableColumns, []);
  assert.equal(seen[0], "/api/v1/tables/t-1/rows?limit=100&sort=-days");
});

test("a refusal's column and message reach the caller", async () => {
  const fetcher = async () =>
    reply(422, {
      code: "too-large-to-sort",
      error: "Too big to sort.",
      key: "notes",
    });
  await assert.rejects(
    client.fetchRowsPage("t-1", {
      view: null,
      after: null,
      sort: "notes",
      fetcher,
    }),
    (error) =>
      client.isTableApiError(error) &&
      error.code === "too-large-to-sort" &&
      error.key === "notes" &&
      error.message === "Too big to sort.",
  );
});

test("refusals: too-large-to-sort and hidden-source drop the sort or condition and say why; unknown-column drops quietly", () => {
  const held = {
    ...none,
    filters: [
      { key: "status", op: "is", value: "Open" },
      { key: "owner", op: "is", value: "Ada" },
    ],
    sort: { key: "name", desc: false },
    group: "status",
    hidden: ["due"],
  };
  const tooLarge = state.applyRefusal(held, {
    code: "too-large-to-sort",
    key: "name",
    message: "Too many rows to sort by Order.",
  });
  assert.equal(tooLarge.handled, true);
  assert.equal(tooLarge.toast, "Too many rows to sort by Order.");
  assert.equal(tooLarge.state.sort, null);
  assert.equal(tooLarge.state.group, "status");
  assert.equal(tooLarge.state.filters.length, 2);

  const hiddenSource = state.applyRefusal(held, {
    code: "hidden-source",
    key: "owner",
    message: "Owner comes from a table you cannot read.",
  });
  assert.equal(hiddenSource.toast, "Owner comes from a table you cannot read.");
  assert.deepEqual(hiddenSource.state.filters, [
    { key: "status", op: "is", value: "Open" },
  ]);
  assert.deepEqual(hiddenSource.state.sort, held.sort);

  const unknown = state.applyRefusal(held, {
    code: "unknown-column",
    key: "status",
    message: "Unknown column.",
  });
  assert.equal(unknown.toast, null);
  assert.deepEqual(unknown.state.filters, [
    { key: "owner", op: "is", value: "Ada" },
  ]);
  assert.equal(unknown.state.group, null);

  const other = state.applyRefusal(held, {
    code: "forbidden",
    key: null,
    message: "No.",
  });
  assert.equal(other.handled, false);
  assert.equal(other.state, held);
});

test("the reducer: the sort cycles up, down, off; the first column cannot be hidden; row height takes only the three", () => {
  const step = (s, action) => state.reduceView(s, action, COLUMNS);
  let s = step(none, { type: "cycleSort", key: "days" });
  assert.deepEqual(s.sort, { key: "days", desc: false });
  s = step(s, { type: "turnSort" });
  assert.deepEqual(s.sort, { key: "days", desc: true });
  s = step(s, { type: "cycleSort", key: "days" });
  assert.equal(s.sort, null);
  assert.deepEqual(
    step(none, { type: "setHidden", key: "name", hidden: true }).hidden,
    [],
  );
  assert.deepEqual(
    step(none, { type: "setHidden", key: "due", hidden: true }).hidden,
    ["due"],
  );
  assert.equal(step(none, { type: "setRowHeight", height: 44 }).rowHeight, 44);
  assert.equal(step(none, { type: "setRowHeight", height: 41 }).rowHeight, 28);
  const added = step(none, { type: "addFilter", column: COLUMNS[1] });
  assert.deepEqual(added.filters, [{ key: "status", op: "is", value: "Open" }]);
  // Picking another column starts that column's own first condition.
  const moved = step(added, {
    type: "setFilter",
    index: 0,
    patch: {},
    column: COLUMNS[2],
  });
  assert.deepEqual(moved.filters, [{ key: "days", op: "above", value: "" }]);
});

const ADA = "0000000a-0000-4000-8000-00000000000a";

test("a person condition sends only a picked person id, lower case; a typed name or half an id is never sent", () => {
  const filters = [
    { key: "owner", op: "is", value: ADA.toUpperCase() },
    { key: "owner", op: "isNot", value: ADA },
    { key: "owner", op: "is", value: "Ada" },
    { key: "owner", op: "is", value: ADA.slice(0, 20) },
    { key: "owner", op: "isNot", value: "" },
  ];
  assert.deepEqual(state.toApiFilter(filters, COLUMNS), [
    { key: "owner", op: "is", value: ADA },
    { key: "owner", op: "is-not", value: ADA },
  ]);
  assert.equal(state.isPersonId(ADA), true);
  assert.equal(state.isPersonId(`${ADA} `), false);
});

test('is me: a person condition holding "@me" is sent as "@me" for the server to resolve; a typed "me" is never sent, and "@me" on a text column is text', () => {
  assert.equal(state.FILTER_ME, "@me");
  assert.deepEqual(
    state.toApiFilter(
      [
        { key: "owner", op: "is", value: "@me" },
        { key: "owner", op: "isNot", value: "@me" },
        { key: "owner", op: "is", value: "me" },
        { key: "owner", op: "is", value: "@ME" },
      ],
      COLUMNS,
    ),
    [
      { key: "owner", op: "is", value: "@me" },
      { key: "owner", op: "is-not", value: "@me" },
    ],
  );
  const saved = state.savedViewState(
    {
      id: "mine",
      name: "Mine",
      kind: "grid",
      filters: [{ key: "owner", op: "is", value: "@me" }],
      hidden: [],
    },
    COLUMNS,
  );
  assert.equal(
    state.filterParam(saved.filters, COLUMNS),
    `[{"key":"owner","op":"is","value":"@me"}]`,
  );
});

test("a saved view's person condition keeps its person id and is sent as the view says", () => {
  const saved = state.savedViewState(
    {
      id: "mine",
      name: "Ada's",
      kind: "grid",
      filters: [{ key: "owner", op: "isNot", value: ADA }],
      hidden: [],
    },
    COLUMNS,
  );
  assert.deepEqual(saved.filters, [{ key: "owner", op: "isNot", value: ADA }]);
  assert.equal(
    state.filterParam(saved.filters, COLUMNS),
    `[{"key":"owner","op":"is-not","value":"${ADA}"}]`,
  );
});

test("a person chip names the person, an unknown id as 'Unknown person', never the id or an email", () => {
  const words = { ...WORDS, unknownPerson: "Unknown person" };
  const names = { [ADA]: "Ada Lovelace" };
  const chip = (filter) =>
    state.filterChipText(filter, COLUMNS, words, (id) => names[id] ?? null);
  assert.equal(
    chip({ key: "owner", op: "is", value: ADA }),
    "Owner is Ada Lovelace",
  );
  assert.equal(
    chip({ key: "owner", op: "isNot", value: ADA }),
    "Owner is not Ada Lovelace",
  );
  const other = "0000000b-0000-4000-8000-00000000000b";
  assert.equal(
    chip({ key: "owner", op: "is", value: other }),
    "Owner is Unknown person",
  );
  assert.equal(chip({ key: "owner", op: "is", value: "" }), "Owner is …");
  assert.doesNotMatch(chip({ key: "owner", op: "is", value: other }), /0000/);
  // "@me" is the person reading: "Owner is me", never the raw value.
  assert.equal(
    state.filterChipText(
      { key: "owner", op: "is", value: "@me" },
      COLUMNS,
      { ...words, me: "me" },
      () => null,
    ),
    "Owner is me",
  );
  assert.equal(
    chip({ key: "owner", op: "isNot", value: "@me" }),
    "Owner is not me",
  );
});

test("chips say what is on: 'Status is Open', 'Owner is empty', a missing value as an ellipsis", () => {
  const chip = (filter) => state.filterChipText(filter, COLUMNS, WORDS);
  assert.equal(
    chip({ key: "status", op: "is", value: "Open" }),
    "Status is Open",
  );
  assert.equal(
    chip({ key: "owner", op: "empty", value: "" }),
    "Owner is empty",
  );
  assert.equal(
    chip({ key: "days", op: "above", value: "" }),
    "Days is above …",
  );
  assert.equal(chip({ key: "paid", op: "is", value: "true" }), "Paid is Yes");
  assert.equal(chip({ key: "gone", op: "is", value: "x" }), null);
  assert.equal(labels.filterOnLabel(1), "1 condition is on");
  assert.equal(labels.filterOnLabel(3), "3 conditions are on");
  assert.equal(labels.hiddenChipLabel(2), "2 hidden");
  assert.equal(labels.foundInFirstRows(1200), "Found in the first 1,200 rows.");
});

test("the person's look is kept per table and view, differs from the saved one only when changed, and is forgotten on reset", () => {
  const store = new Map();
  const storage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => void store.set(k, v),
    removeItem: (k) => void store.delete(k),
  };
  const saved = state.savedViewState(
    { id: "open", name: "Open", kind: "grid", filters: [], hidden: [] },
    COLUMNS,
  );
  assert.equal(state.isDirty(saved, saved), false);
  const mine = {
    ...saved,
    filters: [{ key: "status", op: "is", value: "Open" }],
    hidden: ["due"],
    rowHeight: 44,
  };
  assert.equal(state.isDirty(mine, saved), true);
  state.storeView(storage, "t-1", "open", mine, saved);
  assert.equal(store.size, 1);
  assert.deepEqual(
    state.loadView(storage, "t-1", "open", COLUMNS, saved),
    mine,
  );
  // Another view or table does not see it.
  assert.deepEqual(
    state.loadView(storage, "t-1", "all", COLUMNS, saved),
    saved,
  );
  assert.deepEqual(
    state.loadView(storage, "t-2", "open", COLUMNS, saved),
    saved,
  );
  // A column that is gone leaves the kept look quietly.
  assert.deepEqual(
    state.loadView(
      storage,
      "t-1",
      "open",
      COLUMNS.filter((c) => c.key !== "due"),
      saved,
    ).hidden,
    [],
  );
  // Back to the saved view forgets it.
  state.storeView(storage, "t-1", "open", saved, saved);
  assert.equal(store.size, 0);
  // A broken storage never breaks the page.
  assert.deepEqual(
    state.loadView(
      { getItem: () => "{not json" },
      "t-1",
      "open",
      COLUMNS,
      saved,
    ),
    saved,
  );
  assert.equal(state.loadView(null, "t-1", "open", COLUMNS, saved), saved);
});

test("the saved view's own conditions are the start: 'isNot' stays in the view's words", () => {
  const defn = client.readTableDefinition(`
title: Orders
columns:
  - { key: name, label: Order, type: text }
  - { key: status, label: Status, type: choice, options: [Open, Done] }
views:
  - id: open
    name: Open
    kind: grid
    filters:
      - { key: status, op: isNot, value: Done }
    sort: { key: name, desc: true }
    group: status
    hidden: [name]
`);
  const saved = state.savedViewState(defn.views[0], defn.columns);
  assert.deepEqual(saved.filters, [
    { key: "status", op: "isNot", value: "Done" },
  ]);
  assert.deepEqual(saved.sort, { key: "name", desc: true });
  assert.equal(saved.group, "status");
  // The first column is never hidden, whatever the file says.
  assert.deepEqual(saved.hidden, []);
});

test("Find keeps the rows whose shown text holds the words, ignoring case, over every column, hidden ones too", () => {
  const text = (v) => (v === null || v === undefined ? "" : String(v));
  const cells = { name: "Blue Widget", status: "Open", due: "secret" };
  const shown = state.shownColumns(COLUMNS, ["due", "name"]);
  assert.deepEqual(
    shown.map((c) => c.key),
    ["name", "status", "days", "paid", "owner"],
  );
  assert.equal(state.rowMatchesFind(cells, shown, "widget", text), true);
  assert.equal(state.rowMatchesFind(cells, shown, "  OPEN ", text), true);
  assert.equal(state.rowMatchesFind(cells, shown, "secret", text), false);
  assert.equal(state.rowMatchesFind(cells, COLUMNS, "secret", text), true);
  assert.equal(state.rowMatchesFind(cells, shown, "", text), true);
});

test("a look the person did not change follows its saved view when a choice it names is renamed; a changed look stays", () => {
  const read = (word) =>
    client.readTableDefinition(`
title: Tasks
columns:
  - { key: name, label: Task, type: text }
  - { key: status, label: Status, type: choice, options: [Open, ${word}, Done] }
views:
  - id: doing
    name: Doing
    kind: grid
    filters:
      - { key: status, op: is, value: ${word} }
`);
  const before = read("Doing");
  const after = read("Started");
  const savedBefore = state.savedViewState(before.views[0], before.columns);
  const savedAfter = state.savedViewState(after.views[0], after.columns);
  const from = { saved: savedBefore, columns: before.columns };
  // Unchanged by the person: it takes the new word, so it asks for the saved view's rows again
  // (with "Doing" the server refuses the rows, and the page said the look no longer fits).
  const followed = state.followSaved(
    savedBefore,
    from,
    savedAfter,
    after.columns,
  );
  assert.deepEqual(followed.filters, [
    { key: "status", op: "is", value: "Started" },
  ]);
  assert.equal(state.queryDirty(followed, savedAfter, after.columns), false);
  // Changed by the person (sorted): it stays as it is.
  const sorted = { ...savedBefore, sort: { key: "name", desc: false } };
  assert.equal(
    state.followSaved(sorted, from, savedAfter, after.columns),
    sorted,
  );
  // The saved view asks for the same rows as before: the same look comes back.
  assert.equal(
    state.followSaved(savedBefore, from, savedBefore, before.columns),
    savedBefore,
  );
});

test("a look kept from before the rows were lowered opens at the same choice: Short, Medium, Tall", () => {
  const opened = (rowHeight) => {
    const store = new Map();
    const storage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
      removeItem: (k) => void store.delete(k),
    };
    const mine = { ...none, hidden: ["due"], rowHeight };
    state.storeView(storage, "t-1", "open", mine, none);
    return state.loadView(storage, "t-1", "open", COLUMNS, none).rowHeight;
  };
  assert.deepEqual([30, 36, 52].map(opened), [24, 28, 44]);
  assert.deepEqual([24, 28, 44].map(opened), [24, 28, 44]);
  assert.equal(opened(41), state.DEFAULT_ROW_HEIGHT);
});
