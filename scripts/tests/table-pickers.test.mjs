/**
 * DG-585 (pickers): the choice and person pickers of the grid, under jsdom. What a reader sees (names,
 * never an id or an email, and no picker), what an editor does in a picker (filter, take, clear,
 * keep a word as typed, leave without a change, search people after a pause, the refusals' words),
 * the combobox's ARIA, and the `people` map the rows answer carries. Nothing is written to disk;
 * the person search is a stub or a scripted fetch.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-pickers.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");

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
const editors = await load("src/managed/tables/table-cell-editors.tsx");
const picker = await load("src/managed/tables/table-cell-picker.tsx");
const paste = await load("src/managed/tables/table-paste.ts");
const grid = await load("src/managed/tables/table-grid.tsx");
const view = await load("src/managed/tables/table-asset-view.tsx");

const STATUS = {
  key: "status",
  label: "Status",
  type: "choice",
  options: ["Open", "Blocked", "Done", "Reopened"],
};
const OWNER = { key: "owner", label: "Owner", type: "person" };
const ANN = {
  id: "11111111-1111-4111-8111-111111111111",
  displayName: "Ann Example",
  email: "ann@example.test",
};
const BEN = {
  id: "22222222-2222-4222-8222-222222222222",
  displayName: "Ben Example",
  email: "ben@example.test",
};
const names = { [ANN.id]: ANN.displayName };
const personName = (id) =>
  Object.prototype.hasOwnProperty.call(names, id) ? names[id] : null;

const settle = (ms = 30) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
/** Longer than the search pause. */
const PAUSE = 350;

const combobox = () => document.querySelector("input[role='combobox']");
const listbox = () => document.querySelector("[role='listbox']");
const options = () => [...document.querySelectorAll("[role='option']")];
const optionTexts = () => options().map((o) => o.textContent.trim());
const status = () =>
  document
    .querySelector("[data-slot='table-cell-picker-status']")
    ?.textContent.trim();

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

/** One picker on its own over an anchor; every outcome it ends with is kept. */
async function mountPicker(props) {
  const anchor = document.createElement("div");
  document.body.append(anchor);
  const outcomes = [];
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () =>
    reactRoot.render(
      h(picker.TableCellPicker, {
        value: null,
        seed: "",
        anchor,
        onDone: (outcome) => outcomes.push(outcome),
        ...props,
      }),
    ),
  );
  await settle();
  return {
    outcomes,
    unmount: async () => {
      await act(async () => reactRoot.unmount());
      host.remove();
      anchor.remove();
    },
  };
}

/** A person search stub: each call is kept with its signal; `answer(q, signal)` answers it. */
function searcher(answer) {
  const calls = [];
  return {
    calls,
    search: (q, signal) => {
      calls.push({ q, signal });
      return answer(q, signal);
    },
  };
}

// --- The words ------------------------------------------------------------------------------

test("the pickers' words are the spec's", () => {
  const L = labels.TABLE_LABELS;
  assert.equal(L.findChoice, "Find");
  assert.equal(L.findPerson, "Find a person");
  assert.equal(L.clear, "Clear");
  assert.equal(L.searching, "Searching");
  assert.equal(L.noOneFound, "No one found");
  assert.equal(L.tooManySearches, "Too many searches. Try again in a moment.");
  assert.equal(L.searchUnavailable, "Search is not available right now");
  assert.equal(L.unknownPerson, "Unknown person");
  assert.equal(L.typeToSearch, "Type 2 letters to search");
  assert.equal(labels.peopleCountLabel(1), "1 person");
  assert.equal(labels.peopleCountLabel(3), "3 people");
  assert.equal(labels.choiceCountLabel(2), "2 choices");
});

// --- The rows answer's names ----------------------------------------------------------------

test("a rows page reads its people map (names only) and an answer without one reads as no names", async () => {
  const answers = [
    {
      rows: [{ id: "r-1", version: 1, cells: { owner: ANN.id } }],
      nextCursor: null,
      marked: 0,
      people: { [ANN.id]: "Ann Example", [BEN.id]: 5, blank: "  " },
    },
    { rows: [], nextCursor: null, marked: 0 },
  ];
  const fetcher = async () =>
    new Response(JSON.stringify(answers.shift()), { status: 200 });
  const named = await client.fetchRowsPage("t-1", {
    view: null,
    after: null,
    fetcher,
  });
  assert.deepEqual(named.people, { [ANN.id]: "Ann Example" });
  const old = await client.fetchRowsPage("t-1", {
    view: null,
    after: null,
    fetcher,
  });
  assert.deepEqual(old.people, {});
  assert.deepEqual(client.readPeople(undefined), {});
  assert.deepEqual(client.readPeople("Ann"), {});
});

// --- What a reader sees -----------------------------------------------------------------------

test("a person cell shows the name, never the id or an email; an id the page did not name is a marked Unknown person", () => {
  const [def] = editors.gridColumns(
    [OWNER],
    false,
    undefined,
    undefined,
    personName,
  );
  assert.equal(def.meta.editable, false, "a reader never edits");
  const cell = (value) =>
    renderToStaticMarkup(
      def.cell({ row: { original: { id: "r-1", cells: { owner: value } } } }),
    );
  const known = cell(ANN.id);
  assert.match(known, /Ann Example/);
  assert.doesNotMatch(known, new RegExp(ANN.id));
  assert.doesNotMatch(known, /@/);
  const unknown = cell(BEN.id);
  assert.match(unknown, /Unknown person/);
  assert.match(unknown, /data-slot="table-marked-cell"/);
  // The words are read once: the icon, whose reason is the same words, is hidden from readers.
  assert.match(unknown, /aria-hidden="true"/);
  assert.doesNotMatch(unknown, /aria-label="Unknown person"/);
  assert.doesNotMatch(unknown, new RegExp(BEN.id));
  assert.equal(cell(null), "<span></span>", "an empty cell stays empty");
});

