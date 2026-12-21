/**
 * DG-585 (Views slice): saved views. "Save for everyone" (V1 to V3): the person's filter, sort,
 * group and hidden columns become the view's, through the one define path (`defineTable` from
 * `src/spec/table-define.mjs`, the code the MCP `table define` verb runs), saved as a new revision
 * with the editor's save; row height alone never offers it; a reader gets no Save; "is not empty",
 * which the table format cannot hold, is refused with its reason. New view, rename and delete (V4 to
 * V8): a new table or board view copies the look under a unique name and opens its name field;
 * a board needs a choice or person column; at most 50 views; a name is 1 to 200 characters; the
 * last view stays; Undo of a delete puts the view back with its id and definition.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/table-views.test.mjs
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
const client = await load("src/managed/tables/table-client.ts");
const vs = await load("src/managed/tables/table-view-state.ts");
const save = await load("src/managed/tables/table-view-save.ts");
const view = await load("src/managed/tables/table-asset-view.tsx");
const tabs = await load("src/managed/tables/table-tabs.tsx");

const BLOCK = `# Orders we track
title: Orders
columns:
  - { key: name, label: Order, type: text }
  - { key: status, label: Status, type: choice, options: [Open, Done] }
  - { key: days, label: Days, type: number }
views:
  # the one everyone starts from
  - id: all
    name: All orders
    kind: grid
`;
const COLUMNS = client.readTableDefinition(BLOCK).columns;
const SAVED = vs.savedViewState(
  client.readTableDefinition(BLOCK).views[0],
  COLUMNS,
);

// --- What a save writes ----------------------------------------------------------------------

test("row height alone never differs; filter, sort, group and hidden columns each do; a half-typed condition does not", () => {
  assert.equal(vs.shapeDiffers({ ...SAVED, rowHeight: 56 }, SAVED), false);
  assert.equal(
    vs.shapeDiffers(
      { ...SAVED, filters: [{ key: "status", op: "is", value: "Open" }] },
      SAVED,
    ),
    true,
  );
  assert.equal(
    vs.shapeDiffers({ ...SAVED, sort: { key: "days", desc: true } }, SAVED),
    true,
  );
  assert.equal(vs.shapeDiffers({ ...SAVED, group: "status" }, SAVED), true);
  assert.equal(vs.shapeDiffers({ ...SAVED, hidden: ["days"] }, SAVED), true);
  assert.equal(
    vs.shapeDiffers(
      { ...SAVED, filters: [{ key: "name", op: "has", value: "" }] },
      SAVED,
    ),
    false,
    "a condition with nothing typed is never saved",
  );
});

test("the save sets the four parts of the view, an empty part taken off, never row height", () => {
  const ops = save.saveLookOperations("all", {
    filters: [
      { key: "status", op: "is", value: "Open" },
      { key: "name", op: "empty", value: "" },
      { key: "name", op: "has", value: "" },
    ],
    sort: { key: "days", desc: true },
    group: null,
    hidden: [],
    rowHeight: 56,
  });
  assert.deepEqual(ops, [
    {
      op: "setView",
      id: "all",
      set: {
        filters: [
          { key: "status", op: "is", value: "Open" },
          { key: "name", op: "empty" },
        ],
        sort: { key: "days", desc: true },
        group: null,
        hidden: null,
      },
    },
  ]);
});

test('"is not empty" is refused with its reason: the table format cannot hold it', () => {
  assert.throws(
    () =>
      save.saveLookOperations("all", {
        ...SAVED,
        filters: [{ key: "name", op: "notEmpty", value: "" }],
      }),
    (error) =>
      error instanceof save.ViewSaveRefused &&
      save.viewSaveMessage(error) === labels.VIEW_LABELS.notEmptyNotSaved,
  );
  assert.equal(
    labels.VIEW_LABELS.notEmptyNotSaved,
    "“Is not empty” cannot be saved in a view. Take that condition off first.",
  );
});

function stubDeps(head, { unsaved = null, documentId = "t-1" } = {}) {
  const calls = { saves: [], opened: [] };
  const loaded = {
    document: { id: "t-1", kind: "table", headRevisionId: head.id },
    etag: '"e1"',
    head,
  };
  const editing = {
    settle: async () => unsaved,
    store: { get: () => ({ documentId, loaded }) },
    reviewBase: () => undefined,
    open: (next) => calls.opened.push(next),
  };
  const api = {
    saveRevision: async (id, input, etag) => {
      calls.saves.push({ id, input, etag });
      return { value: { id: "rev-2", yaml: input.yaml }, etag: '"e2"' };
    },
  };
  return { calls, deps: { client: () => api, editing: () => editing } };
}

test("Save for everyone writes the view through defineTable as a new revision on the held head, comments kept, and opens it", async () => {
  const { calls, deps } = stubDeps({ id: "rev-1", yaml: BLOCK });
  const look = {
    ...SAVED,
    filters: [{ key: "status", op: "is", value: "Open" }],
    sort: { key: "days", desc: true },
    hidden: ["days"],
  };
  await save.saveDefinition(
    "t-1",
    save.saveLookOperations("all", look),
    labels.VIEW_LABELS.summarySaved("All orders"),
    deps,
  );
  assert.equal(calls.saves.length, 1);
  const [sent] = calls.saves;
  assert.equal(sent.id, "t-1");
  assert.equal(sent.etag, '"e1"');
  assert.equal(sent.input.expectedRevisionId, "rev-1");
  assert.equal(sent.input.summary, "All orders: look saved for everyone");
  assert.match(sent.input.yaml, /# Orders we track/);
  assert.match(sent.input.yaml, /# the one everyone starts from/);
  const read = client.readTableDefinition(sent.input.yaml);
  const all = read.views.find((v) => v.id === "all");
  assert.deepEqual(all.filters, [{ key: "status", op: "is", value: "Open" }]);
  assert.deepEqual(all.sort, { key: "days", desc: true });
  assert.deepEqual(all.hidden, ["days"]);
  assert.deepEqual(
    vs.viewFields(vs.savedViewState(all, read.columns)),
    vs.viewFields(look),
    "the saved view reads back as the look",
  );
  assert.equal(calls.opened.length, 1);
  assert.equal(calls.opened[0].head.id, "rev-2");
  assert.equal(calls.opened[0].document.headRevisionId, "rev-2");
  // Saving the saved view's look again takes the parts off and changes nothing else.
  const again = stubDeps({ id: "rev-2", yaml: sent.input.yaml });
  await save.saveDefinition(
    "t-1",
    save.saveLookOperations("all", SAVED),
    "x",
    again.deps,
  );
  const cleared = again.calls.saves[0].input.yaml;
  const back = client
    .readTableDefinition(cleared)
    .views.find((v) => v.id === "all");
  assert.deepEqual(back.filters, []);
  assert.equal(back.sort, undefined);
  assert.deepEqual(back.hidden, []);
  assert.match(cleared, /# the one everyone starts from/);
});

test("edits that cannot be saved stop it; a look the view already has saves nothing; a refused operation saves nothing", async () => {
  const blocked = stubDeps({ id: "rev-1", yaml: BLOCK }, { unsaved: {} });
  await assert.rejects(
    save.saveDefinition(
      "t-1",
      save.saveLookOperations("all", SAVED),
      "x",
      blocked.deps,
    ),
    (error) => save.viewSaveMessage(error) === labels.VIEW_LABELS.saveFailed,
  );
  assert.equal(blocked.calls.saves.length, 0);
  const same = stubDeps({ id: "rev-1", yaml: BLOCK });
  await save.saveDefinition(
    "t-1",
    save.saveLookOperations("all", SAVED),
    "x",
    same.deps,
  );
  assert.equal(same.calls.saves.length, 0);
  const gone = stubDeps({ id: "rev-1", yaml: BLOCK });
  await assert.rejects(
    save.saveDefinition(
      "t-1",
      save.saveLookOperations("gone", SAVED),
      "x",
      gone.deps,
    ),
    (error) => save.viewSaveMessage(error) === labels.VIEW_LABELS.saveFailed,
  );
  assert.equal(gone.calls.saves.length, 0);
});

test("the words are the item's", () => {
  assert.equal(labels.TABLE_LABELS.saveForEveryone, "Save for everyone");
  assert.equal(
    labels.VIEW_LABELS.savedForEveryone("All orders"),
    "“All orders” now looks like this for everyone",
  );
});

// --- The page ---------------------------------------------------------------------------------

const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });

async function mountWithKept(kept, canEdit) {
  window.localStorage?.clear();
  if (kept)
    window.localStorage.setItem(
      vs.storageKey("t-1", "all"),
      JSON.stringify(kept),
    );
  const original = globalThis.fetch;
  globalThis.fetch = async (path) => {
    const json = (body) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    if (path === "/api/auth/csrf") return json({ token: "t".repeat(40) });
    return json({ rows: [], nextCursor: null, marked: 0 });
  };
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  await act(async () =>
    reactRoot.render(
      h(view.TableAssetView, {
        state: { status: "ready", text: BLOCK },
        tableId: "t-1",
        canEdit,
      }),
    ),
  );
  await settle();
  const saveButton = () =>
    [...host.querySelectorAll("[data-slot='table-only-you'] button")].find(
      (b) => b.textContent.trim() === "Save for everyone",
    );
  return {
    host,
    saveButton,
    unmount: async () => {
      globalThis.fetch = original;
      await act(async () => reactRoot.unmount());
      host.remove();
      window.localStorage?.clear();
    },
  };
}

test("an editor whose look differs sees Only you see this, then Save for everyone, then Back to the saved view", async () => {
  const page = await mountWithKept(
    { ...SAVED, filters: [{ key: "status", op: "is", value: "Open" }] },
    true,
  );
  try {
    const line = page.host.querySelector("[data-slot='table-only-you']");
    assert.ok(line);
    const button = page.saveButton();
    assert.ok(button, "Save for everyone is offered");
    const back = line.querySelector("[aria-label='Back to the saved view']");
    assert.ok(back, "Back to the saved view stays");
    assert.ok(line.textContent.trim().startsWith("Only you see this"));
    assert.ok(
      button.compareDocumentPosition(back) & 4,
      "Save for everyone comes before Back to the saved view",
    );
  } finally {
    await page.unmount();
  }
});

test("row height alone shows Only you see this but offers no Save; a reader gets no Save", async () => {
  // 52 is Tall, one of the row heights the kept look takes (30, 36, 52).
  const tall = await mountWithKept({ ...SAVED, rowHeight: 52 }, true);
  try {
    assert.ok(tall.host.querySelector("[data-slot='table-only-you']"));
    assert.equal(tall.saveButton(), undefined);
  } finally {
    await tall.unmount();
  }
  const reader = await mountWithKept(
    { ...SAVED, filters: [{ key: "status", op: "is", value: "Open" }] },
    false,
  );
  try {
    assert.ok(reader.host.querySelector("[data-slot='table-only-you']"));
    assert.equal(reader.saveButton(), undefined);
  } finally {
    await reader.unmount();
  }
});

// --- New view, rename, delete (V4 to V8) -------------------------------------------------------

const PEOPLE_BLOCK = `title: People
columns:
  - { key: name, label: Name, type: text }
  - { key: owner, label: Owner, type: person }
views:
  - id: all
    name: All
    kind: grid
`;
const TEXT_ONLY = client.readTableDefinition(`title: Notes
columns:
  - { key: name, label: Name, type: text }
views:
  - id: all
    name: All
    kind: grid
`).columns;

test("a new view's name and id are unique; a board groups by the look's choice or person column, else the first choice, else the first person", () => {
  const views = [
    { id: "all", name: "All orders" },
    { id: "view", name: "New view" },
    { id: "view_2", name: "new VIEW 2" },
  ];
  assert.equal(save.uniqueViewName("New view", views), "New view 3");
  assert.equal(save.uniqueViewName("New board", views), "New board");
  assert.equal(save.newViewId("grid", views), "view_3");
  assert.equal(save.newViewId("board", views), "board");
  assert.match(save.newViewId("grid", views), /^[A-Za-z][A-Za-z0-9_]{0,63}$/);
  assert.equal(save.boardGroupFor("status", COLUMNS), "status");
  assert.equal(save.boardGroupFor("days", COLUMNS), "status");
  assert.equal(save.boardGroupFor(null, COLUMNS), "status");
  const people = client.readTableDefinition(PEOPLE_BLOCK).columns;
  assert.equal(save.boardGroupFor(null, people), "owner");
  assert.equal(save.boardGroupFor(null, TEXT_ONLY), null);
  assert.deepEqual(
    save.boardColumns([...COLUMNS, ...people]).map((c) => c.key),
    ["status", "owner"],
  );
});

test("Board is refused without a choice or person column, and every new view at 50 views, each with its reason", () => {
  const one = [{ id: "all", name: "All" }];
  assert.equal(save.newViewRefusal("grid", one, TEXT_ONLY), null);
  assert.equal(
    save.newViewRefusal("board", one, TEXT_ONLY),
    "A board needs a choice or person column.",
  );
  assert.equal(save.newViewRefusal("board", one, COLUMNS), null);
  const fifty = Array.from({ length: 50 }, (_, i) => ({
    id: `v${i}`,
    name: `V${i}`,
  }));
  for (const kind of ["grid", "board"])
    assert.equal(
      save.newViewRefusal(kind, fifty, COLUMNS),
      "A table has at most 50 views.",
    );
  assert.throws(
    () => save.newViewOperations("board", SAVED, one, TEXT_ONLY),
    (error) =>
      save.viewSaveMessage(error) ===
      "A board needs a choice or person column.",
  );
});

test("a new board copies the look, groups by Status and is saved through defineTable as a new revision, comments kept", async () => {
  const views = client.readTableDefinition(BLOCK).views;
  const look = {
    ...SAVED,
    filters: [
      { key: "status", op: "is", value: "Open" },
      { key: "name", op: "notEmpty", value: "" },
    ],
    sort: { key: "days", desc: true },
    hidden: ["days"],
  };
  const made = save.newViewOperations("board", look, views, COLUMNS);
  assert.equal(made.id, "board");
  assert.equal(made.name, "New board");
  const { calls, deps } = stubDeps({ id: "rev-1", yaml: BLOCK });
  const before = await save.saveDefinition(
    "t-1",
    made.operations,
    labels.VIEW_LABELS.summaryAdded(made.name),
    deps,
  );
  assert.equal(before, BLOCK, "the text the change was made on comes back");
  const sent = calls.saves[0].input;
  assert.match(sent.yaml, /# the one everyone starts from/);
  const read = client.readTableDefinition(sent.yaml);
  assert.deepEqual(
    read.views.map((v) => v.id),
    ["all", "board"],
  );
  const board = read.views[1];
  assert.equal(board.kind, "board");
  assert.equal(board.name, "New board");
  assert.equal(board.group, "status");
  assert.deepEqual(board.filters, [{ key: "status", op: "is", value: "Open" }]);
  assert.deepEqual(board.sort, { key: "days", desc: true });
  assert.deepEqual(board.hidden, ["days"]);
  // A second table view next to it is "New view"; a second board "New board 2".
  assert.equal(
    save.newViewOperations("grid", SAVED, read.views, COLUMNS).name,
    "New view",
  );
  assert.equal(
    save.newViewOperations("board", SAVED, read.views, COLUMNS).name,
    "New board 2",
  );
});

test("rename trims and keeps 200 characters; an empty name is refused; the last view cannot be deleted", () => {
  assert.deepEqual(save.renameOperations("all", "  Walk board "), [
    { op: "setView", id: "all", set: { name: "Walk board" } },
  ]);
  assert.equal(
    save.renameOperations("all", "x".repeat(250))[0].set.name.length,
    200,
  );
  assert.throws(
    () => save.renameOperations("all", "   "),
    (error) => save.viewSaveMessage(error) === "A view needs a name.",
  );
  assert.throws(
    () => save.deleteOperations("all", [{ id: "all" }]),
    (error) =>
      save.viewSaveMessage(error) === "The last view cannot be deleted.",
  );
  assert.deepEqual(save.deleteOperations("all", [{ id: "all" }, { id: "b" }]), [
    { op: "removeView", id: "all" },
  ]);
});

test("delete, then Undo: the view comes back with its id and definition", async () => {
  const withBoard = `${BLOCK}  - id: board
    name: Walk board
    kind: board
    group: status
    sort: { key: days, desc: true }
    hidden: [days]
`;
  const views = client.readTableDefinition(withBoard).views;
  const gone = stubDeps({ id: "rev-1", yaml: withBoard });
  const before = await save.saveDefinition(
    "t-1",
    save.deleteOperations("board", views),
    "x",
    gone.deps,
  );
  const after = gone.calls.saves[0].input.yaml;
  assert.deepEqual(
    client.readTableDefinition(after).views.map((v) => v.id),
    ["all"],
  );
  const stored = save.storedView(before, "board");
  assert.deepEqual(stored, {
    id: "board",
    name: "Walk board",
    kind: "board",
    group: "status",
    sort: { key: "days", desc: true },
    hidden: ["days"],
  });
  assert.equal(save.storedView(before, "nothing"), null);
  const back = stubDeps({ id: "rev-2", yaml: after });
  await save.saveDefinition(
    "t-1",
    [{ op: "addView", view: stored }],
    "x",
    back.deps,
  );
  const restored = client
    .readTableDefinition(back.calls.saves[0].input.yaml)
    .views.find((v) => v.id === "board");
  assert.deepEqual(
    restored,
    views.find((v) => v.id === "board"),
  );
  assert.equal(
    labels.VIEW_LABELS.deleted("Walk board"),
    "Deleted the view “Walk board”",
  );
});

// --- The tabs ---------------------------------------------------------------------------------

async function mountTabs(
  editing,
  views = client.readTableDefinition(BLOCK).views,
) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  let selected = views[0].id;
  const picked = [];
  const render = () =>
    reactRoot.render(
      h(tabs.TableTabs, {
        views,
        selected,
        onSelect: (id) => {
          picked.push(id);
          selected = id;
        },
        editing,
      }),
    );
  await act(async () => render());
  return {
    host,
    picked,
    tab: (id) => host.querySelector(`[data-view-tab="${id}"]`),
    field: () => host.querySelector("[data-slot='table-view-name']"),
    unmount: async () => {
      await act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}

const key = (el, k) =>
  act(async () => {
    el.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: k, bubbles: true }),
    );
  });

test("a reader's tabs offer no New view and no name field", async () => {
  const page = await mountTabs(null);
  assert.equal(page.host.querySelector("[data-slot='table-new-view']"), null);
  await key(page.tab("all"), "F2");
  assert.equal(page.field(), null);
  await page.unmount();
});

test("an editor renames a tab with F2 and Enter, Escape keeps the name, double-click opens the field", async () => {
  const renamed = [];
  const page = await mountTabs({
    refusal: () => null,
    onAdd: async () => null,
    onRename: async (v, name) => renamed.push([v.id, name]),
    onDelete() {},
  });
  assert.ok(page.host.querySelector("[data-slot='table-new-view']"));
  await key(page.tab("all"), "F2");
  const field = page.field();
  assert.ok(field, "F2 opens the name field");
  assert.equal(field.getAttribute("aria-label"), "View name");
  assert.equal(field.maxLength, 200);
  await key(field, "Escape");
  assert.equal(page.field(), null);
  assert.deepEqual(renamed, [], "Escape keeps the name");
  await act(async () => {
    page
      .tab("all")
      .dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true }));
  });
  const again = page.field();
  assert.ok(again, "double-click opens the name field");
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    set.call(again, "Walk board");
    again.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await key(again, "Enter");
  assert.deepEqual(renamed, [["all", "Walk board"]]);
  assert.equal(page.field(), null);
  await page.unmount();
});

// --- The tab menus (review F1, F3, nit d) -----------------------------------------------------

const TWO_VIEWS = client.readTableDefinition(`${BLOCK}  - id: board
    name: Lanes
    kind: board
    group: status
`).views;

/** The open menu's entry with these words (menus are drawn in a portal on the body). */
const menuItem = (words) =>
  [...document.querySelectorAll("[role='menuitem']")].find((item) =>
    item.textContent.trim().startsWith(words),
  ) ?? null;

