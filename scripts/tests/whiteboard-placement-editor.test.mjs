/**
 * DG-537: placing Atlas assets on the real editor under jsdom, with a stand-in for the picker.
 *
 * - A document dragged over the canvas shows its dashed outline and nothing else; the drop places
 *   it there and gives the board the focus.
 * - "Choose scene…" shows at a story right after the drop, and whenever exactly one story is
 *   selected, also one that shows a scene. Not for another kind, several objects, several dropped
 *   stories, during a move, or in the read-only view. It goes when access to the story is lost, and
 *   comes when a read that failed succeeds.
 * - The button is reached with Tab from its tile; its events never reach the board.
 * - The tool row and the menu open the picker, and the picked asset takes the place asked for.
 * - Pasted Atlas links become the same placements once they are read; what does not open is text.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ENTRY = "virtual:whiteboard-placement-editor-test";
const SELF = uuid(900);
const STORY = uuid(901);
const DIAGRAM = uuid(902);
const OTHER_STORY = uuid(903);
const KINDS = {
  [STORY]: "story",
  [OTHER_STORY]: "story",
  [DIAGRAM]: "diagram",
};
const GONE_SCENE = "s-gone";
const EMPTY = "title: Empty\nwhiteboard: 1\nobjects: []\n";

let window;
let React;
let client;
let m;
let server;

before(async () => {
  window = installEditorDom({ url: "http://localhost/" });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.DOMRect ??= window.DOMRect;
  // A tile reads its source only on screen, so the canvas needs a size.
  window.Element.prototype.getBoundingClientRect = () => ({
    ...{ x: 0, y: 0, left: 0, top: 0 },
    ...{ width: 1200, height: 800, right: 1200, bottom: 800 },
  });
  globalThis.HTMLInputElement ??= window.HTMLInputElement;
  globalThis.HTMLTextAreaElement ??= window.HTMLTextAreaElement;
  React = await import("react");
  client = await import("react-dom/client");
  server = await ssrTestServer(root, {
    plugins: [
      {
        name: "entry",
        resolveId: (id) => (id === ENTRY ? `\0${ENTRY}` : null),
        load: (id) =>
          id === `\0${ENTRY}`
            ? [
                `export { WhiteboardEditor, AssetBarSlot } from "${root}src/whiteboard/editor/whiteboard-editor.tsx";`,
                `export { WhiteboardView } from "${root}src/whiteboard/whiteboard-view.tsx";`,
                `export { BoardTilesContext } from "${root}src/whiteboard/tiles/tiles-context.ts";`,
                `export { createTileLoader, GONE } from "${root}src/whiteboard/tiles/tile-loader.ts";`,
                `export { setManagedRoutes } from "${root}src/routes/use-hash.ts";`,
                `export { MANAGED_DRAG_TYPE, encodeDrag, setDragging } from "${root}src/managed/drop-move.ts";`,
              ].join("\n")
            : null,
      },
      {
        name: "no-chart-renderer",
        enforce: "pre",
        resolveId: (id) =>
          /chart-spec-view(\.tsx)?$/.test(id) ? "\0no-renderer" : null,
        load: (id) =>
          id === "\0no-renderer"
            ? "export default function ChartSpecView() { return null; }"
            : null,
      },
      {
        name: "no-css",
        enforce: "pre",
        resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
        load: (id) => (id === "\0no-css" ? "export default {}" : null),
      },
    ],
  });
  m = await server.ssrLoadModule(ENTRY);
  m.setManagedRoutes(true);
});

after(async () => {
  await server?.close();
  window?.close();
});

const wait = (ms) =>
  React.act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const $ = (slot) => document.querySelector(`[data-slot="${slot}"]`);
const sceneButton = () => $("whiteboard-choose-scene");

/** The board's text with one placement per item, side by side from x 0. */
const boardOf = (...items) =>
  `title: Board\nwhiteboard: 1\nobjects:\n${items
    .map(
      ({ asset, part }, i) =>
        `  - id: p${i + 1}\n    type: placement\n    asset: ${asset}\n` +
        (part ? `    part: ${part}\n` : "") +
        `    resolution: live\n    box: { x: ${i * 400}, y: 0, w: 320, h: 200 }\n`,
    )
    .join("")}`;

