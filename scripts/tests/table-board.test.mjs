/**
 * DG-585 (Views slice, V9 to V11): a board view. Its lanes are the column's options in order, the
 * no-value lane last when it has rows, each with its count (the server's group count, else the
 * rows loaded); a card is a button with the row's name and up to four values that are not text,
 * not empty, not hidden and not the lane's own; a click or Enter opens the row. An editor moves a
 * card with Left and Right (one write, the focus stays on the card); a reader's cards only open.
 * On a board Group reads "Board columns", offers only choice and person columns and cannot be
 * taken off. On a phone a board view shows the list and the views cannot be changed. Under jsdom
 * with the real components.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-board.test.mjs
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
const lanesOf = await load("src/managed/tables/table-board-lanes.ts");
const board = await load("src/managed/tables/table-board.tsx");
const tools = await load("src/managed/tables/table-tools.tsx");
const vs = await load("src/managed/tables/table-view-state.ts");

const ANN = "11111111-1111-4111-8111-111111111111";
const BEN = "22222222-2222-4222-8222-222222222222";
const names = { [ANN]: "Ann Example", [BEN]: "Ben Example" };
const personName = (id) => names[id] ?? null;
const COLUMNS = [
  { key: "name", label: "Order", type: "text" },
  { key: "note", label: "Note", type: "text" },
  {
    key: "status",
    label: "Status",
    type: "choice",
    options: ["Open", "Doing", "Done"],
  },
  { key: "owner", label: "Owner", type: "person" },
  { key: "due", label: "Due", type: "date" },
  { key: "hours", label: "Hours", type: "number" },
  { key: "paid", label: "Paid", type: "boolean" },
  { key: "cost", label: "Cost", type: "number" },
];
const STATUS = COLUMNS[2];
const OWNER = COLUMNS[3];
const ROWS = [
  {
    id: "r-1",
    version: 1,
    cells: {
      name: "First",
      note: "a long note",
      status: "Open",
      owner: ANN,
      due: "2026-12-24",
      hours: 3,
      paid: true,
      cost: 12,
    },
  },
  { id: "r-2", version: 1, cells: { name: "Second", status: "Done" } },
  { id: "r-3", version: 1, cells: { status: "Open", owner: BEN } },
  { id: "r-4", version: 1, cells: { name: "Fourth" } },
];
const none = { none: labels.noGroupLabel };

// --- The lanes --------------------------------------------------------------------------------

test("a choice board's lanes are the options in order, empty ones too, then no value last; counts are the server's, else the rows", () => {
  const lanes = lanesOf.boardLanes(ROWS, STATUS, none);
  assert.deepEqual(
    lanes.map((l) => [l.value, l.label, l.count]),
    [
      ["Open", "Open", 2],
      ["Doing", "Doing", 0],
      ["Done", "Done", 1],
      [null, "No status", 1],
    ],
  );
  assert.deepEqual(
    lanes[0].rows.map((r) => r.id),
    ["r-1", "r-3"],
  );
  const counted = lanesOf.boardLanes(
    ROWS,
    STATUS,
    none,
    new Map([
      ["Open", 40],
      [null, 7],
    ]),
  );
  assert.deepEqual(
    counted.map((l) => l.count),
    [40, 0, 1, 7],
  );
  // No row without a value: no such lane.
  assert.equal(
    lanesOf.boardLanes(ROWS.slice(0, 3), STATUS, none).at(-1).value,
    "Done",
  );
});

test("a choice board asks the server for every option and the rows with no value, not only the first page's groups; a counted lane with none loaded still shows", () => {
  // A first page sorted by Status can hold only Doing and Done rows.
  assert.deepEqual(lanesOf.countedLaneValues(STATUS, ["Doing", "Done"]), [
    "Open",
    "Doing",
    "Done",
    null,
  ]);
  // A value the options no longer hold is still asked for; nothing is asked twice.
  assert.deepEqual(lanesOf.countedLaneValues(STATUS, ["Gone", null, "Open"]), [
    "Open",
    "Doing",
    "Done",
    "Gone",
    null,
  ]);
  // A person board asks for the people the first page holds.
  assert.deepEqual(lanesOf.countedLaneValues(OWNER, [ANN, null]), [ANN, null]);
  const doingOnly = [{ id: "r-9", version: 1, cells: { status: "Doing" } }];
  const lanes = lanesOf.boardLanes(
    doingOnly,
    STATUS,
    none,
    new Map([
      ["Open", 64],
      ["Doing", 64],
      ["Done", 68],
      [null, 67],
    ]),
  );
  assert.deepEqual(
    lanes.map((l) => [l.value, l.label, l.count, l.rows.length]),
    [
      ["Open", "Open", 64, 0],
      ["Doing", "Doing", 64, 1],
      ["Done", "Done", 68, 0],
      [null, "No status", 67, 0],
    ],
  );
  // The server counting none: still no such lane.
  assert.equal(
    lanesOf.boardLanes(doingOnly, STATUS, none, new Map([[null, 0]])).at(-1)
      .value,
    "Done",
  );
});

test("a person board's lanes are the people as they first appear, named; Left and Right stop at the ends", () => {
  const lanes = lanesOf.boardLanes(ROWS, OWNER, none, new Map(), personName);
  assert.deepEqual(
    lanes.map((l) => [l.value, l.label]),
    [
      [ANN, "Ann Example"],
      [BEN, "Ben Example"],
      [null, "No owner"],
    ],
  );
  assert.equal(lanesOf.laneBeside(lanes, ANN, 1), BEN);
  assert.equal(lanesOf.laneBeside(lanes, BEN, 1), null);
  assert.equal(lanesOf.laneBeside(lanes, ANN, -1), undefined);
  assert.equal(lanesOf.laneBeside(lanes, null, 1), undefined);
  assert.equal(lanesOf.laneOf(ROWS[2], "owner"), BEN);
  assert.equal(lanesOf.laneOf(ROWS[3], "owner"), null);
});

// --- The board --------------------------------------------------------------------------------

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });

async function mount(props) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  const calls = { opened: [], moved: [], undo: 0 };
  let current = { rows: ROWS, ...props };
  const render = () =>
    reactRoot.render(
      h(board.TableBoard, {
        columns: COLUMNS,
        group: "status",
        personName,
        onOpenRow: (id) => calls.opened.push(id),
        onMove: (id, value) => calls.moved.push([id, value]),
        onUndo: () => calls.undo++,
        ...current,
      }),
    );
  await act(async () => render());
  return {
    host,
    calls,
    card: (id) => host.querySelector(`[data-card-id="${id}"]`),
    lane: (value) =>
      host.querySelector(
        `[data-slot="table-board-lane"][data-lane="${value}"]`,
      ),
    rerender: async (next) => {
      current = { ...current, ...next };
      await act(async () => render());
    },
    unmount: async () => {
      await act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}
const key = (el, k, extra = {}) =>
  act(async () => {
    el.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: k, bubbles: true, ...extra }),
    );
  });

test("lanes show their name and count; a card is a button with the name and up to four values, never text, hidden or the lane's own", async () => {
  const page = await mount({ canEdit: false, hidden: ["cost"] });
  const board_ = page.host.querySelector("[data-slot='table-board']");
  assert.equal(board_.getAttribute("role"), "region");
  assert.equal(board_.getAttribute("aria-label"), "Board");
  const headings = [
    ...page.host.querySelectorAll("[data-slot='table-board-lane-heading']"),
  ].map((h3) => h3.textContent);
  assert.deepEqual(headings, ["Open2", "Doing0", "Done1", "No status1"]);
  const first = page.card("r-1");
  assert.equal(first.tagName, "BUTTON");
  assert.match(first.textContent, /^First/);
  const shownColumns = [...first.querySelectorAll("[data-column]")].map(
    (el) => el.dataset.column,
  );
  assert.deepEqual(
    shownColumns,
    ["owner", "due", "hours", "paid"],
    "no text, not the lane's own column, not a hidden one",
  );
  assert.doesNotMatch(first.textContent, /a long note/);
  assert.match(first.textContent, /Ann Example/);
  assert.equal(
    page.card("r-3").querySelector("[data-slot='table-board-card-title']")
      .textContent,
    "Untitled",
  );
  assert.equal(first.getAttribute("draggable"), "false");
  await page.unmount();
});

test("at most four values on a card", async () => {
  const page = await mount({ canEdit: false });
  // Five values could show (owner, due, hours, paid, cost): the first four do.
  const shownColumns = [
    ...page.card("r-1").querySelectorAll("[data-column]"),
  ].map((el) => el.dataset.column);
  assert.deepEqual(shownColumns, ["owner", "due", "hours", "paid"]);
  assert.equal(board.CARD_VALUES, 4);
  await page.unmount();
});

test("a click or Enter opens the row; a reader's arrows move nothing", async () => {
  const page = await mount({ canEdit: false });
  await act(async () => {
    page
      .card("r-2")
      .dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  assert.deepEqual(page.calls.opened, ["r-2"]);
  await key(page.card("r-1"), "ArrowRight");
  assert.deepEqual(page.calls.moved, []);
  await key(page.card("r-1"), "z", { ctrlKey: true });
  assert.equal(page.calls.undo, 0, "a reader has nothing to undo");
  await page.unmount();
});

test("an editor's Right and Left move the card one lane, never past the ends, and the focus stays on the card", async () => {
  const page = await mount({ canEdit: true });
  const first = page.card("r-1");
  assert.equal(first.getAttribute("draggable"), "true");
  assert.equal(first.getAttribute("aria-keyshortcuts"), "ArrowLeft ArrowRight");
  first.focus();
  await key(first, "ArrowRight");
  assert.deepEqual(page.calls.moved, [["r-1", "Doing"]]);
  // The page writes the cell; the card is drawn in the next lane and keeps the focus.
  await page.rerender({
    rows: ROWS.map((r) =>
      r.id === "r-1" ? { ...r, cells: { ...r.cells, status: "Doing" } } : r,
    ),
  });
  await settle();
  const moved = page.card("r-1");
  assert.ok(page.lane("Doing").contains(moved));
  assert.equal(document.activeElement, moved, "the focus stays on the card");
  await key(page.card("r-1"), "ArrowLeft");
  assert.deepEqual(page.calls.moved.at(-1), ["r-1", "Open"]);
  // The first lane has nothing to its left; the no-value lane nothing to its right.
  page.calls.moved.length = 0;
  await key(page.card("r-3"), "ArrowLeft");
  await key(page.card("r-4"), "ArrowRight");
  assert.deepEqual(page.calls.moved, []);
  await key(page.card("r-4"), "ArrowLeft");
  assert.deepEqual(page.calls.moved, [["r-4", "Done"]]);
  await key(page.card("r-4"), "z", { ctrlKey: true });
  assert.equal(page.calls.undo, 1, "Ctrl+Z on the board undoes");
  await page.unmount();
});

test("a dropped card moves to the lane it is dropped on", async () => {
  const page = await mount({ canEdit: true });
  const dataTransfer = { setData() {}, effectAllowed: "", dropEffect: "" };
  const drag = (el, type) => {
    const event = new window.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
    el.dispatchEvent(event);
  };
  await act(async () => {
    drag(page.card("r-2"), "dragstart");
    drag(page.lane("Doing"), "dragover");
    drag(page.lane("Doing"), "drop");
  });
  assert.deepEqual(page.calls.moved, [["r-2", "Doing"]]);
  await page.unmount();
});

/** Types into a field as a person does. */
async function typeText(input, text) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set.call(input, text);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

