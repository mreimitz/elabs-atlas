/**
 * DG-585 (the opened row): Space on a row or the open icon opens it beside the grid with every
 * column, its changes of the last 90 days, previous and next; a cell or the row goes back to one
 * of its changes, and the table to a moment of the last 90 days, each shown first as the list of
 * what changes (the server's `dryRun` answer) and written only on Restore. A reader sees the row
 * and its changes and no restore offer. Under jsdom with the real components; the server is a
 * scripted fetch, nothing is written to disk.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-row-panel.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const { act, createElement: h, useState } = await import("react");
const { createRoot } = await import("react-dom/client");

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const labels = await load("src/managed/tables/labels.ts");
const client = await load("src/managed/tables/table-client.ts");
const grid = await load("src/managed/tables/table-grid.tsx");
const panel = await load("src/managed/tables/table-row-panel.tsx");
// The page and the session seam from one module graph (one React context).
const view = await load("scripts/tests/helpers/table-row-panel-entry.ts");

const COLUMNS = [
  { key: "name", label: "Order", type: "text" },
  { key: "status", label: "Status", type: "choice", options: ["Open", "Done"] },
  { key: "paid", label: "Paid", type: "check" },
];
const ROWS = [
  { id: "r-1", version: 1, cells: { name: "First", status: "Open" } },
  { id: "r-2", version: 3, cells: { name: "Second", status: "Done" } },
  { id: "r-3", version: 1, cells: { name: "Third", paid: true } },
];
const ANN = "11111111-1111-4111-8111-111111111111";
const personName = (id) => (id === ANN ? "Ann Example" : null);

const settle = (ms = 30) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

const reply = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/** The row's changes, newest first: Ann set Status through an assistant, someone made the row. */
const CHANGES = {
  documentId: "t-1",
  rowId: "r-2",
  hiddenColumns: [],
  changes: [
    {
      seq: 41,
      at: "2026-12-18T09:30:00.000Z",
      actor: ANN,
      via: "mcp",
      kind: "change",
      before: { status: "Open" },
      after: { status: "Done" },
    },
    {
      seq: 12,
      at: "2026-12-01T08:00:00.000Z",
      actor: "99999999-9999-4999-8999-999999999999",
      via: "browser",
      kind: "add",
      before: null,
      after: { name: "Second", status: "Open" },
    },
  ],
  nextBefore: null,
};

/**
 * A scripted server: the CSRF token, a row's changes, and the restore. Every request is kept;
 * `restore(body, n)` answers the nth restore call (a status and a body).
 */
function fakeServer({ restore, deleted } = {}) {
  const calls = [];
  let restores = 0;
  let deletedReads = 0;
  const fetcher = async (path, init = {}) => {
    if (path === "/api/auth/csrf") return reply(200, { token: "t".repeat(40) });
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method ?? "GET", path, body });
    if (deleted && /\/rows\/deleted\?/.test(path)) {
      deletedReads += 1;
      const [status, answer] = await deleted(path, deletedReads);
      return reply(status, answer);
    }
    if (/\/rows\/r-\d\/changes\?/.test(path)) return reply(200, CHANGES);
    if (path === "/api/v1/tables/t-1/restore") {
      restores += 1;
      // An answer may be a promise: a test decides when (and in which order) it arrives.
      const [status, answer] = await restore(body, restores);
      return reply(status, answer);
    }
    return reply(404, { code: "not-found", error: "Not found." });
  };
  return {
    calls,
    restores: () => calls.filter((c) => c.path.endsWith("/restore")),
    transport: client.createTableTransport(fetcher),
  };
}

/** A dry run's list for row r-2: Status goes back from Done to Open. */
const LIST = (basedOn = 50) => ({
  documentId: "t-1",
  scope: "cell",
  toSeq: 40,
  basedOn,
  changeSeq: null,
  rows: [
    {
      rowId: "r-2",
      action: "change",
      cells: { status: { now: "Done", then: "Open" } },
    },
  ],
  dryRun: true,
});

/** The panel inside a page that keeps the opened row; every move it asks for is kept. */
async function mountPanel({
  canEdit,
  start = "r-2",
  server,
  editing,
  columns = COLUMNS,
  rows: startRows = ROWS,
  live = false,
  onDelete,
}) {
  const moves = [];
  const restored = [];
  function Page() {
    const [rowId, setRowId] = useState(start);
    const [rows, setRows] = useState(startRows);
    // `live`: a write comes back into the rows, as the grid's own write does.
    const given =
      live && editing
        ? {
            ...editing,
            setCell: (id, key, value) => {
              editing.setCell(id, key, value);
              setRows((all) =>
                all.map((row) =>
                  row.id === id
                    ? { ...row, cells: { ...row.cells, [key]: value } }
                    : row,
                ),
              );
            },
          }
        : editing;
    return h(panel.TableRowPanel, {
      tableId: "t-1",
      tableTitle: "Orders",
      columns,
      rows,
      rowId,
      onRowChange: (next) => {
        moves.push(next);
        setRowId(next);
      },
      canEdit,
      personName,
      onRestored: () => restored.push(true),
      transport: server.transport,
      editing: given,
      onDelete,
    });
  }
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () => reactRoot.render(h(Page)));
  await settle();
  return {
    moves,
    restored,
    unmount: async () => {
      await act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}

const q = (selector) => document.querySelector(selector);
const qa = (selector) => [...document.querySelectorAll(selector)];
const click = (el) =>
  act(async () => {
    el.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });

async function press(target, key, extra = {}) {
  let event;
  await act(async () => {
    event = new window.KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...extra,
    });
    target.dispatchEvent(event);
  });
  return event;
}

// --- The words ----------------------------------------------------------------------------------

test("the opened row's words are the prototype's and none of the banned ones is shown", () => {
  const R = labels.ROW_LABELS;
  assert.equal(R.previousRow, "Previous row (Alt+↑)");
  assert.equal(R.nextRow, "Next row (Alt+↓)");
  assert.equal(R.openRowHint, "Open row (Space)");
  const shown = JSON.stringify([R, labels.VIA_LABELS]).toLowerCase();
  for (const word of ["relation", "lookup", "rollup", "field"])
    assert.ok(!shown.includes(word), word);
  assert.equal(
    labels.restoreCellLabel("Status", "Open"),
    "Restore Status to “Open”",
  );
  assert.equal(labels.restoreCellLabel("Status", ""), "Empty Status again");
  assert.equal(labels.moreRowsLabel(1), "And 1 more row");
  assert.equal(labels.moreRowsLabel(1200), "And 1,200 more rows");
});

// --- Opening: Space and the open icon ----------------------------------------------------------

test("Space opens the row it is on; the tick-box column, a modifier and an editor's check cell keep Space", () => {
  const cell = (row, col) => {
    const el = document.createElement("div");
    el.setAttribute("data-grid-row", row);
    el.setAttribute("data-grid-col", col);
    document.body.append(el);
    return el;
  };
  const key = (target, mods = {}) => ({
    key: " ",
    target,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...mods,
  });
  const open = (event, canEdit) =>
    grid.rowToOpen(event, COLUMNS, ROWS, canEdit);
  assert.equal(open(key(cell("r-2", "name")), false), "r-2", "a reader");
  assert.equal(open(key(cell("r-2", "status")), true), "r-2", "an editor");
  assert.equal(open(key(cell("r-2", "select")), true), null, "ticks the row");
  assert.equal(
    open(key(cell("r-3", "paid")), true),
    null,
    "an editor's Space toggles a check cell",
  );
  assert.equal(
    open(key(cell("r-3", "paid")), false),
    "r-3",
    "a reader cannot toggle, so Space opens the row",
  );
  assert.equal(open(key(cell("gone", "name")), false), null, "not loaded");
  assert.equal(
    open({ ...key(cell("r-1", "name")), key: "Enter" }, false),
    null,
  );
  for (const mod of ["ctrlKey", "metaKey", "altKey", "shiftKey"])
    assert.equal(open(key(cell("r-1", "name"), { [mod]: true }), false), null);
  assert.equal(open(key(document.body), false), null, "outside a cell");
  for (const el of qa("[data-grid-row]")) el.remove();
});