/** Right-click on a tab: the press, then the browser's `contextmenu`. */
const rightClick = (el) =>
  act(async () => {
    el.dispatchEvent(
      new window.MouseEvent("pointerdown", { bubbles: true, button: 2 }),
    );
    el.dispatchEvent(
      new window.MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
      }),
    );
  });
const choose = (item) =>
  act(async () => {
    item.click();
  });

test("the tab menu's Rename keeps the name field open and focused; Shift+F10 opens the same menu; after saving, the focus is on the tab", async () => {
  const renamed = [];
  const page = await mountTabs({
    refusal: () => null,
    onAdd: async () => null,
    onRename: async (v, name) => renamed.push([v.id, name]),
    onDelete() {},
  });
  try {
    await rightClick(page.tab("all"));
    const rename = menuItem("Rename");
    assert.ok(rename, "right-click opens the tab's menu");
    await choose(rename);
    await settle();
    const field = page.field();
    assert.ok(field, "Rename opened the name field");
    await settle();
    assert.ok(page.field(), "the menu, closing, did not close the field");
    assert.equal(
      document.activeElement,
      page.field(),
      "the field keeps the focus",
    );
    assert.deepEqual(renamed, [], "nothing was saved by a lost focus");
    await key(page.field(), "Escape");
    await settle();
    assert.equal(
      document.activeElement,
      page.tab("all"),
      "the focus is back on the tab",
    );

    // Shift+F10 on the tab opens the same menu.
    page.tab("all").focus();
    await act(async () => {
      page.tab("all").dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "F10",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await choose(menuItem("Rename"));
    await settle();
    await settle();
    assert.equal(document.activeElement, page.field());
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      ).set;
      set.call(page.field(), "Walk board");
      page.field().dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    await key(page.field(), "Enter");
    await settle();
    assert.deepEqual(renamed, [["all", "Walk board"]]);
    assert.equal(
      document.activeElement,
      page.tab("all"),
      "after a save the focus is on the tab (nit d)",
    );
  } finally {
    await page.unmount();
  }
});

test("New view's Rename this view keeps the name field open and focused", async () => {
  const page = await mountTabs({
    refusal: () => null,
    onAdd: async () => null,
    onRename: async () => {},
    onDelete() {},
  });
  try {
    const button = page.host.querySelector("[data-slot='table-new-view']");
    await act(async () => {
      button.dispatchEvent(
        new window.MouseEvent("pointerdown", { bubbles: true, button: 0 }),
      );
    });
    const rename = menuItem("Rename this view");
    assert.ok(rename, "New view opens its menu");
    await choose(rename);
    await settle();
    await settle();
    assert.ok(page.field(), "the field stays open");
    assert.equal(document.activeElement, page.field());
  } finally {
    await page.unmount();
  }
});

test("New view, Board: a view saved before the menu has closed keeps its name field open and focused", async () => {
  const renamed = [];
  const page = await mountTabs(
    {
      refusal: () => null,
      // Saved at once: the view is there before the menu's closing gives the focus back.
      onAdd: async () => "board",
      onRename: async (v, name) => renamed.push([v.id, name]),
      onDelete() {},
    },
    TWO_VIEWS,
  );
  try {
    const button = page.host.querySelector("[data-slot='table-new-view']");
    await act(async () => {
      button.dispatchEvent(
        new window.MouseEvent("pointerdown", { bubbles: true, button: 0 }),
      );
    });
    const board = menuItem("Board");
    assert.ok(board, "New view opens its menu");
    await choose(board);
    await settle();
    await settle();
    assert.equal(page.picked[0], "board", "the new view is selected");
    assert.ok(page.field(), "the menu, closing, did not close the field");
    assert.equal(
      document.activeElement,
      page.field(),
      "the field keeps the focus",
    );
    assert.deepEqual(renamed, [], "nothing was saved by a lost focus");
  } finally {
    await page.unmount();
  }
});

test("Delete from a tab's menu puts the focus on the selected tab once the tab is gone, not on the page", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  let views = TWO_VIEWS;
  let selected = "board";
  let finish = () => {};
  const deleted = [];
  const editing = {
    refusal: () => null,
    onAdd: async () => null,
    onRename: async () => {},
    onDelete: (v) => {
      deleted.push(v.id);
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
  };
  const render = () =>
    reactRoot.render(
      h(tabs.TableTabs, {
        views,
        selected,
        onSelect: (id) => {
          selected = id;
        },
        editing,
      }),
    );
  await act(async () => render());
  try {
    const tab = host.querySelector("[data-view-tab='board']");
    await rightClick(tab);
    await choose(menuItem("Delete"));
    assert.deepEqual(deleted, ["board"]);
    // The save is over: the view is gone and the page selects the one left.
    views = TWO_VIEWS.filter((v) => v.id !== "board");
    selected = "all";
    await act(async () => render());
    await act(async () => finish(true));
    await settle();
    assert.equal(host.querySelector("[data-view-tab='board']"), null);
    assert.equal(
      document.activeElement?.getAttribute("data-view-tab"),
      "all",
      "a keyboard person is on the tab now selected",
    );
  } finally {
    await act(async () => reactRoot.unmount());
    host.remove();
  }
});

test("a refused Delete from the menu leaves the focus on the tab it was asked for", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  const editing = {
    refusal: () => null,
    onAdd: async () => null,
    onRename: async () => {},
    onDelete: async () => false,
  };
  await act(async () =>
    reactRoot.render(
      h(tabs.TableTabs, {
        views: TWO_VIEWS,
        selected: "all",
        onSelect() {},
        editing,
      }),
    ),
  );
  try {
    await rightClick(host.querySelector("[data-view-tab='board']"));
    await choose(menuItem("Delete"));
    await settle();
    await settle();
    assert.equal(
      document.activeElement?.getAttribute("data-view-tab"),
      "board",
    );
  } finally {
    await act(async () => reactRoot.unmount());
    host.remove();
  }
});