/** The editor as a page holds it; `picker` is the open picker's props, or null. */
async function mount(text = EMPTY, over = {}, reads = "ready") {
  const host = document.createElement("div");
  document.getElementById("root").replaceChildren(host);
  const page = { changes: [], opened: [], picker: null };
  const first = {
    selfId: SELF,
    aspectOf: () => null,
    prepareAspect: () => {},
    Picker: function Picker(props) {
      React.useEffect(() => {
        page.picker = props;
        return () => {
          page.picker = null;
        };
      });
      return null;
    },
    ...over,
  };
  function Page() {
    const [value, setValue] = React.useState(text);
    const [assets, setAssets] = React.useState(first);
    /** Another board in the same editor. */
    page.load = (next, selfId) => {
      setValue(next);
      setAssets({ ...first, selfId });
    };
    return React.createElement(m.WhiteboardEditor, {
      text: value,
      title: "Board",
      assets,
      onChange: (next) => {
        page.changes.push(next);
        setValue(next);
      },
      onReady: (made) => {
        page.controller = made;
      },
    });
  }
  // The page's tiles: a source is read unless `page.reads` says otherwise, none has a picture.
  page.reads = reads;
  const loader = m.createTileLoader({
    read: async (asset) => {
      if (page.reads !== "ready") throw new Error(page.reads);
      return {
        asset,
        revisionId: "r1",
        title: "Source",
        kind: KINDS[asset] ?? "diagram",
        publicationId: null,
      };
    },
    refused: (error) => error.message === "refused",
    content: async (source, part) => {
      if (part === GONE_SCENE) return m.GONE;
      throw new Error("no picture here");
    },
    boardImage: (media) => `/board/${media}`,
    fetchBlob: async () => ({}),
    states: async () => [],
    createUrl: () => "blob:1",
    revokeUrl: () => undefined,
    measure: async () => ({ width: 4, height: 3 }),
    later: (task) => task(),
    now: () => 0,
  });
  const tiles = { loader, open: ({ asset }) => page.opened.push(asset) };
  page.reread = async (answer) => {
    page.reads = answer;
    await React.act(async () => loader.refresh());
    await wait(10);
  };
  const reactRoot = client.createRoot(host);
  // The bar's slots, as `top-bar.tsx` renders them on a whiteboard page: the tool row's place.
  await React.act(async () =>
    reactRoot.render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(m.AssetBarSlot, { name: "views" }),
        React.createElement(
          m.BoardTilesContext.Provider,
          { value: tiles },
          React.createElement(Page),
        ),
      ),
    ),
  );
  page.canvas = $("whiteboard-editor");
  assert.ok(page.canvas && page.controller, "the editor mounts");
  page.select = async (...ids) => {
    await React.act(async () => page.controller.select(ids));
    await wait(10);
  };
  page.objects = () => page.controller.store.board.objects;
  page.unmount = () => React.act(async () => reactRoot.unmount());
  return page;
}

async function press(target, key, init = {}) {
  const event = new window.KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  await React.act(async () => target.dispatchEvent(event));
  await wait(10);
  return event.defaultPrevented;
}

async function dragEvent(page, type, data, x = 0, y = 0) {
  const event = new window.MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
  });
  Object.defineProperty(event, "dataTransfer", {
    value: {
      types: Object.keys(data),
      dropEffect: "none",
      getData: (t) => (type === "drop" ? (data[t] ?? "") : ""),
    },
  });
  await React.act(async () => page.canvas.dispatchEvent(event));
  await wait(10);
  return event.defaultPrevented;
}