test("the page's reader sees the names from the rows answer and no email reaches the page", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (path) => {
    const json = (body) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    if (path === "/api/auth/csrf") return json({ token: "t".repeat(40) });
    return json({
      rows: [
        { id: "r-1", version: 1, cells: { name: "A", owner: ANN.id } },
        { id: "r-2", version: 1, cells: { name: "B", owner: BEN.id } },
      ],
      nextCursor: null,
      marked: 0,
      people: { [ANN.id]: "Ann Example" },
    });
  };
  // jsdom lays nothing out, so every element is 0 px tall, and the grid's virtualizer
  // (@tanstack/virtual-core 3.17) draws no row at all for a 0 px scroll box. The page gets a
  // 600 x 800 px box for this test, so the grid draws its rows as a browser would.
  const proto = window.HTMLElement.prototype;
  const sizes = {
    offsetHeight: Object.getOwnPropertyDescriptor(proto, "offsetHeight"),
    offsetWidth: Object.getOwnPropertyDescriptor(proto, "offsetWidth"),
  };
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  try {
    Object.defineProperty(proto, "offsetHeight", {
      configurable: true,
      get: () => 600,
    });
    Object.defineProperty(proto, "offsetWidth", {
      configurable: true,
      get: () => 800,
    });
    await act(async () =>
      reactRoot.render(
        h(view.TableAssetView, {
          state: {
            status: "ready",
            text: `
title: Orders
columns:
  - { key: name, label: Order, type: text }
  - { key: owner, label: Owner, type: person }
views:
  - { id: all, name: All orders, kind: grid }
`,
          },
          tableId: "t-1",
          canEdit: false,
        }),
      ),
    );
    await settle(60);
    // The grid draws its rows in the box above; if it ever stops, this precondition says so
    // rather than the names test passing on an empty page.
    assert.ok(
      host.querySelector("[data-grid-row='r-1'][data-grid-col='owner']"),
      "the grid drew the first row",
    );
    const text = host.textContent;
    assert.match(text, /Ann Example/);
    assert.match(text, /Unknown person/);
    assert.doesNotMatch(text, new RegExp(`${ANN.id}|${BEN.id}`));
    assert.doesNotMatch(document.body.innerHTML, /@example\.test/);
  } finally {
    globalThis.fetch = original;
    await act(async () => reactRoot.unmount());
    host.remove();
    for (const [name, descriptor] of Object.entries(sizes))
      if (descriptor) Object.defineProperty(proto, name, descriptor);
      else delete proto[name];
  }
});

// --- Opening a picker in the grid ---------------------------------------------------------------

test("the keys that open a picker: Enter and F2 open it empty, a printable key seeds it, others do not", () => {
  const key = (k, mods = {}) =>
    editors.pickerSeed({
      key: k,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      ...mods,
    });
  assert.equal(key("Enter"), "");
  assert.equal(key("F2"), "");
  assert.equal(key("b"), "b");
  assert.equal(key("B"), "B");
  assert.equal(key(" "), null, "Space ticks");
  assert.equal(key("z", { ctrlKey: true }), null, "Ctrl+Z is undo");
  assert.equal(key("c", { metaKey: true }), null);
  assert.equal(key("ArrowDown"), null);
  assert.equal(key("Tab"), null);
  assert.equal(key("Delete"), null);
  assert.ok(editors.isPickerColumn(STATUS));
  assert.ok(editors.isPickerColumn(OWNER));
  assert.ok(
    editors.isEditableColumn(OWNER),
    "paste and fill reach a person cell",
  );
  assert.ok(!editors.isPickerColumn({ key: "n", label: "N", type: "text" }));
});