test("a number and a tick on a card carry their column's name; a choice, a person and a date speak for themselves", async () => {
  const page = await mount({ canEdit: false });
  const shown = (key) => {
    const value = page
      .card("r-1")
      .querySelector(`[data-column="${key}"]`)
      .cloneNode(true);
    for (const el of value.querySelectorAll(".sr-only")) el.remove();
    return value.textContent;
  };
  assert.equal(shown("hours"), "Hours 3");
  assert.doesNotMatch(shown("owner"), /Owner/);
  assert.doesNotMatch(shown("due"), /Due/);
  await page.unmount();
});

test("an editor's lane ends with Add: Enter makes a row with the lane's value and stays open, a refused name stays, Escape closes; a reader has none", async () => {
  const added = [];
  let accept = true;
  const onAdd = async (name, value) => {
    added.push([name, value]);
    return accept;
  };
  const reader = await mount({ canEdit: false, onAdd });
  assert.equal(
    reader.host.querySelector("[data-slot='table-board-add']"),
    null,
  );
  await reader.unmount();

  const page = await mount({ canEdit: true, onAdd });
  const button = (lane) =>
    page.lane(lane).querySelector("[data-slot='table-board-add']");
  const input = () =>
    page.host.querySelector("[data-slot='table-board-add-name']");
  // The empty lane and the one with no value take new cards too.
  assert.equal(button("Doing").textContent, "Add");
  assert.equal(
    button("Doing").getAttribute("aria-label"),
    labels.VIEW_LABELS.addCardTo("Doing"),
  );
  await act(async () => button("Doing").click());
  assert.ok(page.lane("Doing").contains(input()));
  assert.equal(document.activeElement, input());
  await key(input(), "Enter");
  assert.deepEqual(added, [], "an empty name adds nothing");
  await typeText(input(), "  New one ");
  await key(input(), "Enter");
  await settle();
  assert.deepEqual(added, [["New one", "Doing"]]);
  assert.equal(input().value, "", "ready for the next card");
  accept = false;
  await typeText(input(), "Refused");
  await key(input(), "Enter");
  await settle();
  assert.equal(input().value, "Refused", "a refused name stays typed");
  // The board's own keys stay in the field.
  await key(input(), "z", { ctrlKey: true });
  assert.equal(page.calls.undo, 0);
  await key(input(), "Escape");
  assert.equal(input(), null);
  assert.equal(document.activeElement, button("Doing"));
  accept = true;
  await act(async () => button("").click());
  await typeText(input(), "Loose");
  await key(input(), "Enter");
  await settle();
  assert.deepEqual(added.at(-1), ["Loose", null], "no value is no value");
  await page.unmount();
});

