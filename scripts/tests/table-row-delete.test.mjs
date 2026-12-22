/**
 * DG-585 (delete rows, filtered new row): the plain parts of deleting ticked rows and of the value a
 * new row takes from the view. The rows a cell's menu deletes, the one ask above 20 rows, what one
 * undo step keeps (values and places) and where the rows come back, the delete in requests of 500
 * that leaves a row someone changed, the "is" conditions a new row takes and the ones it leaves
 * empty, the words, the ticked bar's delete, the ask, and a reader's grid without either.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-row-delete.test.mjs
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const { act, createElement: h, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (file) => readFileSync(`${root}${file}`, "utf8");
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const del = await load("src/managed/tables/table-row-delete.ts");
const labels = await load("src/managed/tables/labels.ts");
const grid = await load("src/managed/tables/table-grid.tsx");
const client = await load("src/managed/tables/table-client.ts");

const COLUMNS = [
  { key: "name", label: "Order", type: "text" },
  { key: "status", label: "Status", type: "choice", options: ["Open", "Done"] },
  { key: "days", label: "Days", type: "number" },
  { key: "due", label: "Due", type: "date" },
  { key: "paid", label: "Paid", type: "check" },
  { key: "owner", label: "Owner", type: "person" },
  { key: "weight", label: "Weight", type: "formula", formula: "days * 2" },
];
const row = (id, position, cells = {}) => ({
  id,
  version: 1,
  ...(position === undefined ? {} : { position }),
  cells,
});
const ids = (list) => list.map((r) => r.id);

// --- Which rows, and the one ask ---------------------------------------------------------------

test("up to 20 rows go at once; 21 and more ask once first", () => {
  assert.equal(del.DELETE_ASK_ABOVE, 20);
  assert.equal(del.needsDeleteAsk(1), false);
  assert.equal(del.needsDeleteAsk(20), false);
  assert.equal(del.needsDeleteAsk(21), true);
  assert.equal(del.needsDeleteAsk(500), true);
});

test("a cell's menu deletes every ticked row when its row is ticked, else that row alone", () => {
  const ticked = new Set(["r-1", "r-3"]);
  assert.deepEqual(del.rowsForMenu("r-3", ticked).sort(), ["r-1", "r-3"]);
  assert.deepEqual(del.rowsForMenu("r-2", ticked), ["r-2"]);
  assert.deepEqual(del.rowsForMenu("r-2", new Set()), ["r-2"]);
});

test("Shift+click ticks a run: the tick column is the grid library's own, for editors only", () => {
  // The library ticks every row between the last one toggled and the Shift+clicked one, in the
  // order shown (`SelectRowCell`); Atlas adds the library's tick column, and only for an editor.
  const editors = read("src/managed/tables/table-cell-editors.tsx");
  assert.match(
    editors,
    /return canEdit \? \[numberedTicks\(\), \.\.\.defs\] : defs;/,
  );
  // Its cell is the library's own, drawn over the row's number.
  assert.match(editors, /const ticks = createSelectionColumn<TableRow>\(\)/);
  const library = read(
    "node_modules/@elabs-ai/components-data/src/data-table/data-table.tsx",
  );
  assert.match(library, /const lastToggledRow = new WeakMap/);
  assert.match(
    library,
    /if \(!event\.shiftKey \|\| last === undefined \|\| last === row\.id\) return;/,
  );
});

// --- One undo step: values and places --------------------------------------------------------------

test("the undo entry keeps each deleted row's editable values, its position and the row above it that stays", () => {
  const list = [
    row("r-1", "1", { name: "A", status: "Open", weight: 4 }),
    row("r-2", "2", { name: "B", days: 3, weight: 6 }),
    row("r-3", "3", { name: "C" }),
    row("r-4", "4", { name: "D", owner: "p-1" }),
  ];
  const kept = del.deletedRows(list, ["r-4", "r-1", "r-3"], COLUMNS);
  assert.deepEqual(kept, [
    // The first row has none above it that stays: it comes back at the top.
    {
      rowId: "r-1",
      cells: { name: "A", status: "Open" },
      position: "1",
      first: true,
    },
    // A formula is worked out again, never written.
    { rowId: "r-3", cells: { name: "C" }, position: "3", after: "r-2" },
    {
      rowId: "r-4",
      cells: { name: "D", owner: "p-1" },
      position: "4",
      after: "r-2",
    },
  ]);
  // A row not loaded is not in the entry.
  assert.deepEqual(del.deletedRows(list, ["gone"], COLUMNS), []);
});

test("one undo shows the rows where they were: in order after the row above, or at the top", () => {
  const list = [
    row("r-1", "1"),
    row("r-2", "2"),
    row("r-3", "3"),
    row("r-4", "4"),
  ];
  const entry = del.deletedRows(list, ["r-1", "r-3", "r-4"], COLUMNS);
  const left = list.filter((r) => r.id === "r-2");
  // Made again under new ids (the fallback when the server refuses the undelete by id).
  const made = entry.map((r, i) => row(`n-${i + 1}`, r.position, r.cells));
  const places = entry.map(del.placeOf);
  assert.deepEqual(places, [
    { position: "1", after: null, first: true },
    { position: "3", after: "r-2" },
    { position: "4", after: "r-2" },
  ]);
  assert.deepEqual(ids(del.placeRows(left, made, places)), [
    "n-1",
    "r-2",
    "n-2",
    "n-3",
  ]);
  // A row with no place, or a place whose row is not loaded, goes at the end.
  assert.deepEqual(
    ids(
      del.placeRows(
        list,
        [row("x", "9"), row("y", "8")],
        [undefined, { position: "8", after: "gone" }],
      ),
    ),
    ["r-1", "r-2", "r-3", "r-4", "x", "y"],
  );
  // Shift+Enter's single row below its row is placed as before.
  assert.deepEqual(
    ids(
      del.placeRows(
        list,
        [row("z", "1.5")],
        [{ position: "1.5", after: "r-1" }],
      ),
    ),
    ["r-1", "z", "r-2", "r-3", "r-4"],
  );
  assert.equal(del.placeOf({ rowId: "a", cells: {} }), undefined);
});

test("the delete goes 500 rows a request, leaves a row someone changed since, and stops on another refusal", async () => {
  const many = Array.from({ length: 1001 }, (_, i) => `r-${i}`);
  const sent = [];
  const out = await del.deleteInChunks(
    many,
    (id) => (id === "r-0" ? 7 : undefined),
    async (rows) => {
      sent.push(rows);
      return rows.length === 1 ? 2 : 1;
    },
  );
  // What each request says of rows elsewhere adds up.
  assert.equal(out.linked, 4);
  assert.deepEqual(
    sent.map((s) => s.length),
    [500, 500, 1],
  );
  assert.deepEqual(sent[0][0], { rowId: "r-0", version: 7 });
  assert.deepEqual(sent[0][1], { rowId: "r-1" });
  assert.equal(out.gone.length, 1001);
  assert.equal(out.error, null);

  const changed = Object.assign(new Error("changed"), {
    name: "TableApiError",
    code: "cell-changed",
    rows: [
      {
        id: "b",
        found: true,
        version: 3,
        cells: {},
        authors: {},
        updatedBy: "u-2",
      },
      {
        id: "c",
        found: false,
        version: 0,
        cells: {},
        authors: {},
        updatedBy: null,
      },
    ],
  });
  const tries = [];
  const clash = await del.deleteInChunks(
    ["a", "b", "c"],
    () => 1,
    async (rows) => {
      tries.push(rows.map((r) => r.rowId));
      if (tries.length === 1) throw changed;
      return 0;
    },
  );
  assert.deepEqual(tries, [
    ["a", "b", "c"],
    ["a", "c"],
  ]);
  assert.deepEqual(clash.gone, ["a", "c"]);
  assert.deepEqual(
    clash.stayed.map((r) => r.id),
    ["b"],
  );
  assert.equal(clash.error, null);

  const refused = new Error("nope");
  const stopped = await del.deleteInChunks(
    ["a", "b", "c"],
    () => undefined,
    async (rows) => {
      if (rows[0].rowId === "c") throw refused;
      return 3;
    },
    2,
  );
  assert.deepEqual(stopped.gone, ["a", "b"]);
  assert.equal(stopped.error, refused);
  assert.equal(stopped.linked, 3);
});

// --- A new row takes the view's "is" values ----------------------------------------------------------

test('a new row takes each text or choice column\'s "is" value, so it stays in view', () => {
  assert.deepEqual(
    del.filterDefaults(
      [
        { key: "status", op: "is", value: "Open" },
        { key: "name", op: "is", value: "North" },
        // The first condition of a column wins.
        { key: "status", op: "is", value: "Done" },
      ],
      COLUMNS,
    ),
    { status: "Open", name: "North" },
  );
});

test("every other condition leaves the new row's cell empty: ranges, contains, is not, empty, yes or no, and a person's other conditions", () => {
  const empty = [
    { key: "days", op: "above", value: "3" },
    { key: "days", op: "below", value: "9" },
    { key: "due", op: "before", value: "2026-12-01" },
    { key: "due", op: "after", value: "2026-11-01" },
    { key: "name", op: "has", value: "Nor" },
    { key: "status", op: "isNot", value: "Done" },
    { key: "status", op: "empty", value: "" },
    { key: "owner", op: "notEmpty", value: "" },
    { key: "paid", op: "is", value: "true" },
    // A choice the column no longer offers, a computed column, a column gone, a blank value.
    { key: "status", op: "is", value: "Gone" },
    { key: "weight", op: "is", value: "4" },
    { key: "missing", op: "is", value: "x" },
    { key: "name", op: "is", value: "  " },
  ];
  assert.deepEqual(del.filterDefaults(empty, COLUMNS), {});
  assert.deepEqual(del.filterDefaults(undefined, COLUMNS), {});
});

test('a person column\'s "is" value is taken: an id as is, "@me" as the signed-in person, none without one', () => {
  const id = [{ key: "owner", op: "is", value: "p-1" }];
  const me = [{ key: "owner", op: "is", value: "@me" }];
  assert.deepEqual(del.filterDefaults(id, COLUMNS), { owner: "p-1" });
  assert.deepEqual(del.filterDefaults(me, COLUMNS, "p-9"), { owner: "p-9" });
  assert.deepEqual(del.filterDefaults(me, COLUMNS, null), {});
  assert.deepEqual(del.filterDefaults(me, COLUMNS), {});
});

test("the row's own typed or pasted value wins over the view's; an empty one takes it", () => {
  const defaults = { status: "Open", name: "North" };
  assert.deepEqual(del.withDefaults({ name: "South" }, defaults), {
    name: "South",
    status: "Open",
  });
  assert.deepEqual(del.withDefaults({ status: "", days: 2 }, defaults), {
    status: "Open",
    days: 2,
    name: "North",
  });
  assert.deepEqual(del.withDefaults({ name: "A" }, {}), { name: "A" });
});

test("the editing hook gives the view's values to typed, pasted and Shift+Enter rows, never to undo or Duplicate", () => {
  const source = read("src/managed/tables/table-grid.tsx");
  assert.match(source, /makeRows\(takeView\(overflow\.cellsList\)\)/);
  assert.match(source, /makeRows\(takeView\(found\.cellsList\)\)/);
  // The new-row line, or a board lane's Add, whose lane wins over the view's own values.
  assert.match(
    source,
    /makeRows\(\s*takeView\(spread\)\.map\(\(cells\) => \(\{ \.\.\.cells, \.\.\.given \}\)\),\s*\)/,
  );
  assert.match(source, /makeRows\(takeView\(\[cells\]\), \[place\]\)/);
  assert.equal(source.match(/makeRows\(\s*takeView\(/g)?.length, 4);
  const view = read("src/managed/tables/table-asset-view.tsx");
  assert.match(view, /filters: look\.filters,/);
});

// --- Words and controls --------------------------------------------------------------------------

test("the words: Delete row, Delete 3 rows, the toast and the ask", () => {
  assert.equal(labels.deleteRowsLabel(1), "Delete row");
  assert.equal(labels.deleteRowsLabel(3), "Delete 3 rows");
  assert.equal(labels.rowsDeleted(1), "1 row deleted");
  assert.equal(labels.rowsDeleted(21), "21 rows deleted");
  assert.equal(
    labels.rowsDeleted(1, 1),
    "1 row deleted. 1 row elsewhere shows it as deleted",
  );
  assert.equal(
    labels.rowsDeleted(1, 2),
    "1 row deleted. 2 rows elsewhere show it as deleted",
  );
  assert.equal(labels.DELETE_ROWS_ASK.title(21), "Delete 21 rows?");
  // Undo brings the same rows back by id; the ask says what comes with them, and promises no
  // links: a row's own outgoing links are not restored.
  assert.equal(
    labels.DELETE_ROWS_ASK.description,
    "Undo brings them back with their comments and history.",
  );
});

test("the ticked bar's delete is a bare icon button named for the count, and deletes the ticked rows", async () => {
  const asked = [];
  const editing = {
    ticked: new Set(["r-1", "r-2"]),
    setForTicked: () => {},
    clearTicks: () => {},
    duplicateTicked: async () => {},
    deleteRows: (list) => asked.push([...list]),
  };
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () =>
    reactRoot.render(h(grid.TickedBar, { editing, columns: COLUMNS })),
  );
  try {
    const button = host.querySelector('button[aria-label="Delete 2 rows"]');
    assert.ok(button, "a Delete 2 rows button");
    assert.equal(button.textContent.trim(), "", "an icon, no word on it");
    await act(async () => button.click());
    assert.deepEqual(
      asked.map((l) => l.sort()),
      [["r-1", "r-2"]],
    );
  } finally {
    await act(async () => reactRoot.unmount());
    host.remove();
  }
});

test("the ask before more than 20 rows: Cancel keeps them, Delete deletes", async () => {
  for (const [name, yes] of [
    ["Cancel", false],
    ["Delete", true],
  ]) {
    const answers = [];
    const host = document.createElement("div");
    document.body.append(host);
    const reactRoot = createRoot(host);
    await act(async () =>
      reactRoot.render(
        h(grid.DeleteRowsAsk, {
          count: 21,
          onAnswer: (answer) => answers.push(answer),
        }),
      ),
    );
    try {
      const ask = document.querySelector('[data-slot="table-delete-rows-ask"]');
      assert.ok(ask, "the ask is open");
      assert.match(ask.textContent, /Delete 21 rows\?/);
      const button = [...ask.querySelectorAll("button")].find(
        (b) => b.textContent.trim() === name,
      );
      assert.ok(button, name);
      await act(async () => button.click());
      assert.deepEqual(answers, [yes]);
    } finally {
      await act(async () => reactRoot.unmount());
      host.remove();
    }
  }
});

const gridMarkup = (canEdit) =>
  renderToStaticMarkup(
    h(grid.TableGrid, {
      columns: COLUMNS.slice(0, 2),
      rows: [
        row("r-1", "1", { name: "A", status: "Open" }),
        row("r-2", "2", { name: "B" }),
      ],
      canEdit,
      editing: {
        onCellEdit() {},
        onCellSelectionChange() {},
        notePaste() {},
        unsaved: new Set(),
        undo() {},
        redo() {},
        gesture: { current: "edit" },
        rowSelection: { "r-1": true, "r-2": true },
        setRowSelection() {},
        ticked: new Set(["r-1", "r-2"]),
        addRowFromText: async () => true,
        setForTicked() {},
        clearTicks() {},
        deleteRows() {},
        menuRows: (id) => [id],
        deleteAsk: null,
      },
      loading: false,
      hasMore: false,
      loadingMore: false,
      onLoadMore() {},
    }),
  );

test("a reader gets no tick column and no delete; an editor with ticked rows gets both", () => {
  const reader = gridMarkup(false);
  assert.doesNotMatch(reader, /data-column="select"/);
  assert.doesNotMatch(reader, /Delete (row|\d+ rows)/);
  const editor = gridMarkup(true);
  assert.match(editor, /data-column="select"/);
  assert.match(editor, /aria-label="Delete 2 rows"/);
});

// --- The editing hook, against a scripted server ---------------------------------------------------

const reply = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/**
 * A fake server: a POST of rows gets new ids (n-1, n-2, ...) at version 1, a DELETE nothing. An
 * undelete (`POST …/rows/undelete`, `{ids}`) brings the same ids back, each one version on
 * (`version`, set by a test, starts at 2). A read of rows by id answers none.
 */