/** The grid with a scripted editing double; a bare cell element stands in for a drawn cell. */
async function mountGrid({ canEdit, found = [] }) {
  const picks = [];
  const named = [];
  const editing = {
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
    pickCell: (rowId, key, value) => picks.push([rowId, key, value]),
    // DG-589: what the cell holds when its picker opens is noted (table-live-page.test.mjs).
    clash: { noteTyping() {} },
    searchPeople: async () => found,
  };
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  const ROWS = [
    {
      id: "r-1",
      version: 1,
      cells: { name: "A", status: "Open", owner: null },
    },
  ];
  /** Draws the grid again, with other rows (a reload or a filter). */
  const draw = (rows = ROWS) =>
    act(async () =>
      reactRoot.render(
        h(grid.TableGrid, {
          columns: [
            { key: "name", label: "Order", type: "text" },
            STATUS,
            OWNER,
          ],
          rows,
          canEdit,
          editing,
          loading: false,
          hasMore: false,
          loadingMore: false,
          onLoadMore() {},
          personName,
          onPersonPicked: (person) => named.push(person),
        }),
      ),
    );
  await draw();
  await settle();
  const wrap = host.querySelector("[data-slot='table-grid']");
  const cellFor = (col) => {
    const cell = document.createElement("div");
    cell.setAttribute("data-grid-row", "r-1");
    cell.setAttribute("data-grid-col", col);
    cell.tabIndex = 0;
    wrap.append(cell);
    return cell;
  };
  return {
    picks,
    named,
    cellFor,
    draw,
    unmount: async () => {
      await act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}

test("a reader never gets a picker; an editor's Enter, typing or double-click opens it on a choice or person cell", async () => {
  const reader = await mountGrid({ canEdit: false });
  try {
    const cell = reader.cellFor("status");
    await press(cell, "Enter");
    await press(cell, "B");
    await act(async () =>
      cell.dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true })),
    );
    assert.equal(combobox(), null, "no picker for a reader");
  } finally {
    await reader.unmount();
  }
  const editor = await mountGrid({ canEdit: true });
  try {
    const cell = editor.cellFor("status");
    const opened = await press(cell, "B");
    assert.ok(
      opened.defaultPrevented,
      "the library's text editor never sees it",
    );
    assert.ok(combobox(), "typing opens the picker");
    assert.equal(combobox().value, "B", "the key seeds the filter");
    await press(combobox(), "Escape");
    await settle();
    assert.equal(combobox(), null);
    await act(async () =>
      cell.dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true })),
    );
    assert.ok(combobox(), "a double-click opens it");
    assert.equal(combobox().value, "");
    await press(combobox(), "Escape");
    await settle();
    const text = editor.cellFor("name");
    await press(text, "x");
    assert.equal(combobox(), null, "a text cell keeps the grid's own editor");
  } finally {
    await editor.unmount();
  }
});

test("a pick in the grid is one write through the grid's write path, and focus goes back to the cell", async () => {
  const g = await mountGrid({ canEdit: true });
  try {
    const cell = g.cellFor("status");
    await press(cell, "b");
    await press(combobox(), "Enter");
    await settle();
    assert.deepEqual(g.picks, [["r-1", "status", "Blocked"]]);
    assert.equal(combobox(), null);
    assert.equal(document.activeElement, cell, "focus is back on the cell");
    await press(cell, "F2");
    await press(combobox(), "Escape");
    await settle();
    assert.equal(g.picks.length, 1, "Escape changes nothing");
    assert.equal(document.activeElement, cell);
  } finally {
    await g.unmount();
  }
});

test("Tab takes the highlighted choice and moves to the next cell with the grid's own arrow", async () => {
  const g = await mountGrid({ canEdit: true });
  try {
    const cell = g.cellFor("status");
    const keys = [];
    cell.addEventListener("keydown", (event) => keys.push(event.key));
    await press(cell, "d");
    await type("do");
    keys.length = 0;
    await press(combobox(), "Tab");
    await settle();
    assert.deepEqual(g.picks, [["r-1", "status", "Done"]]);
    assert.deepEqual(keys, ["ArrowRight"]);
  } finally {
    await g.unmount();
  }
});

test("a picked person is stored by id and named to the page at once", async () => {
  const g = await mountGrid({ canEdit: true, found: [BEN] });
  try {
    const cell = g.cellFor("owner");
    await press(cell, "b");
    await type("be");
    await settle(PAUSE);
    await press(combobox(), "Enter");
    await settle();
    assert.deepEqual(g.picks, [["r-1", "owner", BEN.id]]);
    assert.deepEqual(g.named, [BEN], "the name joins the page's map");
  } finally {
    await g.unmount();
  }
});

/** Where a cell is drawn: the test page lays nothing out, so a scroll's effect is set by hand. */
function placeAt(cell, top) {
  cell.getBoundingClientRect = () =>
    /** @type {DOMRect} */ ({
      top,
      left: 40,
      right: 140,
      bottom: top + 32,
      width: 100,
      height: 32,
      x: 40,
      y: top,
    });
}

test("the grid body scrolling under an open picker closes it without a change, and focus goes back to the cell", async () => {
  const g = await mountGrid({ canEdit: true });
  try {
    const cell = g.cellFor("status");
    placeAt(cell, 400);
    await press(cell, "b");
    assert.ok(combobox());
    // The body scrolls: the cell moves up. Scroll does not bubble: the grid listens in the
    // capture phase, as for its body's scroller.
    placeAt(cell, 300);
    await act(async () => cell.dispatchEvent(new window.Event("scroll")));
    await settle();
    assert.equal(combobox(), null, "the picker closed");
    assert.deepEqual(g.picks, [], "nothing was written");
    assert.equal(document.activeElement, cell);
  } finally {
    await g.unmount();
  }
});

test("a scroll that leaves the cell where it was keeps the picker open (the late event of the scroll that brought the cell into view)", async () => {
  const g = await mountGrid({ canEdit: true });
  try {
    const cell = g.cellFor("owner");
    // A click on a cell half out of view scrolls it in at once; the browser sends that scroll's
    // event on the next frame, after Enter has opened the picker over the cell's new place.
    placeAt(cell, 360);
    await press(cell, "Enter");
    assert.ok(combobox(), "Enter opens the picker");
    await act(async () => cell.dispatchEvent(new window.Event("scroll")));
    await settle();
    assert.ok(combobox(), "the picker stays open: its cell did not move");
    // A later scroll that does move the cell still closes it.
    placeAt(cell, 200);
    await act(async () => cell.dispatchEvent(new window.Event("scroll")));
    await settle();
    assert.equal(
      combobox(),
      null,
      "a scroll that moves the cell closes the picker",
    );
    assert.deepEqual(g.picks, [], "nothing was written");
  } finally {
    await g.unmount();
  }
});