/** Drags the Explorer's rows over the canvas and drops them at a point. */
async function drop(page, ids, x, y) {
  const rows = ids.map((id) => ({
    kind: "document",
    id,
    name: `Row ${id.slice(-3)}`,
    currentFolderId: null,
    documentKind: KINDS[id],
  }));
  m.setDragging(rows[0], rows.length > 1 ? rows : null);
  const data = { [m.MANAGED_DRAG_TYPE]: m.encodeDrag(rows[0]) };
  await dragEvent(page, "dragover", data, x, y);
  const outlines = document.querySelectorAll(
    '[data-slot="whiteboard-drop-tile"]',
  ).length;
  await dragEvent(page, "drop", data, x, y);
  m.setDragging(null);
  return outlines;
}

test("a dragged story shows its outline, lands at the pointer and offers its scenes at once", async () => {
  const page = await mount();
  document.body.focus();
  const outlines = await drop(page, [STORY], 500, 300);
  assert.ok(outlines > 0, "the outline shows during the drag");
  assert.ok($("whiteboard-drop-tile") === null, "and leaves with the drop");
  const [placed] = page.objects();
  assert.equal(placed.asset, STORY);
  assert.deepEqual(placed.box, { x: 340, y: 200, w: 320, h: 200 });
  assert.ok(document.activeElement === page.canvas);
  assert.equal(sceneButton()?.textContent, "Choose scene…");

  // The scene goes to the same placement; one undo brings the whole story back.
  const whole = page.controller.store.text;
  await React.act(async () => sceneButton().click());
  await wait(10);
  assert.deepEqual(page.picker.story, { assetId: STORY, scene: null });
  assert.ok(document.activeElement === page.canvas);
  await React.act(async () => {
    page.picker.onPick({ assetId: STORY, kind: "story", part: "s2" });
    page.picker.onClose();
  });
  await wait(10);
  assert.equal(page.picker, null);
  assert.deepEqual(page.objects(), [{ ...placed, part: "s2" }]);
  assert.ok(sceneButton(), "a story that shows a scene can be changed");
  await press(page.canvas, "z", { metaKey: true, ctrlKey: true });
  assert.equal(page.controller.store.text, whole);
  await page.unmount();
});

test("several dropped stories show no button until one is selected", async () => {
  const page = await mount();
  await drop(page, [STORY, OTHER_STORY], 500, 300);
  assert.equal(page.objects().length, 2);
  assert.ok(sceneButton() === null);
  await page.select(page.objects()[1].id);
  assert.ok(sceneButton());
  await page.unmount();
});

test("the button is for exactly one story: gone while it moves", async () => {
  const page = await mount(
    boardOf({ asset: STORY, part: "s1" }, { asset: DIAGRAM }),
  );
  assert.ok(sceneButton() === null, "nothing is selected");
  await page.select("p1");
  assert.ok(sceneButton());
  await page.select("p2");
  assert.ok(sceneButton() === null, "a diagram has no scenes");
  await page.select("p1", "p2");
  assert.ok(sceneButton() === null, "several are selected");
  await page.select("p1");
  const at = (x) => ({
    point: { x, y: 100 },
    screen: { x, y: 100 },
    button: 0,
    shift: false,
    mod: false,
    alt: false,
  });
  await React.act(async () => {
    page.controller.pointerDown(at(100));
    page.controller.pointerMove(at(140));
  });
  await wait(30);
  assert.ok(sceneButton() === null, "hidden while the tile moves");
  await React.act(async () => page.controller.pointerUp());
  await wait(30);
  assert.ok(sceneButton());
  await page.unmount();
});

test("access lost with the story selected takes the button and the menu entry away; the focus stays on the board", async () => {
  const page = await mount(boardOf({ asset: STORY }));
  await page.select("p1");
  const target = { kind: "board-object", ids: ["p1"] };
  const inMenu = () => page.controller.menuApplies("choose-scene", target);
  assert.equal(inMenu(), true);
  sceneButton().focus();
  assert.ok(document.activeElement === sceneButton());
  await page.reread("refused");
  assert.ok(sceneButton() === null);
  assert.equal(inMenu(), false);
  assert.equal(page.controller.canChooseScene("p1"), false);
  assert.ok(document.activeElement === page.canvas);
  await page.reread("ready");
  assert.ok(sceneButton(), "access is back");
  await page.unmount();
});