// --- The tools on a board ---------------------------------------------------------------------

test('on a board Group reads "Board columns" and cannot be taken off', async () => {
  const state = { ...vs.emptyViewState(), group: "status" };
  /** Opens View options, reads its list, then presses the column that is on in its Group page. */
  const pressCurrent = async (board_) => {
    const sent = [];
    const host = document.createElement("div");
    document.body.append(host);
    const reactRoot = createRoot(host);
    await act(async () =>
      reactRoot.render(
        h(tools.TableTools, {
          columns: COLUMNS,
          state,
          dispatch: (action) => sent.push(action),
          find: "",
          onFind() {},
          showRowHeight: !board_,
          board: board_,
        }),
      ),
    );
    const click = (el) => act(async () => el.click());
    await click(host.querySelector("button[aria-label='View options']"));
    const list = document.querySelector(
      "[data-slot='table-options']",
    ).textContent;
    await click(document.querySelector("[data-option='group']"));
    await click(
      document.querySelector("[data-slot='table-options'] [data-on='true']"),
    );
    await act(async () => reactRoot.unmount());
    host.remove();
    return { list, sent };
  };
  const onBoard = await pressCurrent(true);
  assert.match(onBoard.list, /Board columns/);
  assert.doesNotMatch(onBoard.list, /Row height/);
  assert.deepEqual(onBoard.sent, []);
  const onGrid = await pressCurrent(false);
  assert.doesNotMatch(onGrid.list, /Board columns/);
  assert.deepEqual(onGrid.sent, [{ type: "setGroup", key: null }]);
  assert.equal(labels.VIEW_LABELS.boardColumns, "Board columns");
  // A board whose look groups by a column a board cannot use shows the first choice column.
  assert.equal(vs.boardGroupFor("hours", COLUMNS), "status");
  assert.deepEqual(
    vs.boardColumns(COLUMNS).map((c) => c.key),
    ["status", "owner"],
  );
});