/**
 * A filled cell, opened with Enter, then Enter, Enter: the first closes the picker without a
 * change (nothing typed, nothing highlighted), the second opens it again, and the third closes
 * it again. No write is sent and focus is back on the cell.
 */
async function enterEnterKeeps(columnKey) {
  const g = await mountGrid({ canEdit: true });
  try {
    await g.draw([
      {
        id: "r-1",
        version: 1,
        cells: { name: "A", status: "Done", owner: ANN.id },
      },
    ]);
    await settle();
    const cell = g.cellFor(columnKey);
    await press(cell, "Enter");
    assert.ok(combobox(), "Enter opens the picker");
    assert.equal(combobox().value, "");
    assert.ok(optionTexts().includes("Clear"), "a filled cell offers Clear");
    const closing = await press(combobox(), "Enter");
    assert.ok(closing.defaultPrevented);
    await settle();
    assert.equal(
      combobox(),
      null,
      "Enter with nothing typed closes the picker",
    );
    assert.equal(document.activeElement, cell, "focus is back on the cell");
    await press(cell, "Enter");
    assert.ok(combobox(), "Enter opens it again");
    await press(combobox(), "Enter");
    await settle();
    assert.equal(combobox(), null);
    assert.deepEqual(g.picks, [], "no write: the cell keeps its value");
  } finally {
    await g.unmount();
  }
}

test("Enter, Enter on a filled person cell closes the picker and keeps the person; no write is sent", async () => {
  await enterEnterKeeps("owner");
});

test("Enter, Enter on a filled choice cell closes the picker and keeps the choice; no write is sent", async () => {
  await enterEnterKeeps("status");
});

test("a picker whose row leaves the page is gone, and does not come back with the row", async () => {
  const g = await mountGrid({ canEdit: true });
  try {
    const cell = g.cellFor("status");
    await press(cell, "b");
    assert.ok(combobox());
    await g.draw([]);
    await settle();
    assert.equal(combobox(), null, "no picker without its row");
    await g.draw();
    await settle();
    assert.equal(
      combobox(),
      null,
      "the old picker stays closed when the row is back",
    );
    assert.deepEqual(g.picks, []);
  } finally {
    await g.unmount();
  }
});

test("a person group heading shows the page's name, or Unknown person, never the id", async () => {
  const vs = await load("src/managed/tables/table-view-state.ts");
  const rows = [
    { cells: { owner: ANN.id, status: "Open" } },
    { cells: { owner: BEN.id, status: "Open" } },
    { cells: { owner: null, status: "Done" } },
  ];
  const words = { none: (c) => `No ${c}`, heading: (name) => name };
  const people = vs.buildHeadings(
    rows,
    "owner",
    "Owner",
    words,
    undefined,
    grid.groupNameOf(OWNER, personName),
  );
  assert.equal(people.get(ANN.id), "Ann Example");
  assert.equal(people.get(BEN.id), "Unknown person");
  assert.equal(people.get(null), "No Owner");
  for (const text of people.values())
    assert.doesNotMatch(text, new RegExp(`${ANN.id}|${BEN.id}`));
  // Without the page's names (an older server), still no id: two unknown people are told apart
  // as namesakes are, by a short tag ("Unknown person · 1111"), since the grid keys a group by
  // its heading text.
  const nameless = vs.buildHeadings(
    [rows[0]],
    "owner",
    "Owner",
    words,
    undefined,
    grid.groupNameOf(OWNER, undefined),
  );
  assert.equal(nameless.get(ANN.id), "Unknown person");
  // A choice column keeps its values.
  assert.equal(grid.groupNameOf(STATUS, personName), undefined);
});

// --- The choice picker ----------------------------------------------------------------------------

test("a choice picker lists the choices that hold the text, any case, in the column's order; Enter takes the first", async () => {
  const p = await mountPicker({ column: STATUS, seed: "O" });
  try {
    await type("OP");
    assert.deepEqual(optionTexts(), ["Open", "Reopened"]);
    assert.equal(status(), "2 choices");
    await press(combobox(), "Enter");
    assert.deepEqual(p.outcomes, [
      { picked: true, value: "Open", person: null, move: 0, refocus: true },
    ]);
  } finally {
    await p.unmount();
  }
});

test("a choice picker lists at most 60 choices", async () => {
  const many = Array.from({ length: 70 }, (_, i) => `Item ${i + 1}`);
  const p = await mountPicker({
    column: { ...STATUS, options: many },
    seed: "",
  });
  try {
    assert.equal(options().length, 60);
    assert.equal(optionTexts()[0], "Item 1");
  } finally {
    await p.unmount();
  }
});