test("a closed picker gives the focus to the board: an asset's and a scene's, picked or not", async () => {
  const page = await mount(boardOf({ asset: STORY }));
  await page.select("p1");
  for (const button of [() => $("whiteboard-add-asset"), sceneButton])
    for (const picks of [false, true]) {
      button().focus();
      await React.act(async () => button().click());
      await wait(10);
      const { picker } = page;
      assert.ok(picker);
      await React.act(async () => {
        if (picks) picker.onPick({ assetId: STORY, kind: "story", part: "s2" });
        picker.onClose();
      });
      await wait(10);
      // The dialog asks this once it is gone; the focus is nowhere by then.
      document.activeElement.blur();
      const closed = new window.Event("closed", { cancelable: true });
      await React.act(async () => picker.onCloseAutoFocus(closed));
      assert.ok(closed.defaultPrevented, "the dialog moves no focus itself");
      assert.ok(document.activeElement === page.canvas);
      await page.select("p1");
    }
  await page.unmount();
});

test("access lost with the scene dialog open closes it, and the focus goes to the board", async () => {
  const page = await mount(boardOf({ asset: STORY }));
  await page.select("p1");
  await React.act(async () => sceneButton().click());
  await wait(10);
  assert.equal(page.picker?.story.assetId, STORY);
  await page.reread("offline");
  assert.ok(page.picker, "a failed read closes nothing");
  await page.reread("refused");
  assert.ok(page.picker === null);
  assert.ok(document.activeElement === page.canvas);
  await page.reread("ready");
  assert.ok(page.picker === null, "it does not come back by itself");
  await page.unmount();
});

test("a story whose first read failed offers its scenes once a later read succeeds", async () => {
  const page = await mount(boardOf({ asset: STORY }), {}, "offline");
  await page.select("p1");
  assert.ok(sceneButton() === null, "nothing is known of the source");
  await page.reread("ready");
  assert.ok(sceneButton(), "with the tile still selected");
  await page.reread("offline");
  assert.ok(sceneButton(), "a failed read takes nothing away");
  await page.unmount();
});

test("a story whose placed scene is gone still offers another scene", async () => {
  const page = await mount(boardOf({ asset: STORY, part: GONE_SCENE }));
  const tile = document.querySelector('[data-whiteboard-item="tile"]');
  assert.equal(tile.dataset.tileState, "missing");
  await page.select("p1");
  assert.ok(sceneButton());
  await page.unmount();
});

test("without a picker, and in the read-only view, nothing is offered", async () => {
  const text = boardOf({ asset: STORY });
  const page = await mount(text, { Picker: undefined });
  await page.select("p1");
  assert.ok(sceneButton() === null);
  assert.ok($("whiteboard-undo"), "the tool row is there");
  assert.ok($("whiteboard-add-asset") === null);
  await page.unmount();

  const host = document.createElement("div");
  document.getElementById("root").replaceChildren(host);
  const reader = client.createRoot(host);
  await React.act(async () =>
    reader.render(
      React.createElement(m.WhiteboardView, {
        state: { status: "ready", text },
      }),
    ),
  );
  assert.ok($("whiteboard-view"), "the view draws");
  assert.ok(sceneButton() === null);
  assert.ok($("whiteboard-add-asset") === null);
  await React.act(async () => reader.unmount());
});

test("Tab goes from the story to its button and on to the next object; Shift+Tab and Escape go back", async () => {
  const page = await mount(boardOf({ asset: STORY }, { asset: DIAGRAM }));
  await page.select("p1");
  page.canvas.focus();
  const selection = () => [...page.controller.store.getSelection()];
  for (const [key, init] of [
    ["Tab", { shiftKey: true }],
    ["Escape", {}],
  ]) {
    assert.equal(await press(page.canvas, "Tab"), true);
    assert.ok(document.activeElement === sceneButton());
    assert.deepEqual(selection(), ["p1"]);
    assert.equal(await press(sceneButton(), key, init), true);
    assert.ok(document.activeElement === page.canvas);
    assert.deepEqual(selection(), ["p1"], `${key} keeps the tile selected`);
  }
  await press(page.canvas, "Tab");
  assert.equal(await press(sceneButton(), "Tab"), true);
  assert.ok(document.activeElement === page.canvas);
  assert.deepEqual(selection(), ["p2"]);
  await page.unmount();
});

