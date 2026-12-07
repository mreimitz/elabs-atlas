/**
 * DG-537: every document row a person can read is dragged onto a whiteboard, which places it and
 * moves nothing; a folder takes only the rows this person may move. The real side bar, the
 * Explorer's item hook, the folder targets and the board's drop target, mounted under jsdom.
 */
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import * as fx from "./helpers/explorer-menus-fixtures.mjs";
import { publishedBody } from "./helpers/managed-ui-collab-fixtures.mjs";
import { folder, OTHER, uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const DESKTOP = 1440;
const PHONE = 390;

let window;
let React;
let client;
let ui;
let view = null;
/** Every move preview asked of the server: [kind, id, destination]. */
let moves = [];

before(async () => {
  window = installEditorDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.DOMRect ??= window.DOMRect;
  globalThis.HTMLInputElement ??= window.HTMLInputElement;
  globalThis.localStorage ??= {
    getItem: () => null,
    setItem() {},
    removeItem() {},
  };
  window.matchMedia ??= (query) => ({
    media: query,
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  });
  React = await import("react");
  client = await import("react-dom/client");
  ui = (
    await runnerImport(
      `${root}scripts/tests/fixtures/board-row-drag-entry.ts`,
      { root, configFile: false, logLevel: "error" },
    )
  ).module;
});

afterEach(() => {
  view?.unmount();
  view = null;
  ui.setDragging(null);
});

after(() => window?.close());

// ── The page ──────────────────────────────────────────────────────────────────────────────

const team = folder({ name: "Team Platform", ownerIds: [OTHER] });
/** Published by a colleague: this person reads it and may not move it. */
const published = {
  ...publishedBody({ title: "Payments landscape" }).document,
  folderId: team.id,
};
const { draft, personalRoot, personalPlain, personalDiagrams } = fx;
/** A colleague's draft in a folder this person only reads: listed as a draft, not theirs to move. */
const readOnly = {
  ...draft,
  id: uuid(),
  title: "Colleague's draft",
  folderId: team.id,
  canEdit: false,
};

const listed = (...items) => ({
  status: "ready",
  error: null,
  items,
  cursors: { mine: null, "shared-drafts": null, library: null },
});

/** Mounts `element` signed in as the owner of the Personal folders, a reader of the team's. */
function mount(element, width = DESKTOP) {
  window.innerWidth = width;
  moves = [];
  const never = () => new Promise(() => {});
  ui.configureManaged({
    client: new Proxy(
      {},
      {
        get: (_, name) =>
          name === "previewMove"
            ? (...asked) => {
                moves.push(asked);
                return never();
              }
            : never,
      },
    ),
  });
  ui.managedNavStore.set({
    personal: {
      status: "ready",
      area: {
        status: "ready",
        root: personalRoot,
        folders: [personalPlain, personalDiagrams],
        cursor: null,
        createFolder: never,
      },
      error: null,
    },
    shared: { status: "ready", error: null, folders: [team], cursor: null },
    public: { status: "ready", area: { status: "absent" }, error: null },
    expanded: new Set([team.id, personalPlain.id]),
    documents: {
      [personalRoot.id]: listed(),
      [personalPlain.id]: listed(draft),
      [personalDiagrams.id]: listed(),
      [team.id]: listed(published, readOnly),
    },
  });
  const container = document.createElement("div");
  document.body.append(container);
  const node = client.createRoot(container);
  const h = React.createElement;
  React.act(() =>
    node.render(
      h(
        ui.GateSessionProvider,
        { value: fx.sessions.owner },
        h(ui.SidebarProvider, null, element),
      ),
    ),
  );
  view = {
    unmount() {
      React.act(() => node.unmount());
      container.remove();
    },
  };
}

const found = (selector) => {
  const node = document.querySelector(selector);
  assert.ok(node, `${selector} is on the page`);
  return node;
};
const documentRow = (doc) => found(`[data-managed-document="${doc.id}"]`);
const folderRow = (target) => found(`[data-managed-folder="${target.id}"]`);

// ── The drag, as a browser runs it ────────────────────────────────────────────────────────

/** The effects each `effectAllowed` lets a target choose (HTML, "drag-and-drop processing"). */
const ALLOWED = { move: ["move"], copy: ["copy"], copyMove: ["copy", "move"] };

/** One drag: its data is readable on the drop only, as in a browser. */
function transfer() {
  const data = new Map();
  let phase = "dragstart";
  return {
    effectAllowed: "uninitialized",
    dropEffect: "none",
    files: [],
    get types() {
      return [...data.keys()];
    },
    setData: (type, value) => void data.set(type, value),
    getData: (type) => (phase === "drop" ? (data.get(type) ?? "") : ""),
    during(next) {
      phase = next;
      this.dropEffect = "none";
    },
  };
}

function fire(node, type, dataTransfer) {
  dataTransfer.during(type);
  const event = new window.Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
  React.act(() => void node.dispatchEvent(event));
  return event.defaultPrevented;
}

const start = (node) => {
  const dataTransfer = transfer();
  fire(node, "dragstart", dataTransfer);
  return dataTransfer;
};

/** Hovers and drops on a page element: the effect it took the drag with, or `null`. */
function dropOn(node, dataTransfer) {
  const before = node.className;
  const taken = fire(node, "dragover", dataTransfer);
  const effect = taken ? dataTransfer.dropEffect : null;
  const shown = node.className !== before;
  // A browser sends no drop to a target that refused; a target must refuse that one as well.
  fire(node, "drop", dataTransfer);
  return { effect, shown };
}

/** Hovers and drops on a whiteboard: its effect, the outline's names and what it placed. */
function dropOnBoard(dataTransfer) {
  const placed = [];
  let outline = null;
  const board = ui.createBoardDrop({
    payloads: [
      ui.atlasPayload({
        assets: () => undefined,
        place: (items) => placed.push(...items),
      }),
    ],
    toBoard: (x, y) => ({ x, y }),
    show: (preview) => (outline = preview),
  });
  const event = (type) => {
    dataTransfer.during(type);
    return {
      clientX: 10,
      clientY: 20,
      dataTransfer,
      taken: false,
      preventDefault() {
        this.taken = true;
      },
      stopPropagation() {},
    };
  };
  const over = event("dragover");
  board.over(over);
  const effect = over.taken ? dataTransfer.dropEffect : null;
  const names = outline?.tiles.map((tile) => tile.name) ?? [];
  board.drop(event("drop"));
  return { effect, names, placed };
}

const allows = (dataTransfer, effect) =>
  ALLOWED[dataTransfer.effectAllowed]?.includes(effect) === true;

// ── The side bar ──────────────────────────────────────────────────────────────────────────

test("a reader's published row is dragged onto a board, which places it", () => {
  mount(React.createElement(ui.ManagedNavigation));
  const row = documentRow(published);
  assert.equal(row.draggable, true);
  assert.equal(row.getAttribute("draggable"), "true");
  const drag = start(row);
  assert.equal(drag.effectAllowed, "copyMove");
  const board = dropOnBoard(drag);
  assert.ok(allows(drag, board.effect), `the board's "${board.effect}"`);
  assert.ok(allows(drag, "copy"), "a board may take it as a copy");
  assert.deepEqual(board.names, [published.title]);
  assert.deepEqual(board.placed, [
    { assetId: published.id, kind: published.kind },
  ]);
  fire(row, "dragend", drag);
  assert.equal(ui.currentDrag(), null);
  assert.deepEqual(moves, []);
});

test("a folder refuses a row this person may not move, while it hovers and on the drop", () => {
  mount(React.createElement(ui.ManagedNavigation));
  for (const doc of [published, readOnly]) {
    const drag = start(documentRow(doc));
    assert.equal(ui.currentDrag()?.id, doc.id, "the drag is under way");
    assert.ok(!("movable" in ui.currentDrag()), doc.title);
    for (const target of [personalPlain, personalDiagrams])
      assert.deepEqual(dropOn(folderRow(target), drag), {
        effect: null,
        shown: false,
      });
    assert.deepEqual(dropOnBoard(drag).names, [doc.title]);
  }
  assert.deepEqual(moves, [], "no move is asked of the server");
});

test("a draft this person may move goes into a folder as a move, and onto a board", () => {
  mount(React.createElement(ui.ManagedNavigation));
  const row = documentRow(draft);
  assert.equal(row.getAttribute("draggable"), "true");
  const drag = start(row);
  assert.equal(drag.effectAllowed, "copyMove");
  const board = dropOnBoard(drag);
  assert.ok(allows(drag, board.effect), `the board's "${board.effect}"`);
  assert.deepEqual(
    board.placed.map((item) => item.assetId),
    [draft.id],
  );
  assert.deepEqual(moves, [], "placing moves nothing");
  assert.deepEqual(dropOn(folderRow(personalDiagrams), drag), {
    effect: "move",
    shown: true,
  });
  assert.deepEqual(moves, [["document", draft.id, personalDiagrams.id]]);
});

test("a folder row still moves into a folder, and a board refuses it", () => {
  mount(React.createElement(ui.ManagedNavigation));
  const drag = start(folderRow(personalPlain));
  assert.equal(drag.effectAllowed, "move");
  assert.deepEqual(dropOnBoard(drag), { effect: null, names: [], placed: [] });
  assert.equal(dropOn(folderRow(personalDiagrams), drag).effect, "move");
  assert.deepEqual(moves, [["folder", personalPlain.id, personalDiagrams.id]]);
});

test("a stage column refuses a side bar row: the Projects board takes only its own lifted card", () => {
  mount(React.createElement(ui.ManagedNavigation));
  for (const doc of [published, draft]) {
    const drag = start(documentRow(doc));
    drag.during("drop");
    const raw = drag.getData(drag.types[0]);
    assert.equal(JSON.parse(raw).id, doc.id);
    assert.equal(ui.columnAccepts(ui.liftedCard(), "archived"), false);
    assert.equal(ui.droppedCard(ui.liftedCard(), raw), null);
  }
});

// ── The Explorer's items ──────────────────────────────────────────────────────────────────

const documentItem = (doc, own) => ({
  kind: "document",
  id: doc.id,
  listing: doc,
  draft: own ? doc : null,
});
const items = () => [
  documentItem(published, false),
  documentItem(readOnly, true),
  documentItem(draft, true),
  { kind: "folder", id: personalDiagrams.id, folder: personalDiagrams },
];

function Item({ item }) {
  const { dragProps, dropping, dropProps } = ui.useItemDrag(item);
  return React.createElement("div", {
    id: `item-${item.id}`,
    className: dropping ? "dropping" : "",
    ...dragProps,
    ...dropProps,
  });
}

function Items({ selection = null }) {
  return React.createElement(
    ui.SelectionDragProvider,
    { value: () => selection },
    items().map((item) => React.createElement(Item, { key: item.id, item })),
  );
}
const itemOf = ({ id }) => document.getElementById(`item-${id}`);

test("an Explorer item follows the same rule: readable goes to a board, movable to a folder too", () => {
  mount(React.createElement(Items));
  for (const doc of [published, readOnly]) {
    const read = start(itemOf(doc));
    assert.equal(itemOf(doc).getAttribute("draggable"), "true");
    assert.equal(read.effectAllowed, "copyMove");
    assert.deepEqual(dropOnBoard(read).names, [doc.title]);
    assert.deepEqual(dropOn(itemOf(personalDiagrams), read), {
      effect: null,
      shown: false,
    });
    assert.deepEqual(moves, []);
    fire(itemOf(doc), "dragend", read);
  }
  const own = start(itemOf(draft));
  assert.deepEqual(dropOnBoard(own).names, [draft.title]);
  assert.equal(dropOn(itemOf(personalDiagrams), own).effect, "move");
  assert.deepEqual(moves, [["document", draft.id, personalDiagrams.id]]);
});

test("every item of a dragged selection carries the mark", () => {
  const other = {
    kind: "document",
    id: uuid(),
    name: "Second",
    currentFolderId: personalPlain.id,
  };
  const first = { ...other, id: draft.id, name: draft.title };
  mount(React.createElement(Items, { selection: [first, other] }));
  const drag = start(itemOf(draft));
  assert.deepEqual(
    ui.currentDragGroup().map((item) => [item.id, item.movable]),
    [
      [draft.id, true],
      [other.id, true],
    ],
  );
  fire(itemOf(personalDiagrams), "dragover", drag);
  assert.equal(drag.dropEffect, "move");
});

// ── A phone ───────────────────────────────────────────────────────────────────────────────

test("on a phone a row this person may not move is not dragged; a draft stays as it was", () => {
  mount(React.createElement(ui.ManagedNavigation), PHONE);
  assert.equal(documentRow(published).getAttribute("draggable"), null);
  start(documentRow(published));
  assert.equal(ui.currentDrag(), null);
  assert.equal(documentRow(draft).getAttribute("draggable"), "true");
  view.unmount();
  mount(React.createElement(Items), PHONE);
  assert.equal(itemOf(published).getAttribute("draggable"), null);
  assert.equal(itemOf(draft).getAttribute("draggable"), "true");
});