test("Clear ends the list when the cell holds a value and nothing is typed; nothing is highlighted before an arrow; the current value is checked; arrows do not wrap; an arrow to Clear and Enter empties the cell", async () => {
  const p = await mountPicker({ column: STATUS, value: "Done", seed: "" });
  try {
    assert.deepEqual(optionTexts(), [
      "Open",
      "Blocked",
      "Done",
      "Reopened",
      "Clear",
    ]);
    assert.ok(
      options().every((o) => o.getAttribute("aria-selected") === "false"),
      "nothing typed, nothing highlighted",
    );
    const done = options()[2];
    assert.ok(
      done.querySelector("svg.lucide-check"),
      "the current value has the check",
    );
    assert.equal(options()[0].querySelector("svg.lucide-check"), null);
    await press(combobox(), "ArrowUp");
    assert.ok(
      options().every((o) => o.getAttribute("aria-selected") === "false"),
    );
    await press(combobox(), "ArrowDown");
    assert.equal(
      options()[0].getAttribute("aria-selected"),
      "true",
      "an arrow reaches the first",
    );
    for (let i = 0; i < 3; i++) await press(combobox(), "ArrowUp");
    assert.equal(
      options()[0].getAttribute("aria-selected"),
      "true",
      "stops on the first",
    );
    for (let i = 0; i < 9; i++) await press(combobox(), "ArrowDown");
    assert.equal(
      options().at(-1).getAttribute("aria-selected"),
      "true",
      "stops on Clear",
    );
    await press(combobox(), "Enter");
    assert.equal(p.outcomes[0].picked, true);
    assert.equal(p.outcomes[0].value, null, "Clear empties the cell");
  } finally {
    await p.unmount();
  }
  const empty = await mountPicker({ column: STATUS, value: null, seed: "" });
  try {
    assert.ok(!optionTexts().includes("Clear"), "no Clear on an empty cell");
  } finally {
    await empty.unmount();
  }
});

test("every keystroke takes the highlight back to the first entry", async () => {
  const p = await mountPicker({ column: STATUS, value: null, seed: "" });
  try {
    for (let i = 0; i < 3; i++) await press(combobox(), "ArrowDown");
    assert.equal(options()[2].getAttribute("aria-selected"), "true");
    await type("o");
    assert.deepEqual(optionTexts(), ["Open", "Blocked", "Done", "Reopened"]);
    assert.equal(options()[0].getAttribute("aria-selected"), "true");
  } finally {
    await p.unmount();
  }
});

test("Tab with text typed takes the highlighted choice and moves; with nothing typed it moves without a change", async () => {
  const typed = await mountPicker({ column: STATUS, value: "Open", seed: "b" });
  try {
    await press(combobox(), "Tab");
    assert.deepEqual(
      typed.outcomes.map((o) => [o.picked, o.value, o.move]),
      [[true, "Blocked", 1]],
    );
  } finally {
    await typed.unmount();
  }
  const blank = await mountPicker({ column: STATUS, value: "Open", seed: "" });
  try {
    await press(combobox(), "Tab");
    assert.deepEqual(
      blank.outcomes.map((o) => [o.picked, o.move]),
      [[false, 1]],
    );
  } finally {
    await blank.unmount();
  }
});

test("a word that is no choice is stored as typed, and the cell is marked; there is no Add", async () => {
  const p = await mountPicker({ column: STATUS, seed: "U" });
  try {
    await type("Urgent");
    assert.deepEqual(optionTexts(), []);
    assert.equal(status(), "No match");
    assert.doesNotMatch(
      document.querySelector("[data-slot='table-cell-picker']").textContent,
      /\bAdd\b/,
    );
    await press(combobox(), "Enter");
    assert.equal(p.outcomes[0].picked, true);
    assert.equal(p.outcomes[0].value, "Urgent");
    assert.equal(
      paste.cellFits(STATUS, "Urgent"),
      false,
      "so the cell is marked",
    );
  } finally {
    await p.unmount();
  }
});

test("Escape closes a picker without a change; Shift+Tab with nothing typed moves back without one", async () => {
  const p = await mountPicker({ column: STATUS, value: "Open", seed: "B" });
  try {
    await press(combobox(), "Escape");
    assert.equal(p.outcomes.length, 1);
    assert.equal(p.outcomes[0].picked, false);
    assert.equal(p.outcomes[0].move, 0);
    assert.equal(p.outcomes[0].refocus, true);
  } finally {
    await p.unmount();
  }
  const back = await mountPicker({ column: STATUS, value: null, seed: "" });
  try {
    await press(combobox(), "Tab", { shiftKey: true });
    assert.deepEqual(
      back.outcomes.map((o) => [o.picked, o.move]),
      [[false, -1]],
    );
  } finally {
    await back.unmount();
  }
});

test("the picker is a combobox over a listbox, with a polite status", async () => {
  const p = await mountPicker({ column: STATUS, seed: "" });
  try {
    const input = combobox();
    const list = listbox();
    assert.equal(input.getAttribute("aria-expanded"), "true");
    assert.equal(input.getAttribute("aria-autocomplete"), "list");
    assert.equal(input.getAttribute("aria-controls"), list.id);
    assert.equal(input.getAttribute("aria-label"), "Status");
    assert.equal(input.getAttribute("placeholder"), "Find");
    const selected = () =>
      options().find((o) => o.getAttribute("aria-selected") === "true");
    assert.equal(selected(), undefined, "nothing typed, nothing highlighted");
    assert.equal(input.hasAttribute("aria-activedescendant"), false);
    await press(input, "ArrowDown");
    assert.equal(input.getAttribute("aria-activedescendant"), selected().id);
    assert.equal(selected().textContent.trim(), "Open");
    await press(input, "ArrowDown");
    assert.equal(selected().textContent.trim(), "Blocked");
    assert.equal(input.getAttribute("aria-activedescendant"), selected().id);
    assert.ok(options().every((o) => o.hasAttribute("aria-selected")));
    const live = document.querySelector(
      "[data-slot='table-cell-picker-status']",
    );
    assert.equal(live.getAttribute("role"), "status");
    assert.equal(live.getAttribute("aria-live"), "polite");
    assert.equal(input.getAttribute("aria-describedby"), live.id);
    await type("zzz");
    assert.equal(input.getAttribute("aria-expanded"), "false");
    assert.equal(input.hasAttribute("aria-activedescendant"), false);
  } finally {
    await p.unmount();
  }
});