test("the button's own keys and presses never reach the board", async () => {
  const page = await mount(boardOf({ asset: STORY }));
  await page.select("p1");
  sceneButton().focus();
  for (const key of ["Delete", "Enter", " ", "r"])
    await press(sceneButton(), key);
  const down = new window.MouseEvent("pointerdown", {
    bubbles: true,
    cancelable: true,
    clientX: 900,
    clientY: 900,
  });
  await React.act(async () => sceneButton().dispatchEvent(down));
  assert.deepEqual(page.changes, []);
  assert.deepEqual(page.opened, []);
  assert.equal(page.controller.tool, "select");
  assert.deepEqual([...page.controller.store.getSelection()], ["p1"]);
  await page.unmount();
});

test("the tool row opens the picker; the asset goes to the view's centre, a second one beside it", async () => {
  const page = await mount();
  const button = $("whiteboard-add-asset");
  assert.equal(button.getAttribute("aria-label"), "Add Atlas asset");
  const pick = async () => {
    await React.act(async () => button.click());
    await wait(10);
    assert.equal(page.picker.selfId, SELF);
    assert.equal(page.picker.story, undefined);
    await React.act(async () => {
      page.picker.onPick({ assetId: DIAGRAM, kind: "diagram" });
      page.picker.onClose();
    });
    await wait(10);
    assert.equal(page.picker, null);
  };
  await pick();
  await pick();
  const [first, second] = page.objects();
  assert.equal(second.box.x, first.box.x + 16);
  assert.equal(second.box.y, first.box.y + 16);
  // A1: the drag writes the same fields; only the ID and the box differ.
  await drop(page, [DIAGRAM], 900, 700);
  const dragged = page.objects()[2];
  assert.deepEqual(
    { ...dragged, id: first.id, box: first.box },
    first,
    "picked and dragged placements are the same",
  );
  assert.deepEqual(
    [dragged.box.x + dragged.box.w / 2, dragged.box.y + dragged.box.h / 2],
    [900, 700],
  );
  assert.equal(page.changes.length, 3);
  await page.unmount();
});

test("Enter on the tile opens its source; closing the picker without a choice writes nothing", async () => {
  const page = await mount(boardOf({ asset: DIAGRAM }));
  await page.select("p1");
  page.canvas.focus();
  assert.equal(await press(page.canvas, "Enter"), true);
  assert.deepEqual(page.opened, [DIAGRAM]);
  await React.act(async () => $("whiteboard-add-asset").click());
  await wait(10);
  await React.act(async () => page.picker.onClose());
  assert.deepEqual(page.changes, []);
  await page.unmount();
});

// ── Pasted Atlas links ─────────────────────────────────────────────────────

const linkTo = (id) =>
  `${window.location.origin}${window.location.pathname}#m/doc/${id}`;

async function paste(page, text, target = page.canvas) {
  if (target === page.canvas) await React.act(async () => target.focus());
  const event = new window.Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: {
      files: [],
      getData: (type) => (type === "text/plain" ? text : ""),
    },
  });
  await React.act(async () => target.dispatchEvent(event));
  await wait(10);
  return event.defaultPrevented;
}

/** `readLinks` whose answer the test gives; `asked` holds what it was asked for. */
function linkReads() {
  const asked = [];
  let end;
  return {
    asked,
    readLinks: (links, signal) => {
      asked.push({ links, signal });
      return new Promise((resolve, reject) => (end = { resolve, reject }));
    },
    known: () =>
      asked.at(-1).links.map(({ assetId }) => ({
        assetId,
        kind: KINDS[assetId],
      })),
    answer: async (items) => {
      await React.act(async () => end.resolve(items));
      await wait(10);
    },
    fail: async () => {
      await React.act(async () => end.reject(new TypeError("Failed to fetch")));
      await wait(10);
    },
  };
}