test("Space on a drawn cell opens the row for a reader, and the grid does not see the key", async () => {
  const opened = [];
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () =>
    reactRoot.render(
      h(grid.TableGrid, {
        columns: COLUMNS,
        rows: ROWS,
        canEdit: false,
        editing: {
          onCellEdit() {},
          onCellSelectionChange() {},
          notePaste() {},
          unsaved: new Set(),
          undo() {},
          redo() {},
          gesture: { current: "edit" },
          rowSelection: {},
          setRowSelection() {},
          ticked: new Set(),
          addRowFromText: async () => true,
          setForTicked() {},
          clearTicks() {},
          pickCell() {},
          searchPeople: async () => [],
        },
        loading: false,
        hasMore: false,
        loadingMore: false,
        onLoadMore() {},
        personName,
        onOpenRow: (rowId) => opened.push(rowId),
      }),
    ),
  );
  await settle();
  // jsdom draws no body cell (the grid is virtual); a bare cell stands in for one.
  const wrap = host.querySelector("[data-slot='table-grid']");
  const cell = document.createElement("div");
  cell.setAttribute("data-grid-row", "r-3");
  cell.setAttribute("data-grid-col", "status");
  cell.tabIndex = 0;
  wrap.append(cell);
  let reached = 0;
  const below = () => (reached += 1);
  cell.addEventListener("keydown", below);
  const event = await press(cell, " ");
  assert.deepEqual(opened, ["r-3"]);
  assert.ok(event.defaultPrevented, "the page does not scroll");
  assert.equal(reached, 0, "the grid's own Space (tick the row) is not run");
  await press(cell, "Enter");
  assert.deepEqual(opened, ["r-3"], "Enter does not open the row");
  await act(async () => reactRoot.unmount());
  host.remove();
});

test("the open icon in the first column opens its row, and keeps the cell's own value", async () => {
  const opened = [];
  const def = panel.withOpenButton(
    { id: "name", cell: () => h("span", { "data-value": "" }, "Second") },
    (rowId) => opened.push(rowId),
  );
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () =>
    reactRoot.render(def.cell({ row: { original: ROWS[1] } })),
  );
  assert.equal(host.querySelector("[data-value]").textContent, "Second");
  const icon = host.querySelector("[data-slot='table-open-row']");
  assert.equal(icon.getAttribute("aria-label"), "Open row (Space)");
  assert.equal(icon.tabIndex, -1, "out of the Tab order: Space does the same");
  assert.equal(
    host.querySelector("[data-slot='table-open-cell']").textContent,
    "Second",
    "the icon adds no text to the cell",
  );
  // React listens on its root (the host); the grid's own handlers sit above the cell.
  let downReached = false;
  const above = () => (downReached = true);
  document.body.addEventListener("pointerdown", above);
  await act(async () => {
    icon.dispatchEvent(new window.Event("pointerdown", { bubbles: true }));
  });
  document.body.removeEventListener("pointerdown", above);
  assert.equal(downReached, false, "the grid does not select the cell");
  await click(icon);
  assert.deepEqual(opened, ["r-2"]);
  await act(async () => reactRoot.unmount());
  host.remove();
});

// --- The panel ----------------------------------------------------------------------------------

test("the opened row shows every column, its changes, and goes to the previous and next row", async () => {
  const server = fakeServer({ restore: () => [500, {}] });
  const p = await mountPanel({ canEdit: false, server });
  const sheet = q("[data-slot='table-row-panel']");
  assert.ok(sheet, "the row is open");
  assert.equal(q("[data-slot='table-row-title']").textContent, "Second");
  assert.match(sheet.textContent, /Orders/, "the table's name");
  const values = qa("[data-slot='table-row-values'] > div").map((d) => [
    d.querySelector("dt").textContent,
    d.querySelector("dd").textContent,
  ]);
  assert.deepEqual(
    values.map(([label]) => label),
    ["Status", "Paid"],
    "every column after the name, in the table's order",
  );
  assert.equal(values[0][1], "Done");

  const entries = qa("[data-slot='table-row-change']");
  assert.deepEqual(
    entries.map((e) => e.getAttribute("data-seq")),
    ["41", "12"],
    "newest first",
  );
  assert.match(entries[0].textContent, /Ann Example through an assistant/);
  assert.match(
    entries[0].textContent,
    /Status: “Open” → “Done”|Status:.*Open.*→.*Done/,
  );
  assert.match(
    entries[1].textContent,
    /Someone/,
    "an unknown person is never an id",
  );
  assert.match(entries[1].textContent, /Added the row/);
  assert.doesNotMatch(sheet.textContent, /99999999/);
  assert.deepEqual(
    server.calls.map((c) => c.path),
    ["/api/v1/tables/t-1/rows/r-2/changes?limit=20"],
  );

  // A reader: no restore offer anywhere.
  assert.equal(qa("[data-slot='table-restore-cell']").length, 0);
  assert.equal(qa("[data-slot='table-restore-row']").length, 0);

  const previous = q("[data-slot='table-row-previous']");
  const next = q("[data-slot='table-row-next']");
  assert.equal(previous.getAttribute("aria-label"), "Previous row (Alt+↑)");
  await click(next);
  assert.equal(q("[data-slot='table-row-title']").textContent, "Third");
  assert.ok(q("[data-slot='table-row-next']").disabled, "the last row");
  await click(q("[data-slot='table-row-previous']"));
  await click(q("[data-slot='table-row-previous']"));
  assert.equal(q("[data-slot='table-row-title']").textContent, "First");
  assert.ok(q("[data-slot='table-row-previous']").disabled, "the first row");
  assert.deepEqual(p.moves, ["r-3", "r-2", "r-1"]);
  await settle();
  assert.deepEqual(
    server.calls.map((c) => c.path.replace(/\?.*/, "")),
    [
      "/api/v1/tables/t-1/rows/r-2/changes",
      "/api/v1/tables/t-1/rows/r-3/changes",
      "/api/v1/tables/t-1/rows/r-2/changes",
      "/api/v1/tables/t-1/rows/r-1/changes",
    ],
    "each row's own changes",
  );
  assert.equal(server.restores().length, 0, "a reader never restores");

  const close = [
    ...q("[data-slot='table-row-panel']").querySelectorAll("button"),
  ].find(
    (b) =>
      b.textContent.trim() === "Close" ||
      b.getAttribute("aria-label") === "Close",
  );
  assert.ok(close, "a Close button");
  await click(close);
  await settle();
  assert.equal(p.moves.at(-1), null, "Close closes the row");
  assert.equal(q("[data-slot='table-row-panel']"), null);
  await p.unmount();
});

test("restoring a cell shows the list first and writes only on Restore, with the list's basedOn", async () => {
  const server = fakeServer({
    restore: (body) =>
      body.dryRun ? [200, LIST(50)] : [200, { ...LIST(50), dryRun: false }],
  });
  const p = await mountPanel({ canEdit: true, server });
  const offer = q("[data-slot='table-restore-cell']");
  assert.equal(offer.getAttribute("aria-label"), "Restore Status to “Open”");
  assert.ok(q("[data-slot='table-restore-row']"), "and the whole row");
  assert.equal(
    qa(
      "[data-slot='table-row-change'][data-seq='12'] [data-slot^='table-restore']",
    ).length,
    0,
    "the change that made the row offers nothing",
  );
  await click(offer);
  await settle();
  const dialog = q("[data-slot='table-restore']");
  assert.ok(dialog, "the restore window");
  assert.match(dialog.textContent, /Nothing is saved until you restore/);
  const listed = qa("[data-slot='table-restore-list'] li");
  assert.equal(listed.length, 1);
  assert.equal(listed[0].getAttribute("data-row"), "r-2");
  assert.match(listed[0].textContent, /Second/);
  assert.match(listed[0].textContent, /Status:.*Done.*→.*Open/);
  assert.deepEqual(
    server.restores().map((c) => c.body),
    [{ scope: "cell", rowId: "r-2", key: "status", seq: 40, dryRun: true }],
    "only the list was asked for: before change 41 is right after change 40",
  );
  assert.equal(p.restored.length, 0);

  await click(q("[data-slot='table-restore-confirm']"));
  await settle();
  assert.deepEqual(server.restores().at(-1).body, {
    scope: "cell",
    rowId: "r-2",
    key: "status",
    seq: 40,
    basedOn: 50,
    dryRun: false,
  });
  assert.equal(server.restores().length, 2);
  assert.equal(p.restored.length, 1, "the page reads its rows again");
  assert.equal(q("[data-slot='table-restore']"), null, "the window closes");
  await p.unmount();
});

test("Cancel writes nothing; a table changed since the list gets the list again, never a blind write", async () => {
  const server = fakeServer({
    restore: (body, n) => {
      if (body.dryRun) return [200, LIST(n === 1 ? 50 : 52)];
      return [
        409,
        {
          code: "cell-changed",
          error: "The table changed since basedOn.",
        },
      ];
    },
  });
  const p = await mountPanel({ canEdit: true, server });
  await click(q("[data-slot='table-restore-row']"));
  await settle();
  assert.deepEqual(server.restores()[0].body, {
    scope: "row",
    rowId: "r-2",
    seq: 40,
    dryRun: true,
  });
  const cancel = [
    ...q("[data-slot='table-restore']").querySelectorAll("button"),
  ].find((b) => b.textContent.trim() === "Cancel");
  await click(cancel);
  await settle();
  assert.equal(q("[data-slot='table-restore']"), null);
  assert.equal(server.restores().length, 1, "Cancel wrote nothing");

  await click(q("[data-slot='table-restore-row']"));
  await settle();
  await click(q("[data-slot='table-restore-confirm']"));
  await settle();
  const sent = server.restores().map((c) => c.body);
  assert.deepEqual(
    sent.map((b) => [b.dryRun, b.basedOn]),
    [
      [true, undefined],
      [true, undefined],
      [false, 52],
      [true, undefined],
    ],
    "the write sends the list on screen (the second one), and its refusal brings a new list",
  );
  const dialog = q("[data-slot='table-restore']");
  assert.match(
    dialog.textContent,
    /The table changed since this list was made/,
  );
  assert.ok(
    q("[data-slot='table-restore-confirm']"),
    "the new list can be restored",
  );
  assert.equal(p.restored.length, 0, "nothing was restored");
  await p.unmount();
});