// --- The person picker ----------------------------------------------------------------------------

test("a person picker sends nothing under 2 letters and says what it needs", async () => {
  const s = searcher(async () => [ANN]);
  const p = await mountPicker({ column: OWNER, seed: "a", search: s.search });
  try {
    assert.equal(combobox().getAttribute("placeholder"), "Find a person");
    await settle(PAUSE);
    assert.equal(s.calls.length, 0);
    assert.equal(status(), "Type 2 letters to search");
    await press(combobox(), "Enter");
    assert.equal(p.outcomes.length, 0, "nothing to take, nothing stored");
  } finally {
    await p.unmount();
  }
});

test("a person search waits for the pause, sends one request, and a new letter cancels the older one", async () => {
  const s = searcher(() => new Promise(() => {}));
  const p = await mountPicker({ column: OWNER, seed: "a", search: s.search });
  try {
    await type("an");
    await settle(100);
    await type("ann");
    assert.equal(s.calls.length, 0, "nothing before the pause");
    await settle(PAUSE);
    assert.deepEqual(
      s.calls.map((c) => c.q),
      ["ann"],
      "one request for the last text",
    );
    assert.equal(status(), "Searching");
    assert.equal(listbox().getAttribute("aria-busy"), "true");
    await type("anne");
    assert.equal(
      s.calls[0].signal.aborted,
      true,
      "the older request is cancelled",
    );
    await settle(PAUSE);
    assert.deepEqual(
      s.calls.map((c) => c.q),
      ["ann", "anne"],
    );
  } finally {
    await p.unmount();
  }
});

test("found people show the name with the sign-in address under it; Enter stores the id and hands the person over", async () => {
  const s = searcher(async () => [ANN, BEN]);
  const p = await mountPicker({ column: OWNER, seed: "e", search: s.search });
  try {
    await type("ex");
    await settle(PAUSE);
    assert.equal(listbox().hasAttribute("aria-busy"), false);
    assert.equal(status(), "2 people");
    assert.equal(options().length, 2);
    assert.match(options()[0].textContent, /Ann Example/);
    assert.match(options()[0].textContent, /ann@example\.test/);
    await press(combobox(), "ArrowDown");
    await press(combobox(), "Enter");
    assert.equal(p.outcomes.length, 1);
    assert.equal(p.outcomes[0].picked, true);
    assert.equal(p.outcomes[0].value, BEN.id);
    assert.deepEqual(p.outcomes[0].person, BEN);
  } finally {
    await p.unmount();
  }
});

test("a person cell draws the one people picker", async () => {
  const s = searcher(async () => [ANN]);
  const p = await mountPicker({ column: OWNER, seed: "", search: s.search });
  try {
    const field = document.querySelector("[data-slot='people-picker']");
    assert.ok(field, "the shared field, not a second picker");
    assert.ok(field.contains(combobox()));
    assert.equal(
      combobox().getAttribute("data-slot"),
      "table-cell-picker-input",
    );
  } finally {
    await p.unmount();
  }
});

test("a filled person cell: Clear ends the list with nothing typed, unhighlighted, and an arrow to it and Enter empties the cell; the person held is checked; Tab takes and moves", async () => {
  const s = searcher(async () => [ANN, BEN]);
  const clear = await mountPicker({
    column: OWNER,
    value: ANN.id,
    seed: "",
    search: s.search,
  });
  try {
    assert.deepEqual(optionTexts(), ["Clear"]);
    assert.equal(
      options()[0].getAttribute("aria-selected"),
      "false",
      "nothing typed, nothing highlighted",
    );
    assert.equal(combobox().hasAttribute("aria-activedescendant"), false);
    await press(combobox(), "ArrowDown");
    assert.equal(
      options()[0].getAttribute("aria-selected"),
      "true",
      "the arrow reaches Clear",
    );
    await press(combobox(), "Enter");
    assert.deepEqual(
      clear.outcomes.map((o) => [o.picked, o.value]),
      [[true, null]],
    );
  } finally {
    await clear.unmount();
  }
  const held = await mountPicker({
    column: OWNER,
    value: ANN.id,
    seed: "e",
    search: s.search,
  });
  try {
    await type("ex");
    await settle(PAUSE);
    assert.ok(!optionTexts().includes("Clear"), "no Clear once text is typed");
    assert.ok(
      options()[0].querySelector("svg.lucide-check"),
      "Ann is held now",
    );
    assert.equal(options()[1].querySelector("svg.lucide-check"), null);
    assert.equal(
      options()[0].getAttribute("aria-selected"),
      "true",
      "the first entry",
    );
    await press(combobox(), "ArrowDown");
    await press(combobox(), "Tab");
    assert.deepEqual(
      held.outcomes.map((o) => [o.picked, o.value, o.move]),
      [[true, BEN.id, 1]],
    );
  } finally {
    await held.unmount();
  }
  const blank = await mountPicker({
    column: OWNER,
    value: ANN.id,
    seed: "",
    search: s.search,
  });
  try {
    await press(combobox(), "Tab", { shiftKey: true });
    assert.deepEqual(
      blank.outcomes.map((o) => [o.picked, o.move]),
      [[false, -1]],
    );
  } finally {
    await blank.unmount();
  }
});