test("A1: a pasted link is the placement a drag makes; several are one row and one step", async () => {
  const reads = linkReads();
  const page = await mount(EMPTY, { readLinks: reads.readLinks });
  await drop(page, [DIAGRAM], 900, 700);
  assert.equal(await paste(page, linkTo(DIAGRAM)), true);
  assert.equal(page.objects().length, 1, "nothing before the answer");
  await reads.answer(reads.known());
  const [dragged, pasted] = page.objects();
  assert.deepEqual({ ...pasted, id: dragged.id, box: dragged.box }, dragged);
  assert.deepEqual(
    [pasted.box.w, pasted.box.h],
    [dragged.box.w, dragged.box.h],
  );
  assert.equal(page.changes.length, 2);

  const before = page.controller.store.text;
  await paste(page, `${linkTo(STORY)}\n${linkTo(DIAGRAM)}\n`);
  await reads.answer(reads.known());
  const [story, diagram] = page.objects().slice(2);
  assert.deepEqual([story.asset, diagram.asset], [STORY, DIAGRAM]);
  assert.equal(diagram.box.x, story.box.x + story.box.w + 16);
  assert.deepEqual(page.controller.store.getSelection(), [
    story.id,
    diagram.id,
  ]);
  assert.equal(page.changes.length, 3);
  await React.act(async () => page.controller.undo());
  assert.equal(page.controller.store.text, before, "one undo takes back both");
  await page.unmount();
});

test("a link that does not open, a failed request, the board itself and other words are pasted as text", async () => {
  const reads = linkReads();
  const page = await mount(EMPTY, { readLinks: reads.readLinks });
  const last = () => page.objects().at(-1);
  const status = () => page.controller.store.getStatus?.() ?? null;
  const quiet = status();
  const both = `${linkTo(DIAGRAM)}\n${linkTo(STORY)}`;
  await paste(page, both);
  await reads.answer(null);
  assert.deepEqual([last().type, last().text], ["text", both]);
  await paste(page, linkTo(STORY));
  await reads.fail();
  assert.deepEqual([last().type, last().text], ["text", linkTo(STORY)]);
  assert.equal(reads.asked.length, 2);
  for (const text of [linkTo(SELF), `See ${linkTo(DIAGRAM)}`]) {
    await paste(page, text);
    assert.deepEqual([last().type, last().text], ["text", text]);
  }
  assert.equal(reads.asked.length, 2, "nothing to ask for");
  assert.equal(page.objects().length, 4);
  assert.deepEqual(status(), quiet, "and no message about a source");
  await page.unmount();
});

test("the editor closed while a link is read: nothing is placed", async () => {
  for (const end of ["answer", "fail"]) {
    const reads = linkReads();
    const page = await mount(EMPTY, { readLinks: reads.readLinks });
    await paste(page, linkTo(DIAGRAM));
    const known = reads.known();
    const { store } = page.controller;
    await page.unmount();
    assert.equal(reads.asked[0].signal.aborted, true);
    await reads[end](known);
    assert.deepEqual(page.changes, []);
    assert.equal(store.text, EMPTY);
  }
});

test("a text opened while a link is read is finished first; in a text a link stays text", async () => {
  const reads = linkReads();
  const page = await mount(EMPTY, { readLinks: reads.readLinks });
  await paste(page, linkTo(DIAGRAM));
  await React.act(async () =>
    page.controller.menuRun("add-sticky", {
      kind: "board-canvas",
      ids: [],
      point: { x: 0, y: 0 },
    }),
  );
  await wait(10);
  assert.ok(page.controller.store.getEditing(), "the note is being typed");
  await reads.answer(reads.known());
  assert.ok(page.controller.store.getEditing(), "and still is");
  assert.ok(!page.objects().some(({ type }) => type === "placement"));
  assert.equal(
    await paste(page, linkTo(STORY), document.activeElement),
    false,
    "the field's own paste",
  );
  assert.equal(reads.asked.length, 1);
  await press(document.activeElement, "Escape");
  await wait(10);
  assert.ok(page.objects().some(({ type }) => type === "placement"));
  await page.unmount();
});