test("a refused restore says the server's reason and that nothing was restored", async () => {
  const server = fakeServer({
    restore: () => [
      409,
      { code: "conflict", error: "The row did not exist then." },
    ],
  });
  const p = await mountPanel({ canEdit: true, server });
  await click(q("[data-slot='table-restore-row']"));
  await settle();
  assert.equal(
    q("[data-slot='table-restore-failed']").textContent,
    "The row did not exist then. Nothing was restored.",
  );
  assert.equal(
    q("[data-slot='table-restore-confirm']"),
    null,
    "nothing to confirm",
  );
  await p.unmount();
});

// --- The table at a moment ----------------------------------------------------------------------

test("a moment more than 90 days back or still to come is refused before any request", () => {
  const now = new Date("2026-12-20T12:00:00Z");
  const back = (days) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  assert.equal(panel.RESTORE_DAYS, 90);
  assert.equal(panel.momentProblem(back(1), now), null);
  assert.equal(panel.momentProblem(back(90), now), null, "the 90th day itself");
  assert.equal(
    panel.momentProblem(back(90.01), now),
    "Choose a moment within the last 90 days.",
  );
  assert.equal(
    panel.momentProblem(new Date(now.getTime() + 60000), now),
    "Choose a moment that has passed.",
  );
  assert.equal(
    panel.momentProblem(new Date("nonsense"), now),
    "Choose a moment within the last 90 days.",
  );
});

test("the table to a moment: the moment, then the list, then Restore; an old moment sends nothing", async () => {
  const now = new Date(2026, 11, 20, 12, 0);
  const server = fakeServer({
    restore: (body) =>
      body.dryRun
        ? [200, { ...LIST(70), scope: "table" }]
        : [200, { ...LIST(70), scope: "table", dryRun: false }],
  });
  const done = [];
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  function Page() {
    const [open, setOpen] = useState(true);
    return h(panel.RestoreDialog, {
      tableId: "t-1",
      target: null,
      moment: open,
      columns: COLUMNS,
      rows: ROWS,
      personName,
      transport: server.transport,
      onClose: () => setOpen(false),
      onRestored: () => done.push(true),
      now: () => now,
    });
  }
  await act(async () => reactRoot.render(h(Page)));
  await settle();
  const input = q("[data-slot='table-restore-moment'] input");
  assert.equal(input.type, "datetime-local");
  assert.equal(input.max, "2026-12-20T12:00:00");
  assert.equal(input.step, "1", "a moment to the second");
  // 90 days of 24 hours back (the local clock may change hour across a summer-time end).
  const early = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  assert.equal(
    input.min,
    `${early.getFullYear()}-${pad(early.getMonth() + 1)}-${pad(early.getDate())}T${pad(early.getHours())}:${pad(early.getMinutes())}:${pad(early.getSeconds())}`,
    "90 days back",
  );
  const setMoment = (value) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set.call(input, value);
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  const show = () =>
    [
      ...q("[data-slot='table-restore-moment']").querySelectorAll("button"),
    ].find((b) => b.textContent.trim() === "Show what changes");

  await setMoment("2026-08-01T10:00");
  assert.ok(show().disabled, "too old");
  assert.match(
    q("[data-slot='table-restore-moment']").textContent,
    /Choose a moment within the last 90 days\./,
  );
  await act(async () => {
    q("[data-slot='table-restore-moment']").dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  await settle();
  assert.equal(server.restores().length, 0, "an old moment sends nothing");
  assert.equal(q("[data-slot='table-restore-confirm']"), null);

  await setMoment("2026-12-01T09:15");
  assert.ok(!show().disabled);
  await click(show());
  await settle();
  const at = new Date(2026, 11, 1, 9, 15).toISOString();
  assert.deepEqual(
    server.restores().map((c) => c.body),
    [{ scope: "table", at, dryRun: true }],
  );
  assert.equal(qa("[data-slot='table-restore-list'] li").length, 1);
  await click(q("[data-slot='table-restore-confirm']"));
  await settle();
  assert.deepEqual(server.restores().at(-1).body, {
    scope: "table",
    at,
    basedOn: 70,
    dryRun: false,
  });
  assert.equal(done.length, 1);
  assert.equal(q("[data-slot='table-restore']"), null);
  await act(async () => reactRoot.unmount());
  host.remove();
});

test("while the table's restore is being written, the moment cannot change under it", async () => {
  const now = new Date(2026, 11, 20, 12, 0);
  let finish;
  const written = new Promise((resolve) => {
    finish = resolve;
  });
  const server = fakeServer({
    restore: (body) =>
      body.dryRun
        ? [200, { ...LIST(70), scope: "table" }]
        : written.then(() => [
            200,
            { ...LIST(70), scope: "table", dryRun: false },
          ]),
  });
  const done = [];
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () =>
    reactRoot.render(
      h(panel.RestoreDialog, {
        tableId: "t-1",
        target: null,
        moment: true,
        columns: COLUMNS,
        rows: ROWS,
        personName,
        transport: server.transport,
        onClose: () => {},
        onRestored: () => done.push(true),
        now: () => now,
      }),
    ),
  );
  await settle();
  const input = q("[data-slot='table-restore-moment'] input");
  const show = () =>
    [
      ...q("[data-slot='table-restore-moment']").querySelectorAll("button"),
    ].find((b) => b.textContent.trim() === "Show what changes");
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set.call(input, "2026-12-01T09:15");
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await click(show());
  await settle();
  assert.ok(!input.disabled, "the moment can change while the list shows");
  await click(q("[data-slot='table-restore-confirm']"));
  await settle();
  assert.equal(done.length, 0, "the write has not answered yet");
  assert.ok(input.disabled, "the moment is fixed while the write runs");
  assert.ok(show().disabled, "no new list while the write runs");
  await act(async () => finish());
  await settle();
  assert.equal(done.length, 1);
  await act(async () => reactRoot.unmount());
  host.remove();
});

// --- On the page --------------------------------------------------------------------------------

/** The table page with a fetch stub, drawn in a 600 x 800 px box so the grid draws its rows. */
async function mountPage(canEdit, { session = null, found = [] } = {}) {
  const original = globalThis.fetch;
  const asked = [];
  const writes = [];
  globalThis.fetch = async (path, init = {}) => {
    if (path === "/api/auth/csrf") return reply(200, { token: "t".repeat(40) });
    asked.push({ method: init.method ?? "GET", path });
    if (init.method === "PATCH") {
      const body = JSON.parse(init.body);
      writes.push(body);
      return reply(200, {
        seq: 1,
        marked: 0,
        rows: body.rows.map((r) => ({ id: r.rowId, version: r.version + 1 })),
      });
    }
    if (/\/changes\?/.test(path)) return reply(200, CHANGES);
    if (/\/people\?/.test(path)) return reply(200, { people: found });
    return reply(200, { rows: ROWS, nextCursor: null, marked: 0, people: {} });
  };
  const proto = window.HTMLElement.prototype;
  const sizes = {
    offsetHeight: Object.getOwnPropertyDescriptor(proto, "offsetHeight"),
    offsetWidth: Object.getOwnPropertyDescriptor(proto, "offsetWidth"),
  };
  Object.defineProperty(proto, "offsetHeight", {
    configurable: true,
    get: () => 600,
  });
  Object.defineProperty(proto, "offsetWidth", {
    configurable: true,
    get: () => 800,
  });
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () =>
    reactRoot.render(
      h(
        view.GateSessionProvider,
        { value: session },
        h(view.TableAssetView, {
          state: {
            status: "ready",
            text: `
title: Orders
columns:
  - { key: name, label: Order, type: text }
  - { key: status, label: Status, type: choice, options: [Open, Done] }
  - { key: paid, label: Paid, type: check }
  - { key: owner, label: Owner, type: person }
views:
  - { id: all, name: All orders, kind: grid }
`,
          },
          tableId: "t-1",
          canEdit,
        }),
      ),
    ),
  );
  await settle(60);
  return {
    host,
    asked,
    writes,
    unmount: async () => {
      globalThis.fetch = original;
      await act(async () => reactRoot.unmount());
      host.remove();
      for (const [name, descriptor] of Object.entries(sizes))
        if (descriptor) Object.defineProperty(proto, name, descriptor);
        else delete proto[name];
    },
  };
}