/** A refused or empty search keeps the text, says why, and stores nothing on Enter. */
async function refusal(answer, words) {
  const s = searcher(answer);
  const p = await mountPicker({ column: OWNER, seed: "a", search: s.search });
  try {
    await type("an");
    await settle(PAUSE);
    assert.equal(status(), words);
    assert.equal(combobox().value, "an", "the typed text is kept");
    await press(combobox(), "Enter");
    assert.equal(p.outcomes.length, 0, "nothing is stored");
    return s;
  } finally {
    await p.unmount();
  }
}

test("an empty search says No one found", async () => {
  await refusal(async () => [], "No one found");
});

test("a search the limiter refuses says to try again in a moment", async () => {
  await refusal(async () => {
    throw new client.TableApiError(429, "rate-limited", "Too many", null);
  }, "Too many searches. Try again in a moment.");
});

test("a failed search says search is not available", async () => {
  await refusal(async () => {
    throw new Error("network");
  }, "Search is not available right now");
});

test("offline, no search is sent and it says search is not available", async () => {
  const own = Object.getOwnPropertyDescriptor(globalThis.navigator, "onLine");
  Object.defineProperty(globalThis.navigator, "onLine", {
    configurable: true,
    get: () => false,
  });
  try {
    const s = await refusal(
      async () => [ANN],
      "Search is not available right now",
    );
    assert.equal(s.calls.length, 0);
  } finally {
    if (own) Object.defineProperty(globalThis.navigator, "onLine", own);
    else delete globalThis.navigator.onLine;
  }
});

// --- The one people picker's props for a cell ------------------------------------------------------

const shared = await load("src/managed/people-picker.tsx");