// --- The page on a phone (review F2) -----------------------------------------------------------

const page = await load("scripts/tests/helpers/table-row-panel-entry.ts");
const BOARD_PAGE = `
title: Orders
columns:
  - { key: name, label: Order, type: text }
  - { key: status, label: Status, type: choice, options: [Open, Doing, Done] }
views:
  - { id: lanes, name: Lanes, kind: board, group: status }
  - { id: all, name: All orders, kind: grid }
`;

/** The table page on a board view, at phone width or not, for an editor. */
async function mountPage(phone) {
  const original = { fetch: globalThis.fetch, media: window.matchMedia };
  const media = (query) => ({
    matches: phone && query === "(max-width: 767px)",
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  });
  window.matchMedia = media;
  globalThis.matchMedia = media;
  const json = (body) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  globalThis.fetch = async (path) => {
    if (path === "/api/auth/csrf") return json({ token: "t".repeat(40) });
    if (String(path).includes("/rows/query")) return json({ count: 2 });
    return json({
      rows: [
        { id: "r-1", version: 1, cells: { name: "First", status: "Open" } },
        { id: "r-2", version: 1, cells: { name: "Second", status: "Done" } },
      ],
      nextCursor: null,
      marked: 0,
    });
  };
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () =>
    reactRoot.render(
      h(
        page.GateSessionProvider,
        { value: null },
        h(page.TableAssetView, {
          state: { status: "ready", text: BOARD_PAGE },
          tableId: "t-1",
          canEdit: true,
        }),
      ),
    ),
  );
  await act(async () => {
    await new Promise((r) => setTimeout(r, 60));
  });
  return {
    host,
    unmount: async () => {
      await act(async () => reactRoot.unmount());
      host.remove();
      globalThis.fetch = original.fetch;
      window.matchMedia = original.media;
      globalThis.matchMedia = original.media;
    },
  };
}