test("on the page a reader opens a row with Space and sees its changes, and gets no restore offer", async () => {
  const page = await mountPage(false);
  try {
    const cell = page.host.querySelector(
      "[data-grid-row='r-2'][data-grid-col='status']",
    );
    assert.ok(cell, "the grid drew the second row");
    assert.ok(
      page.host.querySelector(
        "[data-grid-row='r-2'] [data-slot='table-open-row']",
      ),
      "the first column carries the open icon",
    );
    assert.equal(
      page.host.querySelector("[data-slot='table-restore-table']"),
      null,
      "no table restore for a reader",
    );
    await press(cell, " ");
    await settle();
    assert.equal(q("[data-slot='table-row-title']")?.textContent, "Second");
    assert.equal(qa("[data-slot='table-row-change']").length, 2);
    assert.equal(qa("[data-slot^='table-restore']").length, 0);
    assert.ok(
      page.asked.some(
        (a) => a.path === "/api/v1/tables/t-1/rows/r-2/changes?limit=20",
      ),
    );
    assert.ok(
      page.asked.every((a) => a.method === "GET"),
      "a reader's page sends no write",
    );
  } finally {
    await page.unmount();
  }
});

test("on the page an editor has the table restore at the opened row's foot, not in the tools", async () => {
  const page = await mountPage(true);
  try {
    assert.equal(
      page.host.querySelector("[data-slot='table-restore-table']"),
      null,
      "no table restore in the tools bar",
    );
    await click(
      page.host.querySelector(
        "[data-grid-row='r-2'] [data-slot='table-open-row']",
      ),
    );
    await settle();
    assert.equal(q("[data-slot='table-row-title']")?.textContent, "Second");
    assert.ok(q("[data-slot='table-restore-cell']"));
    const foot = q(
      "[data-slot='table-row-panel'] [data-slot='table-row-foot'] [data-slot='table-restore-table']",
    );
    assert.ok(foot, "the table restore sits at the opened row's foot");
    assert.equal(foot.textContent.trim(), "Restore table");
    await click(foot);
    await settle();
    assert.ok(
      q("[data-slot='table-restore-moment'] input"),
      "it asks for the moment first",
    );
    assert.ok(
      page.asked.every((a) => a.method === "GET"),
      "opening it writes nothing",
    );
  } finally {
    await page.unmount();
  }
});

// --- Review round 1 -----------------------------------------------------------------------------