/** The shared field on its own, focused; `extra` sets the cell's props. */
async function mountShared(extra = {}) {
  const picks = [];
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () =>
    reactRoot.render(
      h(shared.PeoplePicker, {
        label: "Owner",
        value: "an",
        onValueChange() {},
        options: [
          {
            key: ANN.id,
            subjectId: ANN.id,
            name: ANN.displayName,
            detail: ANN.email,
          },
          {
            key: BEN.id,
            subjectId: BEN.id,
            name: BEN.displayName,
            detail: BEN.email,
          },
        ],
        listLabel: "People",
        status: "2 people",
        onPick: (key) => picks.push(key),
        ...extra,
      }),
    ),
  );
  await act(async () => combobox().focus());
  return {
    picks,
    host,
    unmount: async () => {
      await act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}

test("the people picker's cell props are off by default: no busy mark, no Clear, no check, Tab leaves the field, the list is a panel", async () => {
  const p = await mountShared();
  try {
    assert.equal(listbox().hasAttribute("aria-busy"), false);
    assert.ok(!optionTexts().includes("Clear"));
    assert.equal(
      p.host.querySelector("[role='option'] svg.lucide-check"),
      null,
    );
    const tab = await press(combobox(), "Tab");
    assert.equal(tab.defaultPrevented, false, "Tab moves focus as before");
    assert.match(listbox().className, /absolute/);
  } finally {
    await p.unmount();
  }
});

test("the people picker's cell props: busy, a last Clear row, the held person's check, Tab hands over the highlighted row, an inline list", async () => {
  const tabs = [];
  let cleared = 0;
  const p = await mountShared({
    busy: true,
    clearLabel: "Clear",
    onClear: () => cleared++,
    currentKey: BEN.id,
    onTab: (direction, key) => tabs.push([direction, key]),
    inlineList: true,
  });
  try {
    assert.equal(listbox().getAttribute("aria-busy"), "true");
    assert.doesNotMatch(listbox().className, /absolute/);
    assert.equal(optionTexts().at(-1), "Clear", "Clear is the last row");
    assert.equal(options()[0].querySelector("svg.lucide-check"), null);
    assert.ok(options()[1].querySelector("svg.lucide-check"));
    const tab = await press(combobox(), "Tab");
    assert.ok(tab.defaultPrevented);
    await press(combobox(), "ArrowDown");
    await press(combobox(), "Tab", { shiftKey: true });
    assert.deepEqual(tabs, [
      [1, ANN.id],
      [-1, BEN.id],
    ]);
    await press(combobox(), "ArrowDown");
    assert.equal(options().at(-1).getAttribute("aria-selected"), "true");
    await press(combobox(), "ArrowDown");
    assert.equal(
      options().at(-1).getAttribute("aria-selected"),
      "true",
      "no wrap",
    );
    await press(combobox(), "Enter");
    assert.equal(cleared, 1);
    assert.deepEqual(p.picks, [], "Clear is not a person");
  } finally {
    await p.unmount();
  }
});

test("the people picker's onEmptyEnter: an empty field highlights nothing and Enter calls it until an arrow moves; unset, the first row is highlighted as before", async () => {
  const before = await mountShared({ value: "" });
  try {
    assert.equal(
      options()[0].getAttribute("aria-selected"),
      "true",
      "unset: as every other place",
    );
  } finally {
    await before.unmount();
  }
  let emptyEnters = 0;
  const p = await mountShared({
    value: "",
    onEmptyEnter: () => (emptyEnters += 1),
  });
  try {
    assert.ok(
      options().every((o) => o.getAttribute("aria-selected") === "false"),
    );
    assert.equal(combobox().hasAttribute("aria-activedescendant"), false);
    const enter = await press(combobox(), "Enter");
    assert.ok(
      enter.defaultPrevented,
      "the field handles it on the combobox itself",
    );
    assert.equal(emptyEnters, 1, "the caller is told");
    assert.deepEqual(p.picks, []);
    await press(combobox(), "ArrowDown");
    assert.equal(options()[0].getAttribute("aria-selected"), "true");
    await press(combobox(), "Enter");
    assert.deepEqual(p.picks, [ANN.id]);
    assert.equal(emptyEnters, 1, "a highlighted row is taken, not handed back");
  } finally {
    await p.unmount();
  }
});

// ---- DG-585: the choice picker's "Add" ----

const choiceAdd = await load("src/managed/tables/table-choice-add.ts");
const { ManagedApiError } = await load("src/managed/client.ts");

const ADD_YAML = `# the table
columns:
  - key: status
    label: Status
    type: choice
    options: [Open, Blocked] # kept
  - key: cost
    label: Cost
    type: number
`;

function addDeps(yaml) {
  const saves = [];
  let loaded = {
    document: { id: "t-1", kind: "table", headRevisionId: "rev-1" },
    etag: '"e1"',
    head: { id: "rev-1", yaml },
  };
  let refuse = null;
  const editing = {
    settle: async () => null,
    store: { get: () => ({ documentId: "t-1", loaded }) },
    reviewBase: () => undefined,
    open: (next) => {
      loaded = next;
    },
  };
  const api = {
    saveRevision: async (id, input, etag) => {
      if (refuse) throw refuse;
      saves.push({ id, input, etag });
      return { value: { id: "rev-2", yaml: input.yaml }, etag: '"e2"' };
    },
  };
  return {
    saves,
    refuseWith: (e) => {
      refuse = e;
    },
    deps: { client: () => api, editing: () => editing },
  };
}

test("Add is listed last for a word that is no option, only when the picker may add, and never for a word matching an option in another case", () => {
  const withAdd = (text) =>
    picker.pickerEntries(STATUS, text, null, [], true).map((e) => e.kind);
  // Fails without the change: no "add" kind exists.
  assert.deepEqual(withAdd("zzz"), ["add"]);
  // "open" is an option, so no Add; the list matches inside words, so Open
  // and Reopened both show (the choice picker test above pins that).
  assert.deepEqual(withAdd("open"), ["choice", "choice"]);
  assert.ok(
    !withAdd("OPEN").includes("add"),
    "a match in another case gets no Add",
  );
  assert.ok(!withAdd("").includes("add"), "nothing typed, no Add");
  assert.ok(!withAdd("   ").includes("add"));
  // Without the callback: today's behaviour.
  assert.deepEqual(
    picker.pickerEntries(STATUS, "zzz", null, [], false).map((e) => e.kind),
    [],
  );
  assert.deepEqual(picker.pickerEntries(STATUS, "Rea", null, [], true).at(-1), {
    kind: "add",
    word: "Rea",
  });
});

test("the helper adds the option at the end and keeps comments and other columns", () => {
  const out = choiceAdd.addChoiceToText(ADD_YAML, "status", "Later");
  assert.match(out, /# the table/);
  assert.match(out, /# kept/);
  assert.match(out, /key: cost/);
  assert.match(out, /Open, Blocked, Later|- Later/);
  assert.equal(choiceAdd.addChoiceToText(ADD_YAML, "nope", "x"), null);
  assert.equal(choiceAdd.addChoiceToText(ADD_YAML, "cost", "x"), null);
});

test("a saved Add sets the cell to the word once; a refused save sets no cell and says why", async () => {
  const set = [];
  const said = [];
  const notify = { done: () => {}, failed: (m) => said.push(m) };
  const ok = addDeps(ADD_YAML);
  await choiceAdd.addChoice(
    "t-1",
    STATUS,
    "Later",
    "row-1",
    (...a) => set.push(a),
    ok.deps,
    notify,
  );
  assert.equal(ok.saves.length, 1);
  assert.equal(
    ok.saves[0].input.summary,
    labels.CHOICE_ADD_LABELS.summary("Later", "Status"),
  );
  assert.deepEqual(set, [["row-1", "status", "Later"]]);

  const refused = addDeps(ADD_YAML);
  refused.refuseWith(new Error("The table changed since you opened it"));
  await choiceAdd.addChoice(
    "t-1",
    STATUS,
    "Later",
    "row-1",
    (...a) => set.push(a),
    refused.deps,
    notify,
  );
  // Fails if the cell is set before or despite the refusal: set would hold a second entry.
  assert.equal(set.length, 1);
  assert.equal(said.length, 1);
  assert.match(said[0], /changed since/);

  // A table changed since (409 conflict) says it in the words of every definition change, not the
  // generic "changed while you were working": fails with managedErrorMessage in addChoice.
  const conflict = addDeps(ADD_YAML);
  conflict.refuseWith(new ManagedApiError(409, "conflict", "conflict", null));
  await choiceAdd.addChoice(
    "t-1",
    STATUS,
    "Later",
    "row-1",
    (...a) => set.push(a),
    conflict.deps,
    notify,
  );
  assert.equal(set.length, 1);
  assert.equal(said.length, 2);
  assert.equal(said[1], labels.INTERNAL_LABELS.changedSince);
});