test("a board view on a phone shows the list; a phone gets no New view, no name field and no tab menu, while a wide screen gets the board and New view", async () => {
  const phone = await mountPage(true);
  try {
    const { host } = phone;
    assert.equal(
      host.querySelector("[data-slot='table-board']"),
      null,
      "no board on a phone",
    );
    assert.ok(
      host.querySelector("[data-slot='table-row-list']"),
      "the list instead",
    );
    assert.equal(host.querySelector("[data-slot='table-new-view']"), null);
    assert.equal(
      host.querySelector("[data-slot='table-tab']"),
      null,
      "no tab carries a menu",
    );
    const tab = host.querySelector("[data-view-tab='lanes']");
    assert.ok(tab, "the tabs still switch views");
    await act(async () => {
      tab.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "F2", bubbles: true }),
      );
      tab.dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true }));
    });
    assert.equal(host.querySelector("[data-slot='table-view-name']"), null);
  } finally {
    await phone.unmount();
  }
  const wide = await mountPage(false);
  try {
    assert.ok(wide.host.querySelector("[data-slot='table-board']"));
    assert.ok(wide.host.querySelector("[data-slot='table-new-view']"));
    assert.ok(wide.host.querySelector("[data-slot='table-tab']"));
  } finally {
    await wide.unmount();
  }
});