test("two lists answered out of order: the list on screen is the newest asked, and Restore writes what it shows", async () => {
  const now = new Date(2026, 11, 20, 12, 0);
  // The first list (moment A) arrives only after the second (moment B).
  let releaseA;
  const gateA = new Promise((resolve) => (releaseA = resolve));
  const listFor = (rowId, basedOn) => ({
    ...LIST(basedOn),
    scope: "table",
    rows: [
      {
        rowId,
        action: "change",
        cells: { status: { now: "Done", then: "Open" } },
      },
    ],
  });
  const server = fakeServer({
    restore: async (body, n) => {
      if (!body.dryRun) return [200, { ...listFor("r-3", 81), dryRun: false }];
      if (n === 1) {
        await gateA;
        return [200, listFor("r-1", 80)];
      }
      return [200, listFor("r-3", 81)];
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  function Page() {
    const [open, setOpen] = useState(true);
    return h(panel.RestoreDialog, {
      tableId: "t-1",
      target: null,
      moment: open,
      columns: COLUMNS,
      rows: ROWS,
      personName,
      transport: server.transport,
      onClose: () => setOpen(false),
      onRestored() {},
      now: () => now,
    });
  }
  try {
    await act(async () => reactRoot.render(h(Page)));
    await settle();
    const input = q("[data-slot='table-restore-moment'] input");
    const setMoment = (value) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          "value",
        ).set.call(input, value);
        input.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
    const submit = () =>
      act(async () => {
        q("[data-slot='table-restore-moment']").dispatchEvent(
          new window.Event("submit", { bubbles: true, cancelable: true }),
        );
      });
    await setMoment("2026-12-01T09:15:00");
    await submit();
    await settle();
    await setMoment("2026-12-02T10:30:00");
    await submit();
    await settle();
    assert.deepEqual(
      qa("[data-slot='table-restore-list'] li").map((li) =>
        li.getAttribute("data-row"),
      ),
      ["r-3"],
      "moment B's list",
    );
    releaseA();
    await settle();
    assert.deepEqual(
      qa("[data-slot='table-restore-list'] li").map((li) =>
        li.getAttribute("data-row"),
      ),
      ["r-3"],
      "moment A's late answer is dropped",
    );
    await click(q("[data-slot='table-restore-confirm']"));
    await settle();
    assert.deepEqual(server.restores().at(-1).body, {
      scope: "table",
      at: new Date(2026, 11, 2, 10, 30).toISOString(),
      basedOn: 81,
      dryRun: false,
    });
  } finally {
    await act(async () => reactRoot.unmount());
    host.remove();
  }
});

test("a person id nobody can name reads as Someone, never as empty", () => {
  const OWNER = { key: "owner", label: "Owner", type: "person" };
  assert.equal(panel.valueText(OWNER, ANN, personName), "Ann Example");
  assert.equal(
    panel.valueText(OWNER, "99999999-9999-4999-8999-999999999999", personName),
    "Someone",
  );
  assert.equal(panel.valueText(OWNER, null, personName), "", "an empty cell");
});

test("the row's changes name the signed-in person by the session's name", async () => {
  const page = await mountPage(false, {
    session: {
      version: 2,
      mode: "managed",
      subject: { id: ANN, tenantId: "t", displayName: "Ann Example" },
      userAuthorizationEnforced: true,
      deploymentRole: "employee",
      capabilities: {},
    },
  });
  try {
    await press(
      page.host.querySelector("[data-grid-row='r-2'][data-grid-col='status']"),
      " ",
    );
    await settle();
    const entries = qa("[data-slot='table-row-change']");
    assert.match(entries[0].textContent, /^Ann Example through an assistant/);
    assert.match(entries[1].textContent, /^Someone,/, "nobody else is named");
  } finally {
    await page.unmount();
  }
});

test("the row's changes name a person the person picker found", async () => {
  const page = await mountPage(true, {
    found: [{ id: ANN, displayName: "Ann Example", email: null }],
  });
  try {
    const owner = page.host.querySelector(
      "[data-grid-row='r-1'][data-grid-col='owner']",
    );
    assert.ok(owner, "the grid drew the owner cell");
    await act(async () => owner.focus());
    await press(owner, "Enter");
    await settle();
    const box = document.querySelector("input[role='combobox']");
    assert.ok(box, "the person picker opened");
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set.call(box, "Ann");
      box.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    await settle(400);
    assert.ok(
      page.asked.some((a) => a.path.startsWith("/api/v1/tables/t-1/people?")),
      "the picker searched",
    );
    await press(box, "Escape");
    await settle();
    await press(
      page.host.querySelector("[data-grid-row='r-2'][data-grid-col='status']"),
      " ",
    );
    await settle();
    const entries = qa("[data-slot='table-row-change']");
    assert.ok(entries.length > 0, "the row opened");
    assert.match(entries[0].textContent, /^Ann Example through an assistant/);
  } finally {
    await page.unmount();
  }
});

// --- Editing in the opened row ("edit there") -----------------------------------------------------

/** Types into a field as a person does: the new text, then the input event React listens for. */
async function type(input, text) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      (input.tagName === "TEXTAREA"
        ? window.HTMLTextAreaElement
        : window.HTMLInputElement
      ).prototype,
      "value",
    ).set;
    setter.call(input, text);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

/** A value's field; the row's name is edited as the title at the head of the panel. */
const field = (key) =>
  key === "name"
    ? q("[data-slot='table-row-name'] [data-slot='table-row-field']")
    : q(
        `[data-slot='table-row-values'] [data-column='${key}'] [data-slot='table-row-field']`,
      );

/** The one-cell write the opened row is given; every call is kept. */
function recordingEditing() {
  const calls = [];
  return {
    calls,
    editing: {
      setCell: (rowId, key, value) => calls.push([rowId, key, value]),
      searchPeople: async () => [],
    },
  };
}

test("an editor edits the opened row in place by type: text on leaving or Enter, a check at once, a choice in the picker", async () => {
  const server = fakeServer();
  const { calls, editing } = recordingEditing();
  const opened = await mountPanel({
    canEdit: true,
    start: "r-1",
    server,
    editing,
  });
  try {
    const name = field("name");
    assert.equal(name?.tagName, "TEXTAREA", "the row's name is the title");
    assert.equal(
      q("[data-slot='table-row-values'] [data-column='name']"),
      null,
      "the name is not listed a second time",
    );
    assert.equal(name.value, "First");
    assert.equal(name.getAttribute("aria-label"), "Order");
    // Leaving a field whose text did not change writes nothing.
    await act(async () => name.focus());
    await act(async () => name.blur());
    assert.deepEqual(calls, []);
    // A changed text is written once, when the field is left.
    await act(async () => name.focus());
    await type(name, "First order");
    assert.deepEqual(calls, [], "nothing is written while typing");
    await act(async () => name.blur());
    assert.deepEqual(calls, [["r-1", "name", "First order"]]);
    // Enter writes too, and the focus stays in the field.
    await act(async () => name.focus());
    await type(name, "Order one");
    await press(name, "Enter");
    assert.deepEqual(calls.at(-1), ["r-1", "name", "Order one"]);
    assert.equal(document.activeElement, name);
    // A check is a checkbox and writes at once.
    const paid = field("paid");
    assert.equal(paid?.getAttribute("role"), "checkbox");
    assert.equal(paid.getAttribute("aria-label"), "Paid");
    await click(paid);
    assert.deepEqual(calls.at(-1), ["r-1", "paid", true]);
    // A choice opens the grid's picker from its field: a typed letter seeds it, Enter takes.
    const status = field("status");
    assert.equal(status?.getAttribute("aria-haspopup"), "listbox");
    await press(status, "D");
    await settle();
    const input = q("[data-slot='table-cell-picker-input']");
    assert.ok(input, "the picker opened");
    assert.equal(input.value, "D");
    await press(input, "Enter");
    await settle();
    assert.deepEqual(calls.at(-1), ["r-1", "status", "Done"]);
    assert.equal(
      q("[data-slot='table-cell-picker']"),
      null,
      "the picker closed",
    );
    assert.equal(
      document.activeElement,
      field("status"),
      "the focus is back on the field",
    );
    assert.equal(calls.length, 4, "one write per change");
  } finally {
    await opened.unmount();
  }
});

test("rowStepOfKey: Alt+Up/Down step anywhere, plain arrows only off a field, a picker's list and other chords keep their keys", () => {
  const key = (k, extra = {}) => ({
    key: k,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...extra,
  });
  const step = panel.rowStepOfKey;
  assert.equal(step(key("ArrowDown", { altKey: true }), true), 1);
  assert.equal(step(key("ArrowUp", { altKey: true }), true), -1);
  assert.equal(step(key("ArrowDown", { altKey: true }), false), 1);
  assert.equal(step(key("ArrowDown"), false), 1);
  assert.equal(step(key("ArrowUp"), false), -1);
  assert.equal(step(key("ArrowDown"), true), 0, "plain arrow in a field");
  assert.equal(step(key("ArrowUp"), true), 0);
  assert.equal(step(key("ArrowDown", { altKey: true }), true, true), 0);
  assert.equal(step(key("ArrowDown"), false, true), 0, "a picker's list");
  assert.equal(step(key("ArrowLeft", { altKey: true }), false), 0);
  for (const mod of ["ctrlKey", "metaKey", "shiftKey"])
    assert.equal(
      step(key("ArrowDown", { altKey: true, [mod]: true }), false),
      0,
      mod,
    );
});

test("Alt+ArrowDown in a field goes to the next row, plain ArrowDown in it does not; off a field plain arrows step; the ends stay", async () => {
  const server = fakeServer();
  const { editing } = recordingEditing();
  const opened = await mountPanel({
    canEdit: true,
    start: "r-2",
    server,
    editing,
  });
  try {
    const name = field("name");
    await act(async () => name.focus());
    const plain = await press(name, "ArrowDown");
    assert.deepEqual(opened.moves, [], "plain ArrowDown in a field stays");
    assert.equal(plain.defaultPrevented, false);
    const alt = await press(field("name"), "ArrowDown", { altKey: true });
    assert.deepEqual(opened.moves, ["r-3"], "Alt+ArrowDown in a field");
    assert.equal(alt.defaultPrevented, true);
    assert.equal(q("[data-slot='table-row-title']").textContent, "Third");
    // The last row: the button is off, so the key does nothing and is not taken.
    const last = await press(field("name"), "ArrowDown", { altKey: true });
    assert.deepEqual(opened.moves, ["r-3"]);
    assert.equal(last.defaultPrevented, false);
    // Off a field (the heading): plain arrows step.
    await press(q("[data-slot='table-row-title']"), "ArrowUp");
    assert.deepEqual(opened.moves, ["r-3", "r-2"], "plain ArrowUp off a field");
    await press(field("name"), "ArrowUp", { altKey: true });
    await press(q("[data-slot='table-row-title']"), "ArrowUp");
    assert.deepEqual(
      opened.moves,
      ["r-3", "r-2", "r-1"],
      "stops at the first row",
    );
    assert.equal(q("[data-slot='table-row-title']").textContent, "First");
  } finally {
    await opened.unmount();
  }
});

test("Alt+ArrowDown in a field with typed text writes it to the row being left, once, then goes to the next row", async () => {
  const server = fakeServer();
  const { calls, editing } = recordingEditing();
  const opened = await mountPanel({
    canEdit: true,
    start: "r-1",
    server,
    editing,
  });
  try {
    const name = field("name");
    await act(async () => name.focus());
    await type(name, "Typed on first");
    assert.deepEqual(calls, [], "nothing is written while typing");
    await press(name, "ArrowDown", { altKey: true });
    assert.deepEqual(opened.moves, ["r-2"]);
    assert.deepEqual(
      calls,
      [["r-1", "name", "Typed on first"]],
      "one write, to the first row",
    );
    assert.equal(q("[data-slot='table-row-title']").textContent, "Second");
  } finally {
    await opened.unmount();
  }
});

test("Escape in a changed field puts the stored text back and keeps the row open; a second Escape closes it", async () => {
  const server = fakeServer();
  const { calls, editing } = recordingEditing();
  const opened = await mountPanel({
    canEdit: true,
    start: "r-2",
    server,
    editing,
  });
  try {
    const name = field("name");
    await act(async () => name.focus());
    await type(name, "Changed");
    assert.equal(name.getAttribute("data-dirty"), "");
    await press(name, "Escape");
    await settle();
    assert.ok(q("[data-slot='table-row-panel']"), "the row stays open");
    assert.deepEqual(opened.moves, []);
    assert.equal(field("name").value, "Second", "the stored text is back");
    await act(async () => field("name").blur());
    assert.deepEqual(calls, [], "nothing was written");
    await act(async () => field("name").focus());
    await press(field("name"), "Escape");
    await settle();
    assert.deepEqual(
      opened.moves,
      [null],
      "a field with nothing changed lets Escape close the row",
    );
  } finally {
    await opened.unmount();
  }
});

test("a value written in its normalised form shows that form, is not left changed, and one Escape closes the row", async () => {
  const server = fakeServer();
  const { calls, editing } = recordingEditing();
  const opened = await mountPanel({
    canEdit: true,
    start: "r-2",
    server,
    editing,
    live: true,
    columns: [
      ...COLUMNS,
      { key: "due", label: "Due", type: "date" },
      { key: "qty", label: "Quantity", type: "number" },
    ],
  });
  try {
    const due = field("due");
    await act(async () => due.focus());
    await type(due, "20.12.2026");
    await press(due, "Enter");
    await settle();
    assert.deepEqual(calls, [["r-2", "due", "2026-12-20"]]);
    assert.equal(
      field("due").value,
      "2026-12-20",
      "the field in use shows what was written",
    );
    assert.equal(field("due").getAttribute("data-dirty"), null);
    const qty = field("qty");
    await act(async () => qty.focus());
    await type(qty, "1e3");
    await press(qty, "Enter");
    await settle();
    assert.deepEqual(calls.at(-1), ["r-2", "qty", 1000]);
    assert.equal(field("qty").value, "1000");
    assert.equal(field("qty").getAttribute("data-dirty"), null);
    await press(field("qty"), "Escape");
    await settle();
    assert.deepEqual(
      opened.moves,
      [null],
      "nothing is left changed, so the first Escape closes the row",
    );
    assert.equal(calls.length, 2, "one write per change");
  } finally {
    await opened.unmount();
  }
});

test("a date at rest reads as a date and turns into the text one types when the field is entered", async () => {
  const server = fakeServer();
  const { calls, editing } = recordingEditing();
  const opened = await mountPanel({
    canEdit: true,
    start: "r-2",
    server,
    editing,
    columns: [...COLUMNS, { key: "due", label: "Due", type: "date" }],
    rows: ROWS.map((row) => ({
      ...row,
      cells: { ...row.cells, due: "2027-01-14" },
    })),
  });
  try {
    assert.equal(field("due").value, "14 Jan 2027");
    await act(async () => field("due").focus());
    assert.equal(field("due").value, "2027-01-14");
    await act(async () => field("due").blur());
    assert.equal(field("due").value, "14 Jan 2027");
    assert.deepEqual(calls, [], "looking at a date writes nothing");
  } finally {
    await opened.unmount();
  }
});

test("the row's name as the title: an unnamed row says Untitled, and a table whose first column is not text lists it as before", async () => {
  const server = fakeServer();
  const { editing } = recordingEditing();
  const unnamed = await mountPanel({
    canEdit: true,
    start: "r-2",
    server,
    editing,
    rows: ROWS.map((row) => ({ ...row, cells: { ...row.cells, name: null } })),
  });
  try {
    assert.equal(field("name").value, "");
    assert.equal(field("name").getAttribute("placeholder"), "Untitled");
  } finally {
    await unnamed.unmount();
  }
  const numbered = await mountPanel({
    canEdit: true,
    start: "r-2",
    server,
    editing,
    columns: [{ key: "no", label: "Number", type: "number" }, ...COLUMNS],
  });
  try {
    assert.equal(q("[data-slot='table-row-name']"), null);
    assert.ok(field("no"), "the number is listed");
  } finally {
    await numbered.unmount();
  }
});

test("an editor deletes the opened row from its panel, which closes first; a reader has no delete", async () => {
  const server = fakeServer();
  const { editing } = recordingEditing();
  const deleted = [];
  const editor = await mountPanel({
    canEdit: true,
    start: "r-2",
    server,
    editing,
    onDelete: (id) => deleted.push([id, editor.moves.at(-1)]),
  });
  try {
    const button = q("[data-slot='table-row-delete']");
    assert.equal(button?.getAttribute("aria-label"), "Delete row");
    await click(button);
    await settle();
    assert.deepEqual(deleted, [["r-2", null]], "closed, then deleted, once");
  } finally {
    await editor.unmount();
  }
  const reader = await mountPanel({
    canEdit: false,
    server,
    editing,
    onDelete() {},
  });
  try {
    assert.equal(q("[data-slot='table-row-delete']"), null);
  } finally {
    await reader.unmount();
  }
});

test("a reader sees the values only, where an editor gets a field for each editable column", async () => {
  const server = fakeServer();
  const { editing } = recordingEditing();
  const reader = await mountPanel({ canEdit: false, server, editing });
  try {
    assert.equal(
      qa("[data-slot='table-row-field']").length,
      0,
      "a reader gets no field",
    );
    assert.equal(q("[data-slot='table-row-title']")?.textContent, "Second");
    assert.equal(
      q("[data-slot='table-row-values'] [data-column='name']"),
      null,
      "the name is the title, not said a second time",
    );
    assert.equal(qa("[data-slot='table-row-panel'] input").length, 0);
  } finally {
    await reader.unmount();
  }
  const editor = await mountPanel({ canEdit: true, server, editing });
  try {
    assert.deepEqual(
      qa("[data-slot='table-row-values'] [data-column]")
        .filter((c) => c.querySelector("[data-slot='table-row-field']"))
        .map((c) => c.getAttribute("data-column")),
      ["status", "paid"],
    );
    assert.equal(field("name")?.value, "Second", "and the name as the title");
  } finally {
    await editor.unmount();
  }
});

test("a reader's date has its year, as an editor's field shows it; a date that does not fit stays as typed", async () => {
  const columns = [...COLUMNS, { key: "due", label: "Due", type: "date" }];
  // 40 days ahead: near enough that the grid leaves the year out.
  const day = new Date(Date.now() + 40 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  const due = async (value) => {
    const reader = await mountPanel({
      canEdit: false,
      server: fakeServer(),
      columns,
      rows: ROWS.map((row) => ({
        ...row,
        cells: { ...row.cells, due: value },
      })),
    });
    try {
      return q("[data-slot='table-row-values'] [data-column='due'] dd")
        .innerHTML;
    } finally {
      await reader.unmount();
    }
  };
  const shown = await due(day);
  assert.match(shown, new RegExp(`dateTime="${day}"`, "i"));
  assert.match(shown, new RegExp(`>\\d{1,2} \\w+ ${day.slice(0, 4)}<`));
  assert.match(await due({ bad: true, v: "soon" }), /soon/);
});

test("on the page a value typed in the opened row is the grid's write: one PATCH with the row's version, and the grid shows it", async () => {
  const page = await mountPage(true);
  try {
    const cell = page.host.querySelector(
      "[data-grid-row='r-2'][data-grid-col='name']",
    );
    assert.ok(cell, "the grid drew the second row");
    await press(cell, " ");
    await settle();
    assert.equal(q("[data-slot='table-row-title']")?.textContent, "Second");
    const name = field("name");
    assert.ok(name, "the editor's opened row has a field");
    await act(async () => name.focus());
    await type(name, "Second order");
    await act(async () => name.blur());
    await settle(60);
    assert.equal(page.writes.length, 1, "one write");
    assert.equal(page.writes[0].rows.length, 1, "one row, not the ticked ones");
    assert.equal(page.writes[0].rows[0].rowId, "r-2");
    assert.equal(page.writes[0].rows[0].version, 3);
    assert.deepEqual(page.writes[0].rows[0].cells, { name: "Second order" });
    assert.match(
      page.host.querySelector("[data-grid-row='r-2'][data-grid-col='name']")
        ?.textContent ?? "",
      /Second order/,
      "the grid shows the new value",
    );
    assert.equal(
      q("[data-slot='table-row-title']")?.textContent,
      "Second order",
    );
  } finally {
    await page.unmount();
  }
});

// --- Deleted rows: the Restore table window's second view ---------------------------------------

/** Rows deleted in the last 90 days, newest delete first: Ann deleted Ninth, someone Eighth. */
const DELETED = {
  documentId: "t-1",
  rows: [
    {
      rowId: "r-9",
      seq: 60,
      at: "2026-12-19T10:00:00.000Z",
      actor: ANN,
      via: "browser",
      cells: { name: "Ninth", status: "Open" },
    },
    {
      rowId: "r-8",
      seq: 55,
      at: "2026-12-10T08:30:00.000Z",
      actor: "99999999-9999-4999-8999-999999999999",
      via: "mcp",
      cells: { name: "Eighth" },
    },
  ],
  nextBefore: 55,
};
const DELETED_OLDER = {
  documentId: "t-1",
  rows: [
    {
      rowId: "r-7",
      seq: 30,
      at: "2026-11-30T08:00:00.000Z",
      actor: ANN,
      via: "browser",
      cells: { name: "Seventh" },
    },
  ],
  nextBefore: null,
};
/** A dry run bringing Ninth back. */
const COMES_BACK = (basedOn = 61) => ({
  documentId: "t-1",
  scope: "row",
  toSeq: 59,
  basedOn,
  changeSeq: null,
  rows: [
    {
      rowId: "r-9",
      action: "add",
      cells: {
        name: { now: null, then: "Ninth" },
        status: { now: null, then: "Open" },
      },
    },
  ],
  dryRun: true,
});

/** The Restore table window alone, open; closing it closes it. */
async function mountRestoreTable(server) {
  const done = [];
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  function Page() {
    const [open, setOpen] = useState(true);
    return h(panel.RestoreDialog, {
      tableId: "t-1",
      target: null,
      moment: open,
      columns: COLUMNS,
      rows: ROWS,
      personName,
      transport: server.transport,
      onClose: () => setOpen(false),
      onRestored: () => done.push(true),
      now: () => new Date(2026, 11, 20, 12, 0),
    });
  }
  await act(async () => reactRoot.render(h(Page)));
  await settle();
  return {
    done,
    unmount: async () => {
      await act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}

/** A tab of the window by its words; Radix tabs follow the pointer going down. */
const tab = (name) =>
  qa("[data-slot='table-restore'] [role='tab']").find(
    (t) => t.textContent.trim() === name,
  );
const pickTab = (name) =>
  act(async () => {
    tab(name).dispatchEvent(
      new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
    );
  });
const deletedItems = () => qa("[data-slot='table-deleted-row']");
const restoreOf = (rowId) =>
  q(
    `[data-slot='table-deleted-row'][data-row='${rowId}'] [data-slot='table-restore-deleted']`,
  );
const DELETED_PATH = /\/rows\/deleted\?/;
const deletedReads = (server) =>
  server.calls.filter((call) => DELETED_PATH.test(call.path));
const loadMore = () =>
  [...document.querySelectorAll("button")].find(
    (b) => b.textContent.trim() === "Load more",
  );

test("the deleted rows reader asks for a page and reads the answer like the changes reader", async () => {
  const asked = [];
  const transport = {
    read: async (path) => {
      asked.push(path);
      return DELETED;
    },
    command: async () => {
      throw new Error("no write");
    },
  };
  const page = await client.listDeletedRows("t 1", { transport });
  assert.deepEqual(asked, ["/api/v1/tables/t%201/rows/deleted?limit=20"]);
  assert.equal(page.nextBefore, 55);
  assert.deepEqual(page.rows[0], {
    rowId: "r-9",
    seq: 60,
    at: "2026-12-19T10:00:00.000Z",
    actor: ANN,
    via: "browser",
    cells: { name: "Ninth", status: "Open" },
  });
  assert.equal(page.rows[1].via, "mcp");
  await client.listDeletedRows("t-1", { before: 55, limit: 5, transport });
  assert.equal(asked[1], "/api/v1/tables/t-1/rows/deleted?limit=5&before=55");
});

test("a broken deleted rows answer is refused, never shown half", async () => {
  const answering = (body) => ({
    read: async () => body,
    command: async () => body,
  });
  const good = DELETED.rows[0];
  const broken = [
    null,
    [],
    { documentId: "t-1" },
    { rows: "none" },
    { rows: [null] },
    { rows: [{ ...good, rowId: 9 }] },
    { rows: [{ ...good, seq: "60" }] },
    { rows: [{ ...good, at: null }] },
    { rows: [{ ...good, actor: undefined }] },
    { rows: [{ ...good, cells: null }] },
    { rows: [{ ...good, cells: "Ninth" }] },
  ];
  for (const body of broken)
    await assert.rejects(
      client.listDeletedRows("t-1", { transport: answering(body) }),
      /invalid-deleted-rows/,
      JSON.stringify(body),
    );
});

test("Restore table has two views, A moment and Deleted rows; Deleted rows lists name, when and who, newest first, and loads more", async () => {
  const server = fakeServer({
    deleted: (path) =>
      /before=55/.test(path) ? [200, DELETED_OLDER] : [200, DELETED],
    restore: () => [500, { code: "unexpected", error: "No restore here." }],
  });
  const view = await mountRestoreTable(server);
  try {
    assert.deepEqual(
      qa("[data-slot='table-restore'] [role='tab']").map((t) =>
        t.textContent.trim(),
      ),
      ["A moment", "Deleted rows"],
    );
    assert.equal(tab("A moment").getAttribute("aria-selected"), "true");
    assert.ok(
      q("[data-slot='table-restore-moment'] input"),
      "A moment is the window as it was",
    );
    assert.equal(deletedReads(server).length, 0, "nothing read before the tab");

    await pickTab("Deleted rows");
    await settle();
    assert.equal(tab("Deleted rows").getAttribute("aria-selected"), "true");
    assert.equal(
      q("[data-slot='table-restore'] h2")?.textContent,
      "Restore a deleted row",
    );
    assert.equal(q("[data-slot='table-restore-moment']"), null);
    assert.deepEqual(
      deletedReads(server).map((c) => c.path),
      ["/api/v1/tables/t-1/rows/deleted?limit=20"],
    );
    assert.deepEqual(
      deletedItems().map((li) => li.getAttribute("data-row")),
      ["r-9", "r-8"],
      "newest delete first",
    );
    const [ninth, eighth] = deletedItems();
    assert.match(ninth.textContent, /Ninth/);
    assert.match(ninth.textContent, /Ann Example/);
    assert.ok(
      ninth.textContent.includes(panel.changeTime("2026-12-19T10:00:00.000Z")),
      "when it was deleted",
    );
    assert.match(eighth.textContent, /Eighth/);
    assert.match(eighth.textContent, /Someone/, "an unnamed person");
    assert.equal(
      restoreOf("r-9").getAttribute("aria-label"),
      "Restore “Ninth”",
    );
    assert.equal(server.restores().length, 0, "listing restores nothing");

    assert.ok(loadMore(), "Load more while older deletes wait");
    await click(loadMore());
    await settle();
    assert.equal(
      deletedReads(server).at(-1).path,
      "/api/v1/tables/t-1/rows/deleted?limit=20&before=55",
    );
    assert.deepEqual(
      deletedItems().map((li) => li.getAttribute("data-row")),
      ["r-9", "r-8", "r-7"],
    );
    assert.equal(loadMore(), undefined, "no Load more at the end");
  } finally {
    await view.unmount();
  }
});

test("no deleted rows: one plain line", async () => {
  const server = fakeServer({
    deleted: () => [200, { documentId: "t-1", rows: [], nextBefore: null }],
  });
  const view = await mountRestoreTable(server);
  try {
    await pickTab("Deleted rows");
    await settle();
    assert.equal(deletedItems().length, 0);
    assert.equal(
      q("[data-slot='table-deleted-empty']")?.textContent,
      "No rows deleted in the last 90 days",
    );
  } finally {
    await view.unmount();
  }
});

test("restoring a deleted row lists first (the row comes back), then writes with the list's basedOn; nothing moves while it writes", async () => {
  let finish;
  const written = new Promise((resolve) => {
    finish = resolve;
  });
  const server = fakeServer({
    deleted: () => [200, DELETED],
    restore: (body) =>
      body.dryRun
        ? [200, COMES_BACK(61)]
        : written.then(() => [200, { ...COMES_BACK(61), dryRun: false }]),
  });
  const view = await mountRestoreTable(server);
  try {
    await pickTab("Deleted rows");
    await settle();
    await click(restoreOf("r-9"));
    await settle();
    assert.deepEqual(
      server.restores().map((c) => c.body),
      [{ scope: "row", rowId: "r-9", seq: 59, dryRun: true }],
      "the list first, back to the state before the delete",
    );
    const listed = qa("[data-slot='table-restore-list'] li");
    assert.equal(listed.length, 1);
    assert.equal(listed[0].getAttribute("data-action"), "add");
    assert.match(listed[0].textContent, /Ninth[\s\S]*Comes back/);

    await click(q("[data-slot='table-restore-confirm']"));
    await settle();
    assert.deepEqual(server.restores().at(-1).body, {
      scope: "row",
      rowId: "r-9",
      seq: 59,
      basedOn: 61,
      dryRun: false,
    });
    assert.equal(view.done.length, 0, "the write has not answered yet");
    assert.ok(tab("A moment").disabled, "no other view while it writes");
    assert.ok(restoreOf("r-8").disabled, "no other row while it writes");
    assert.ok(restoreOf("r-9").disabled);
    assert.ok(loadMore().disabled, "no more pages while it writes");
    await act(async () => finish());
    await settle();
    assert.equal(view.done.length, 1, "the page reads its rows again");
    assert.equal(q("[data-slot='table-restore']"), null, "the window closes");
  } finally {
    await view.unmount();
  }
});

test("a deleted row of someone else's, for a person limited to their own rows, says so in plain words", async () => {
  const server = fakeServer({
    deleted: () => [200, DELETED],
    restore: () => [
      403,
      { code: "forbidden", error: "You may change only your own rows." },
    ],
  });
  const view = await mountRestoreTable(server);
  try {
    await pickTab("Deleted rows");
    await settle();
    await click(restoreOf("r-8"));
    await settle();
    assert.equal(
      q("[data-slot='table-restore-failed']")?.textContent,
      "You can bring back only rows you added",
    );
    assert.equal(q("[data-slot='table-restore-confirm']"), null);
  } finally {
    await view.unmount();
  }
});

test("a deleted row that came back meanwhile: the list is read again and says so", async () => {
  const server = fakeServer({
    deleted: (_path, n) =>
      n === 1
        ? [200, DELETED]
        : [200, { ...DELETED, rows: DELETED.rows.slice(1), nextBefore: null }],
    restore: () => [404, { code: "not-found", error: "Not found." }],
  });
  const view = await mountRestoreTable(server);
  try {
    await pickTab("Deleted rows");
    await settle();
    await click(restoreOf("r-9"));
    await settle();
    assert.equal(deletedReads(server).length, 2, "the list is read again");
    assert.deepEqual(
      deletedItems().map((li) => li.getAttribute("data-row")),
      ["r-8"],
    );
    assert.match(
      q("[data-slot='table-restore']").textContent,
      /This row is no longer deleted/,
    );
    assert.equal(q("[data-slot='table-restore-failed']"), null);
    assert.equal(q("[data-slot='table-restore-confirm']"), null);
  } finally {
    await view.unmount();
  }
});

test("deleted rows that cannot be read, first or on Load more, say so in the window's error place", async () => {
  const unread = fakeServer({
    deleted: () => [500, { code: "unexpected", error: "Broken." }],
  });
  let view = await mountRestoreTable(unread);
  try {
    await pickTab("Deleted rows");
    await settle();
    assert.equal(deletedItems().length, 0);
    assert.equal(
      q("[data-slot='table-restore-failed']")?.textContent,
      "The deleted rows could not be loaded.",
    );
  } finally {
    await view.unmount();
  }

  const olderUnread = fakeServer({
    deleted: (path) =>
      /before=55/.test(path)
        ? [500, { code: "unexpected", error: "Broken." }]
        : [200, DELETED],
  });
  view = await mountRestoreTable(olderUnread);
  try {
    await pickTab("Deleted rows");
    await settle();
    assert.equal(q("[data-slot='table-restore-failed']"), null);
    await click(loadMore());
    await settle();
    assert.equal(
      q("[data-slot='table-restore-failed']")?.textContent,
      "The deleted rows could not be loaded.",
    );
    assert.deepEqual(
      deletedItems().map((li) => li.getAttribute("data-row")),
      ["r-9", "r-8"],
      "the rows already read stay",
    );
    assert.ok(
      loadMore() && !loadMore().disabled,
      "Load more can be tried again",
    );
  } finally {
    await view.unmount();
  }
});

test("a deleted row whose table changed since its list gets the list again, never a blind write", async () => {
  const server = fakeServer({
    deleted: () => [200, DELETED],
    restore: (body, n) => {
      if (body.dryRun) return [200, COMES_BACK(n === 1 ? 61 : 63)];
      if (n === 2)
        return [
          409,
          { code: "cell-changed", error: "The table changed since basedOn." },
        ];
      return [200, { ...COMES_BACK(63), dryRun: false }];
    },
  });
  const view = await mountRestoreTable(server);
  try {
    await pickTab("Deleted rows");
    await settle();
    await click(restoreOf("r-9"));
    await settle();
    await click(q("[data-slot='table-restore-confirm']"));
    await settle();
    const back = { scope: "row", rowId: "r-9", seq: 59 };
    assert.deepEqual(
      server.restores().map((c) => c.body),
      [
        { ...back, dryRun: true },
        { ...back, basedOn: 61, dryRun: false },
        { ...back, dryRun: true },
      ],
      "the refused write asks for the list again, for the same row",
    );
    assert.match(
      q("[data-slot='table-restore']").textContent,
      /The table changed since this list was made\. Here is the list again\./,
    );
    assert.equal(q("[data-slot='table-restore-failed']"), null);
    assert.equal(tab("Deleted rows").getAttribute("aria-selected"), "true");
    assert.equal(
      qa("[data-slot='table-restore-list'] li[data-action='add']").length,
      1,
    );
    assert.equal(view.done.length, 0, "nothing was written");
    await click(q("[data-slot='table-restore-confirm']"));
    await settle();
    assert.deepEqual(server.restores().at(-1).body, {
      ...back,
      basedOn: 63,
      dryRun: false,
    });
    assert.equal(view.done.length, 1);
  } finally {
    await view.unmount();
  }
});

// Revert note: drop the `change.moved` line in table-row-panel.tsx (or `moved:` in readRowChanges)
// and this fails: a move alone then shows an empty change, and nothing says the row moved.
test("DG-585 (row move): a change of the row's place reads Moved the row, never the raw @position", async () => {
  const fetcher = async (path) => {
    if (path === "/api/auth/csrf") return reply(200, { token: "t".repeat(40) });
    if (/\/rows\/r-2\/changes\?/.test(path))
      return reply(200, {
        documentId: "t-1",
        rowId: "r-2",
        hiddenColumns: [],
        changes: [
          {
            seq: 50,
            at: "2026-12-20T09:30:00.000Z",
            actor: ANN,
            via: "browser",
            kind: "change",
            before: {},
            after: {},
            position: { before: "1", after: "3" },
          },
        ],
        nextBefore: null,
      });
    return reply(404, { code: "not-found", error: "Not found." });
  };
  const p = await mountPanel({
    canEdit: false,
    server: { transport: client.createTableTransport(fetcher) },
  });
  try {
    const entries = qa("[data-slot='table-row-change']");
    assert.equal(entries.length, 1);
    assert.match(entries[0].textContent, new RegExp(labels.ROW_LABELS.moved));
    assert.equal(labels.ROW_LABELS.moved, "Moved the row");
    assert.doesNotMatch(entries[0].textContent, /@position|position/);
  } finally {
    await p.unmount();
  }
});

// --- DG-590: a form answer, and a form that does not show who answered --------------------------

const THROUGH = { form: { id: "f-1", name: "Team lunch" } };

// Revert notes: read `actor` as a plain text again in `readAuthor` (table-client.ts) and both
// readers refuse the page; leave `answer` out of `readPage` and the opened row says nothing.
test("DG-590: the readers take a form in a person's place, and refuse a change that names neither", async () => {
  const answering = (body) => ({
    read: async () => body,
    command: async () => body,
  });
  const gone = { ...DELETED.rows[0], actor: null };
  const read = async (row) =>
    (
      await client.listDeletedRows("t-1", {
        transport: answering({ rows: [row], nextBefore: null }),
      })
    ).rows[0];
  const named = await read({ ...gone, through: THROUGH });
  assert.deepEqual([named.actor, named.through], [null, THROUGH]);
  // A form this reader may not open: the server sends no id and no name.
  assert.deepEqual((await read({ ...gone, through: { form: null } })).through, {
    form: null,
  });
  assert.equal("through" in (await read(DELETED.rows[0])), false);
  await assert.rejects(read(gone), /invalid-deleted-rows/);

  const change = { ...CHANGES.changes[0], actor: null };
  const readChange = async (item) =>
    (
      await client.fetchRowChanges("t-1", "r-2", {
        transport: answering({ ...CHANGES, changes: [item] }),
      })
    ).changes[0];
  const changed = await readChange({ ...change, through: THROUGH });
  assert.deepEqual([changed.actor, changed.through], [null, THROUGH]);
  await assert.rejects(readChange(change), /invalid-changes/);
});

test("DG-590: a page of rows keeps who sent an answer and through which form", async () => {
  const answer = {
    form: THROUGH.form,
    by: null,
    at: "2026-12-18T09:30:00.000Z",
  };
  const row = { id: "r-1", version: 1, position: "1", cells: {} };
  const page = await client.fetchRowsPage("t-1", {
    view: null,
    after: null,
    transport: {
      read: async () => ({
        rows: [
          { ...row, answer },
          { ...row, id: "r-2" },
        ],
        nextCursor: null,
      }),
    },
  });
  assert.deepEqual(page.rows[0].answer, answer);
  assert.equal("answer" in page.rows[1], false);
});

test("DG-590: the opened answer says who sent it and through which form, or the form alone", async () => {
  const at = "2026-12-18T09:30:00.000Z";
  const by = { id: ANN, displayName: "Ann Example" };
  const line = async (answer) => {
    const p = await mountPanel({
      canEdit: false,
      server: fakeServer(),
      rows: [{ ...ROWS[1], ...(answer ? { answer } : {}) }],
    });
    try {
      return q("[data-slot='table-row-answer']")?.textContent ?? null;
    } finally {
      await p.unmount();
    }
  };
  const when = panel.changeTime(at);
  assert.equal(
    await line({ ...THROUGH, by, at }),
    `Sent by Ann Example through the form “Team lunch”, ${when}`,
  );
  assert.equal(
    await line({ ...THROUGH, by: null, at }),
    `Sent through the form “Team lunch”, ${when}`,
  );
  assert.equal(
    await line({ form: null, by: null, at }),
    `Sent through a form, ${when}`,
  );
  assert.equal(await line(null), null, "an ordinary row has no such line");
});

test("DG-590: the row's changes and the deleted rows name the form where a person would stand, never Someone", async () => {
  const at = "2026-12-20T09:30:00.000Z";
  const fetcher = async (path) =>
    /\/changes\?/.test(path)
      ? reply(200, {
          ...CHANGES,
          changes: [
            { ...CHANGES.changes[1], at, actor: null, through: THROUGH },
          ],
        })
      : reply(404, { code: "not-found", error: "Not found." });
  const p = await mountPanel({
    canEdit: false,
    server: { transport: client.createTableTransport(fetcher) },
  });
  try {
    const [entry] = qa("[data-slot='table-row-change']");
    assert.match(entry.textContent, /Through the form “Team lunch”, /);
    assert.doesNotMatch(entry.textContent, /Someone|anonymous|by an import/i);
  } finally {
    await p.unmount();
  }
  const server = fakeServer({
    deleted: () => [
      200,
      {
        documentId: "t-1",
        rows: [
          { ...DELETED.rows[0], actor: null, through: THROUGH },
          { ...DELETED.rows[1], actor: null, through: { form: null } },
        ],
        nextBefore: null,
      },
    ],
  });
  const view = await mountRestoreTable(server);
  try {
    await pickTab("Deleted rows");
    await settle();
    const [known, unknown] = deletedItems().map((li) => li.textContent);
    assert.match(known, /Through the form “Team lunch”, /);
    assert.match(unknown, /Through a form, /);
    assert.doesNotMatch(known + unknown, /Someone/);
  } finally {
    await view.unmount();
  }
});