function fakeServer() {
  const calls = [];
  let made = 0;
  const state = { version: 2 };
  const fetcher = async (path, init = {}) => {
    if (path === "/api/auth/csrf") return reply(200, { token: "t".repeat(40) });
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ method: init.method ?? "GET", path, body });
    if (!init.method && /\/rows\?ids=/.test(path))
      return reply(200, { rows: [], nextCursor: null, marked: 0 });
    if (init.method === "POST" && path.endsWith("/rows/undelete"))
      return reply(200, {
        rows: body.ids.map((rowId) => ({ rowId, version: state.version })),
      });
    if (init.method === "POST")
      return reply(200, {
        seq: 1,
        rows: body.rows.map(() => ({ id: `n-${++made}`, version: 1 })),
      });
    return reply(200, {});
  };
  return { calls, state, transport: client.createTableTransport(fetcher) };
}

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });

async function mountEditing(initialRows, server, more = {}) {
  const toasts = [];
  const counts = [];
  const box = { api: null, rows: initialRows };
  function Harness() {
    const [rows, setRows] = useState(initialRows);
    box.rows = rows;
    box.api = grid.useTableEditing({
      ...more,
      tableId: "t-1",
      columns: more.columns ?? COLUMNS,
      rows,
      setRows,
      canEdit: true,
      onSaving: () => {},
      onRowCount: (delta) => counts.push(delta),
      transport: server.transport,
      notify: (message, undo) => toasts.push({ message, undo }),
    });
    return null;
  }
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () => reactRoot.render(h(Harness)));
  return {
    api: () => box.api,
    ids: () => box.rows.map((r) => r.id),
    rows: () => box.rows,
    toasts,
    counts,
    unmount: async () => {
      await act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}

const THREE = () => [
  row("r-1", "1", { name: "A", days: 3, weight: 6 }),
  row("r-2", "2", { name: "B" }),
  row("r-3", "3", { name: "C", status: "Done" }),
];

test("deleting ticked rows is one step: one undo brings the same rows back by id where they were, redo deletes them again", async () => {
  const server = fakeServer();
  const view = await mountEditing(THREE(), server);
  try {
    await act(async () =>
      view.api().setRowSelection({ "r-1": true, "r-3": true }),
    );
    await act(async () => view.api().deleteRows([...view.api().ticked]));
    await settle();
    const deletes = server.calls.filter((c) => c.method === "DELETE");
    assert.equal(deletes.length, 1);
    assert.deepEqual(
      deletes[0].body.rows.map((r) => [r.rowId, r.version]).sort(),
      [
        ["r-1", 1],
        ["r-3", 1],
      ],
    );
    assert.deepEqual(view.ids(), ["r-2"]);
    assert.deepEqual(view.counts, [-2]);
    assert.equal(view.api().ticked.size, 0);
    const toast = view.toasts.at(-1);
    assert.equal(toast.message, "2 rows deleted");
    assert.equal(typeof toast.undo, "function");

    await act(async () => toast.undo());
    await settle();
    // One undelete of the same ids; no row is made anew.
    const undeletes = server.calls.filter((c) =>
      c.path.endsWith("/rows/undelete"),
    );
    assert.equal(undeletes.length, 1);
    assert.deepEqual(Object.keys(undeletes[0].body), ["ids"]);
    assert.deepEqual([...undeletes[0].body.ids].sort(), ["r-1", "r-3"]);
    assert.equal(
      server.calls.filter(
        (c) => c.method === "POST" && c.path.endsWith("/rows"),
      ).length,
      0,
    );
    // The same ids, where they were, with their values.
    assert.deepEqual(view.ids(), ["r-1", "r-2", "r-3"]);
    assert.deepEqual(view.counts, [-2, 2]);
    assert.equal(view.rows()[2].cells.status, "Done");

    await act(async () => view.api().redo());
    await settle();
    const again = server.calls.filter((c) => c.method === "DELETE").at(-1);
    assert.deepEqual(again.body.rows.map((r) => [r.rowId, r.version]).sort(), [
      ["r-1", 2],
      ["r-3", 2],
    ]);
    assert.deepEqual(view.ids(), ["r-2"]);

    server.state.version = 3;
    await act(async () => view.api().undo());
    await settle();
    assert.deepEqual(view.ids(), ["r-1", "r-2", "r-3"]);
  } finally {
    await view.unmount();
  }
});

test("more than 20 rows ask first: no sends nothing, yes deletes them in one step", async () => {
  const server = fakeServer();
  const many = Array.from({ length: 21 }, (_, i) =>
    row(`r-${i}`, String(i + 1), { name: `R${i}` }),
  );
  const view = await mountEditing(many, server);
  try {
    const all = many.map((r) => r.id);
    await act(async () => view.api().deleteRows(all));
    assert.equal(view.api().deleteAsk.length, 21);
    assert.equal(server.calls.length, 0);
    await act(async () => view.api().answerDelete(false));
    assert.equal(view.api().deleteAsk, null);
    assert.equal(server.calls.length, 0);
    assert.equal(view.ids().length, 21);

    await act(async () => view.api().deleteRows(all));
    await act(async () => view.api().answerDelete(true));
    await settle();
    assert.equal(server.calls.filter((c) => c.method === "DELETE").length, 1);
    assert.deepEqual(view.ids(), []);
    assert.equal(view.toasts.at(-1).message, "21 rows deleted");

    // Twenty go without asking.
    const twenty = fakeServer();
    const small = await mountEditing(many.slice(0, 20), twenty);
    try {
      await act(async () =>
        small.api().deleteRows(many.slice(0, 20).map((r) => r.id)),
      );
      await settle();
      assert.equal(small.api().deleteAsk, null);
      assert.equal(twenty.calls.filter((c) => c.method === "DELETE").length, 1);
    } finally {
      await small.unmount();
    }
  } finally {
    await view.unmount();
  }
});

test("a row added under Show only takes the shown value; a range condition leaves its column empty", async () => {
  const server = fakeServer();
  const view = await mountEditing(THREE(), server, {
    filters: [
      { key: "status", op: "is", value: "Open" },
      { key: "days", op: "above", value: "2" },
    ],
  });
  try {
    await act(async () => {
      await view.api().addRowFromText("Fresh");
    });
    assert.deepEqual(server.calls.at(-1).body.rows, [
      { cells: { name: "Fresh", status: "Open" } },
    ]);
    await act(async () => {
      await view.api().addRowBelow("r-1");
    });
    assert.deepEqual(server.calls.at(-1).body.rows[0].cells, {
      status: "Open",
    });
  } finally {
    await view.unmount();
  }
});