test("a late answer leaves the tool and the selection the author has taken meanwhile", async () => {
  const meanwhile = {
    nothing: () => {},
    tool: ({ controller }) => controller.setTool("sticky"),
    selection: ({ controller }) => controller.select(["p1"]),
  };
  for (const [what, act] of Object.entries(meanwhile))
    for (const opens of [true, false]) {
      const reads = linkReads();
      const page = await mount(boardOf({ asset: DIAGRAM }, { asset: STORY }), {
        readLinks: reads.readLinks,
      });
      await page.select("p2");
      await paste(page, linkTo(DIAGRAM));
      await React.act(async () => act(page));
      await wait(10);
      const { controller } = page;
      const held = [controller.tool, controller.store.getSelection()];
      await reads.answer(opens ? reads.known() : null);
      const placed = page.objects().at(-1);
      assert.equal(page.objects().length, 3);
      assert.equal(placed.type, opens ? "placement" : "text");
      assert.deepEqual(
        [controller.tool, controller.store.getSelection()],
        what === "nothing" ? ["select", [placed.id]] : held,
        `${what}, ${placed.type}`,
      );
      await page.unmount();
    }
});

test("a paste without a request goes to Select and selects its text, whatever the tool", async () => {
  const page = await mount();
  await React.act(async () => page.controller.setTool("sticky"));
  await paste(page, "Only words");
  assert.equal(page.controller.tool, "select");
  assert.deepEqual(page.controller.store.getSelection(), [
    page.objects()[0].id,
  ]);
  await page.unmount();
});

test("links not read after 10 seconds are text, once; the requests end and a later answer places nothing", async () => {
  const limits = new Map();
  const { setTimeout: start, clearTimeout: stop } = globalThis;
  globalThis.setTimeout = (task, ms, ...more) => {
    if (ms !== 10_000) return start(task, ms, ...more);
    const key = {};
    limits.set(key, task);
    return key;
  };
  globalThis.clearTimeout = (key) => limits.delete(key) || stop(key);
  try {
    const reads = linkReads();
    const page = await mount(EMPTY, { readLinks: reads.readLinks });
    await paste(page, linkTo(DIAGRAM));
    const { signal } = reads.asked[0];
    assert.equal(limits.size, 1);
    assert.equal(signal.aborted, false);
    await React.act(async () => [...limits.values()][0]());
    await wait(10);
    const texts = () => page.objects().map(({ type, text }) => [type, text]);
    assert.deepEqual(texts(), [["text", linkTo(DIAGRAM)]]);
    assert.equal(signal.aborted, true);
    await reads.answer(reads.known());
    assert.deepEqual(texts(), [["text", linkTo(DIAGRAM)]]);
    assert.equal(page.changes.length, 1);

    await paste(page, linkTo(STORY));
    await reads.answer(reads.known());
    assert.equal(limits.size, 0, "an answer in time ends the limit");
    assert.equal(page.objects().length, 2);
    await page.unmount();
  } finally {
    globalThis.setTimeout = start;
    globalThis.clearTimeout = stop;
  }
});

test("another board loaded while a link is read: nothing is placed on it", async () => {
  for (const end of ["answer", "fail"]) {
    const reads = linkReads();
    const page = await mount(EMPTY, { readLinks: reads.readLinks });
    await paste(page, linkTo(DIAGRAM));
    const other = boardOf({ asset: STORY });
    await React.act(async () => page.load(other, OTHER_STORY));
    await wait(10);
    assert.equal(page.controller.store.text, other);
    await reads[end](reads.known());
    assert.equal(page.controller.store.text, other);
    assert.deepEqual(page.changes, []);
    await page.unmount();
  }
});
