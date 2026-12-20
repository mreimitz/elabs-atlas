/**
 * DG-585 (L27): a row being worked in stays in place until the person leaves it, then the bar says
 * where it went. The hold's rules (`table-row-hold.ts`): which rows are held, how a held row is
 * placed, the browser's match of the view's conditions (the rows API's semantics), and what
 * letting go does. Then the real table page under jsdom against a scripted server: a pick that
 * takes a row out of a filtered view keeps the row until a press outside the rows, then the row
 * leaves, "Moved out of “Still open”" shows with Show, and Show brings the row back. In a view
 * "Owner is me" the page judges "@me" as the signed-in person: a pick in my own row keeps it.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-hold.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const { act, createElement: h } = await import("react");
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
const hold = await load("src/managed/tables/table-row-hold.ts");
const viewState = await load("src/managed/tables/table-view-state.ts");
const view = await load("src/managed/tables/table-asset-view.tsx");
// The page and the session seam from one module graph, so the provider reaches the page.
const page = await load("scripts/tests/helpers/table-row-panel-entry.ts");

const STATUS = {
  key: "status",
  label: "Status",
  type: "choice",
  options: ["Open", "Blocked", "Done"],
};
const COLUMNS = [
  { key: "name", label: "Order", type: "text" },
  STATUS,
  { key: "days", label: "Days", type: "number" },
  { key: "due", label: "Due", type: "date" },
  { key: "paid", label: "Paid", type: "check" },
  { key: "owner", label: "Owner", type: "person" },
  { key: "total", label: "Total", type: "formula", formula: "days * 2" },
];
const row = (id, cells) => ({ id, version: 1, cells });
const LOOK = (over = {}) => ({
  filters: [],
  sort: null,
  group: null,
  hidden: [],
  rowHeight: 36,
  ...over,
});

// --- Which rows are held -------------------------------------------------------------------

test("a row whose cells change is held by the cells it had; a new or reloaded row is not, a gone one is let go", () => {
  const a = row("r-1", { name: "A", status: "Open" });
  const b = row("r-2", { name: "B", status: "Open" });
  const before = [a, b];
  const edited = { ...a, cells: { ...a.cells, status: "Done" } };
  let held = hold.noteChanges(hold.NO_HELD, before, [edited, b]);
  assert.deepEqual([...held.keys()], ["r-1"]);
  assert.equal(held.get("r-1"), a.cells, "held by the cells before the change");
  // A second change keeps the first cells: the row stays where it was before any change.
  const again = { ...edited, cells: { ...edited.cells, name: "A2" } };
  held = hold.noteChanges(held, [edited, b], [again, b]);
  assert.equal(held.get("r-1"), a.cells);
  // A version bump with the same cells object holds nothing new; a later page adds no hold.
  const same = hold.noteChanges(
    held,
    [again, b],
    [{ ...again, version: 2 }, b, row("r-3", { name: "C" })],
  );
  assert.equal(same, held, "unchanged rows leave the same map");
  // The row is gone (a re-read): it is let go.
  assert.equal(hold.noteChanges(held, [again, b], [b]).size, 0);
});

test("a held row is grouped and sorted by its held cells, and shows its new values", () => {
  const look = LOOK({ group: "status", sort: { key: "days", desc: false } });
  const a = row("r-1", { name: "A", status: "Open", days: 1 });
  const b = row("r-2", { name: "B", status: "Open", days: 2 });
  const c = row("r-3", { name: "C", status: "Done", days: 3 });
  const moved = { ...a, cells: { ...a.cells, status: "Done", days: 9 } };
  const rows = [moved, b, c];
  const free = viewState.arrangeRows(rows, look, COLUMNS).map((r) => r.id);
  assert.deepEqual(free, ["r-2", "r-3", "r-1"], "unheld, it jumps to Done");
  const held = new Map([["r-1", a.cells]]);
  const placed = hold.arrangeWithHeld(rows, look, COLUMNS, held);
  assert.deepEqual(
    placed.map((r) => r.id),
    ["r-1", "r-2", "r-3"],
    "held, it keeps its place under Open",
  );
  assert.equal(placed[0], moved, "the row shown is the changed one");
  assert.equal(hold.placeCells(moved, held), a.cells);
  assert.equal(hold.placeCells(b, held), b.cells);
});

// --- The browser's match of the view's conditions --------------------------------------------

test("each condition holds as the rows API answers it: a wrong-kind cell matches no comparison, an empty cell matches is-not", () => {
  const by = new Map(COLUMNS.map((c) => [c.key, c]));
  const holds = (key, op, value, cell) =>
    hold.conditionHolds(by.get(key), { key, op, value }, cell);
  // text
  assert.equal(holds("name", "is", "Ab", "Ab"), true);
  assert.equal(holds("name", "is", "Ab", "ab"), false, "is is exact");
  assert.equal(
    holds("name", "contains", "B", "xab"),
    true,
    "contains ignores case",
  );
  assert.equal(holds("name", "contains", "B", null), false);
  assert.equal(holds("name", "is-not", "Ab", null), true, "empty is not Ab");
  assert.equal(
    holds("name", "is-not", "Ab", 5),
    false,
    "a number in a text cell does not fit",
  );
  // choice, person
  assert.equal(holds("status", "is", "Open", "Open"), true);
  assert.equal(holds("status", "is-not", "Open", "Done"), true);
  assert.equal(holds("owner", "is", "u-1", "u-1"), true);
  assert.equal(
    holds("owner", "is", "u-1", ["u-1"]),
    false,
    "a list does not fit",
  );
  // number
  assert.equal(holds("days", "gt", 3, 4), true);
  assert.equal(holds("days", "gt", 3, 3), false);
  assert.equal(holds("days", "lt", 3, "2"), false, "text in a number cell");
  assert.equal(holds("days", "lte", 3, 3), true);
  assert.equal(holds("days", "gte", 3, 2), false);
  // date
  assert.equal(holds("due", "lt", "2026-12-20", "2026-12-01"), true);
  assert.equal(holds("due", "gt", "2026-12-20", "2026-12-01"), false);
  assert.equal(
    holds("due", "lt", "2026-12-20", "2026-13-01"),
    false,
    "not a date",
  );
  // check
  assert.equal(holds("paid", "is", true, true), true);
  assert.equal(holds("paid", "is", true, false), false);
  // empty, not empty: null and missing are empty, as in the API
  assert.equal(holds("name", "empty", undefined, null), true);
  assert.equal(holds("name", "empty", undefined, undefined), true);
  assert.equal(holds("name", "empty", undefined, "x"), false);
  assert.equal(holds("name", "not-empty", undefined, "x"), true);
  // A formula, or a gone column, counts as holding: the browser cannot judge it.
  assert.equal(holds("total", "gt", 100, 1), true);
  assert.equal(
    hold.conditionHolds(undefined, { key: "gone", op: "is", value: "x" }, null),
    true,
  );
  // The view's vocabulary goes through the API words, all conditions must hold.
  const conditions = viewState.toApiFilter(
    [
      { key: "status", op: "is", value: "Open" },
      { key: "days", op: "above", value: "2" },
    ],
    COLUMNS,
  );
  assert.equal(
    hold.rowMatchesConditions({ status: "Open", days: 3 }, conditions, COLUMNS),
    true,
  );
  assert.equal(
    hold.rowMatchesConditions({ status: "Open", days: 1 }, conditions, COLUMNS),
    false,
  );
  assert.equal(
    hold.rowMatchesConditions({ status: "Done", days: 3 }, conditions, COLUMNS),
    false,
  );
});

test('is me: "@me" in a person condition is judged as the signed-in person, the way the rows API resolves it; with nobody signed in no row matches', () => {
  const ME = "0b6c2f4e-8a1d-4c3e-9f7a-2d5e6b7c8a90";
  const OTHER = "5f1e2d3c-4b5a-4968-8776-655443322110";
  const is = [{ key: "owner", op: "is", value: "@me" }];
  const isNot = [{ key: "owner", op: "is-not", value: "@me" }];
  assert.deepEqual(
    hold.judgedConditions(is, COLUMNS, ME),
    [{ key: "owner", op: "is", value: ME }],
    "is me: the signed-in person's id",
  );
  assert.deepEqual(
    hold.judgedConditions(isNot, COLUMNS, ME.toUpperCase()),
    [{ key: "owner", op: "is-not", value: ME }],
    "as the server: the id in lower case",
  );
  assert.equal(
    hold.judgedConditions(is, COLUMNS, null),
    null,
    "nobody signed in: the API answers no rows",
  );
  // "@me" on a text column, or in another condition, is text; conditions without "@me" are unchanged.
  const text = [
    { key: "name", op: "is", value: "@me" },
    { key: "owner", op: "contains", value: "@me" },
  ];
  assert.equal(hold.judgedConditions(text, COLUMNS, null), text);
  assert.equal(
    hold.rowMatchesConditions(
      { owner: ME },
      hold.judgedConditions(is, COLUMNS, null),
      COLUMNS,
    ),
    false,
    "no conditions to judge by: no row matches",
  );

  // Letting go: in "Owner is me", my edited row stays; in "Owner is not me", a row now mine leaves.
  const textOf = (v) => (v === null || v === undefined ? "" : String(v));
  const mine = row("r-1", { name: "Alpha", status: "Done", owner: ME });
  const theirs = row("r-2", { name: "Beta", status: "Done", owner: OTHER });
  const held = new Map([
    ["r-1", { name: "Alpha", status: "Open", owner: ME }],
    ["r-2", { name: "Beta", status: "Open", owner: OTHER }],
  ]);
  assert.deepEqual(
    hold.releaseOf(
      [mine, theirs],
      held,
      hold.judgedConditions(is, COLUMNS, ME),
      COLUMNS,
      "",
      textOf,
    ),
    { outOfView: ["r-2"], outOfSearch: false },
    "is me: my row stays, the other person's leaves",
  );
  assert.deepEqual(
    hold.releaseOf(
      [mine, theirs],
      held,
      hold.judgedConditions(isNot, COLUMNS, ME),
      COLUMNS,
      "",
      textOf,
    ),
    { outOfView: ["r-1"], outOfSearch: false },
    "is not me: the row that is mine leaves",
  );
});

// --- Letting go ------------------------------------------------------------------------------

test("letting go names the rows out of the view's conditions, and whether one is out of Find", () => {
  const conditions = [{ key: "status", op: "is", value: "Open" }];
  const out = row("r-1", { name: "Alpha", status: "Done" });
  const stays = row("r-2", { name: "Beta", status: "Open" });
  const lost = row("r-3", { name: "Gamma", status: "Open" });
  const held = new Map([
    ["r-1", { name: "Alpha", status: "Open" }],
    ["r-3", { name: "Beta2", status: "Open" }],
  ]);
  const text = (v) => (v === null || v === undefined ? "" : String(v));
  const none = hold.releaseOf(
    [out, stays, lost],
    held,
    conditions,
    COLUMNS,
    "",
    text,
  );
  assert.deepEqual(none, { outOfView: ["r-1"], outOfSearch: false });
  const found = hold.releaseOf(
    [out, stays, lost],
    held,
    conditions,
    COLUMNS,
    "bet",
    text,
  );
  assert.deepEqual(
    found,
    { outOfView: ["r-1"], outOfSearch: true },
    "Gamma no longer holds 'bet'",
  );
  // Unheld rows are never judged.
  assert.deepEqual(
    hold.releaseOf([out], hold.NO_HELD, conditions, COLUMNS, "", text),
    { outOfView: [], outOfSearch: false },
  );
});

test("sorted without a group, a let-go row moves to its place among the loaded rows; grouped or unsorted nothing moves", () => {
  const sorted = LOOK({ sort: { key: "days", desc: false } });
  const rows = [
    row("r-1", { days: 9 }),
    row("r-2", { days: 2 }),
    row("r-3", { days: 5 }),
  ];
  const placed = hold.placeLetGo(rows, new Set(["r-1"]), sorted, COLUMNS);
  assert.deepEqual(
    placed.map((r) => r.id),
    ["r-2", "r-3", "r-1"],
  );
  const down = LOOK({ sort: { key: "days", desc: true } });
  const first = hold.placeLetGo(
    [row("r-2", { days: 5 }), row("r-1", { days: 9 }), row("r-3", { days: 2 })],
    new Set(["r-1"]),
    down,
    COLUMNS,
  );
  assert.deepEqual(
    first.map((r) => r.id),
    ["r-1", "r-2", "r-3"],
  );
  assert.equal(hold.placeLetGo(rows, new Set(["r-1"]), LOOK(), COLUMNS), rows);
  assert.equal(
    hold.placeLetGo(
      rows,
      new Set(["r-1"]),
      LOOK({ group: "status", sort: sorted.sort }),
      COLUMNS,
    ),
    rows,
  );
  // Already in place: the same array, so the page draws nothing again.
  const inOrder = [row("r-2", { days: 2 }), row("r-1", { days: 9 })];
  assert.equal(
    hold.placeLetGo(inOrder, new Set(["r-1"]), sorted, COLUMNS),
    inOrder,
  );
});

test("the words are the item's", () => {
  assert.equal(
    labels.TABLE_LABELS.movedOutOfView("Still open"),
    "Moved out of “Still open”",
  );
  assert.equal(
    labels.TABLE_LABELS.movedOutOfSearch,
    "Moved out of this search",
  );
  assert.equal(labels.TABLE_LABELS.showMoved, "Show");
});

// --- The page ---------------------------------------------------------------------------------

const settle = (ms = 40) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

async function press(target, key) {
  await act(async () => {
    target.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
}

const combobox = () => document.querySelector("input[role='combobox']");

/** Types into the open picker's search field as a person would. */
async function type(value) {
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    set.call(combobox(), value);
    combobox().dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

test("the page: a pick that takes the row out of the filtered view keeps it until a press outside the rows, then it leaves, the bar says where it went, and Show brings it back", async () => {
  const reply = (body) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  const reads = [];
  const writes = [];
  const all = [
    row("r-1", { name: "Alpha", status: "Open" }),
    row("r-2", { name: "Beta", status: "Open" }),
    row("r-3", { name: "Gamma", status: "Done" }),
  ];
  const original = globalThis.fetch;
  globalThis.fetch = async (path, init = {}) => {
    if (path === "/api/auth/csrf") return reply({ token: "t".repeat(40) });
    if (init.method === "PATCH") {
      const body = JSON.parse(init.body);
      writes.push(body);
      return reply({
        seq: 1,
        marked: 0,
        rows: body.rows.map((r) => ({ id: r.rowId, version: r.version + 1 })),
      });
    }
    const url = String(path);
    reads.push(url);
    // The saved view "Still open" (asked for by its id) holds the open rows; no view, all rows.
    const rows = /[?&]view=open/.test(url)
      ? all.filter((r) => r.cells.status === "Open")
      : all;
    return reply({ rows, nextCursor: null, marked: 0, people: {} });
  };
  // jsdom lays nothing out; the grid's virtualizer draws rows only in a box with a size.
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
  const shownIds = () => [
    ...new Set(
      [...host.querySelectorAll("[data-grid-row][data-grid-col='name']")].map(
        (c) => c.getAttribute("data-grid-row"),
      ),
    ),
  ];
  const movedOut = () => host.querySelector("[data-slot='table-moved-out']");
  try {
    window.localStorage?.clear?.();
    await act(async () =>
      reactRoot.render(
        h(view.TableAssetView, {
          state: {
            status: "ready",
            text: `
title: Orders
columns:
  - { key: name, label: Order, type: text }
  - { key: status, label: Status, type: choice, options: [Open, Blocked, Done] }
views:
  - { id: open, name: Still open, kind: grid, filters: [{ key: status, op: is, value: Open }] }
`,
          },
          tableId: "t-1",
          canEdit: true,
        }),
      ),
    );
    await settle(80);
    assert.deepEqual(shownIds(), ["r-1", "r-2"], "the saved view's open rows");
    const cell = host.querySelector(
      "[data-grid-row='r-1'][data-grid-col='status']",
    );
    assert.ok(cell, "the grid drew Alpha's status cell");
    await press(cell, "D");
    assert.ok(combobox(), "the picker opened");
    await type("Done");
    await settle();
    await press(combobox(), "Enter");
    await settle(80);
    assert.equal(writes.length, 1, "the pick is written");
    assert.equal(writes[0].rows[0].rowId, "r-1");
    assert.equal(writes[0].rows[0].cells.status, "Done");
    assert.deepEqual(
      shownIds(),
      ["r-1", "r-2"],
      "while worked in, Alpha stays in place",
    );
    assert.equal(movedOut(), null, "nothing is said yet");

    // A press outside the rows lets Alpha go: it no longer matches "Still open".
    await act(async () =>
      document.body.dispatchEvent(
        new window.Event("pointerdown", { bubbles: true }),
      ),
    );
    await settle();
    assert.deepEqual(shownIds(), ["r-2"], "Alpha left the list");
    assert.ok(movedOut(), "the bar says where it went");
    assert.match(movedOut().textContent, /Moved out of “Still open”/);
    assert.equal(movedOut().getAttribute("role"), "status");
    const show = [...movedOut().querySelectorAll("button")].find(
      (b) => b.textContent.trim() === "Show",
    );
    assert.ok(show, "with Show");

    // Show drops the person's conditions: every row is read again, Alpha with it.
    const before = reads.length;
    await act(async () => show.click());
    await settle(80);
    assert.ok(reads.length > before, "the rows are read again");
    assert.doesNotMatch(
      reads.at(-1),
      /[?&]view=open/,
      "without the saved view's condition",
    );
    assert.ok(shownIds().includes("r-1"), "Alpha shows again");
    assert.equal(movedOut(), null, "the line is gone");
    assert.ok(
      host.querySelector("[data-slot='table-only-you']"),
      "the look is the person's own now, and Back is offered",
    );
  } finally {
    globalThis.fetch = original;
    await act(async () => reactRoot.unmount());
    host.remove();
    for (const [name, descriptor] of Object.entries(sizes))
      if (descriptor) Object.defineProperty(proto, name, descriptor);
      else delete proto[name];
  }
});

test('the page, "Owner is me": a pick in my own row keeps it in the list after letting go, and nothing says it moved', async () => {
  const ME = "0b6c2f4e-8a1d-4c3e-9f7a-2d5e6b7c8a90";
  const OTHER = "5f1e2d3c-4b5a-4968-8776-655443322110";
  const reply = (body) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  const writes = [];
  const all = [
    row("r-1", { name: "Alpha", status: "Open", owner: ME }),
    row("r-2", { name: "Beta", status: "Open", owner: ME }),
    row("r-3", { name: "Gamma", status: "Open", owner: OTHER }),
  ];
  const original = globalThis.fetch;
  globalThis.fetch = async (path, init = {}) => {
    if (path === "/api/auth/csrf") return reply({ token: "t".repeat(40) });
    if (init.method === "PATCH") {
      const body = JSON.parse(init.body);
      writes.push(body);
      return reply({
        seq: 1,
        marked: 0,
        rows: body.rows.map((r) => ({ id: r.rowId, version: r.version + 1 })),
      });
    }
    // The saved view "Mine" (asked for by its id) holds the signed-in person's rows, as the
    // server resolves "@me"; no view, all rows.
    const rows = String(path).includes("view=mine")
      ? all.filter((r) => r.cells.owner === ME)
      : all;
    return reply({ rows, nextCursor: null, marked: 0, people: {} });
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
  const shownIds = () => [
    ...new Set(
      [...host.querySelectorAll("[data-grid-row][data-grid-col='name']")].map(
        (c) => c.getAttribute("data-grid-row"),
      ),
    ),
  ];
  const movedOut = () => host.querySelector("[data-slot='table-moved-out']");
  try {
    window.localStorage?.clear?.();
    await act(async () =>
      reactRoot.render(
        h(
          page.GateSessionProvider,
          {
            value: {
              version: 2,
              mode: "managed",
              subject: { id: ME, tenantId: "t", displayName: "Ann Example" },
              userAuthorizationEnforced: true,
              deploymentRole: "employee",
              capabilities: {},
            },
          },
          h(page.TableAssetView, {
            state: {
              status: "ready",
              text: `
title: Orders
columns:
  - { key: name, label: Order, type: text }
  - { key: status, label: Status, type: choice, options: [Open, Blocked, Done] }
  - { key: owner, label: Owner, type: person }
views:
  - { id: mine, name: Mine, kind: grid, filters: [{ key: owner, op: is, value: "@me" }] }
`,
            },
            tableId: "t-1",
            canEdit: true,
          }),
        ),
      ),
    );
    await settle(80);
    assert.deepEqual(shownIds(), ["r-1", "r-2"], "my rows");
    const cell = host.querySelector(
      "[data-grid-row='r-1'][data-grid-col='status']",
    );
    assert.ok(cell, "the grid drew Alpha's status cell");
    await press(cell, "D");
    assert.ok(combobox(), "the picker opened");
    await type("Done");
    await settle();
    await press(combobox(), "Enter");
    await settle(80);
    assert.equal(writes.length, 1, "the pick is written");
    assert.equal(writes[0].rows[0].cells.status, "Done");

    // A press outside the rows lets Alpha go: still mine, so it stays.
    await act(async () =>
      document.body.dispatchEvent(
        new window.Event("pointerdown", { bubbles: true }),
      ),
    );
    await settle();
    assert.deepEqual(
      shownIds(),
      ["r-1", "r-2"],
      "Alpha is still mine and stays in the list",
    );
    assert.equal(movedOut(), null, "nothing says it moved");
  } finally {
    globalThis.fetch = original;
    await act(async () => reactRoot.unmount());
    host.remove();
    for (const [name, descriptor] of Object.entries(sizes))
      if (descriptor) Object.defineProperty(proto, name, descriptor);
      else delete proto[name];
  }
});
