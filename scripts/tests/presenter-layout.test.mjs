/**
 * DG-439 (owner report 2026-11-23): the presenter's resize edges. The sizes where the stage
 * fills its area (the owner's wide screen left empty page beside the stage), the per-viewer
 * memory of chosen sizes behind guarded browser storage, and the keys a focused edge keeps.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/presenter-layout.test.mjs
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installDom } from "./helpers/story-studio-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

installDom();
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}${path}`);
const {
  FALLBACK_LAYOUT,
  PRESENTER_LAYOUT_KEY,
  PRESENTER_LIMITS,
  SCENE_FRAME,
  fitPresenterLayout,
  forgetPresenterLayout,
  readPresenterLayout,
  savePresenterLayout,
} = await load("src/story-player/present/presenter-layout.ts");
const { storyHasKeys, storyKeyOperation } = await load(
  "src/story-player/chrome/story-keys.ts",
);
const { presentKeyOperation } = await load(
  "src/story-player/present/present-keys.ts",
);
const { PRESENTER_FLOW_HEIGHT } = await load(
  "src/story-player/present/presenter-view.tsx",
);

/** The empty page beside and under the stage for a layout in a room, in px. */
function gap(room, layout) {
  const columnWidth = (room.width * layout.columns[0]) / 100;
  const rowHeight = (room.height * layout.rows[0]) / 100;
  const roomWidth = columnWidth - SCENE_FRAME.sides;
  const roomHeight = rowHeight - SCENE_FRAME.top - SCENE_FRAME.row;
  const stageWidth = Math.min(roomWidth, (roomHeight * 16) / 9);
  return {
    beside: roomWidth - stageWidth,
    under: roomHeight - (stageWidth * 9) / 16,
  };
}

test("the fit leaves no empty page beside or under the stage, the owner's 2157 px screen among them", () => {
  for (const room of [
    { width: 2157, height: 1124 },
    { width: 1840, height: 1044 },
    { width: 1440, height: 844 },
    { width: 1280, height: 744 },
    { width: 1024, height: 584 },
  ]) {
    const layout = fitPresenterLayout(room, PRESENTER_FLOW_HEIGHT);
    const { beside, under } = gap(room, layout);
    assert.ok(
      Math.abs(beside) <= 3 && Math.abs(under) <= 3,
      `${room.width}×${room.height}: ${beside.toFixed(1)} px beside, ${under.toFixed(1)} px under`,
    );
    assert.equal(layout.columns[0] + layout.columns[1], 100);
    assert.equal(layout.rows[0] + layout.rows[1], 100);
  }
  // The old fixed split (two thirds, the map at its own height) left a strip of empty page
  // beside the stage on the owner's screen.
  const room = { width: 2157, height: 1124 };
  const old = gap(room, {
    columns: [66.7, 33.3],
    rows: [100 - (PRESENTER_FLOW_HEIGHT / room.height) * 100, 0],
  });
  assert.ok(
    old.beside > 30,
    `the fixed split's gap: ${old.beside.toFixed(0)} px`,
  );
});

test("where the column reaches its limit, the map row takes the rest, inside its own limits", () => {
  // A tall window: the stage would want a column wider than 80 %.
  const tall = fitPresenterLayout(
    { width: 1280, height: 1344 },
    PRESENTER_FLOW_HEIGHT,
  );
  assert.equal(tall.columns[0], PRESENTER_LIMITS.scene.max);
  assert.ok(
    tall.rows[1] > (PRESENTER_FLOW_HEIGHT / 1344) * 100,
    "the map grows",
  );
  assert.ok(tall.rows[1] <= PRESENTER_LIMITS.map.max);
  // A very wide, low window: the column stops at 40 %, the map row shrinks to fill.
  const wide = fitPresenterLayout(
    { width: 3800, height: 900 },
    PRESENTER_FLOW_HEIGHT,
  );
  assert.equal(wide.columns[0], PRESENTER_LIMITS.scene.min);
  assert.ok(wide.rows[1] >= PRESENTER_LIMITS.map.min);
  // Not measured yet: the view keeps its starting split.
  assert.equal(fitPresenterLayout({ width: 0, height: 800 }, 290), null);
  assert.equal(
    fitPresenterLayout({ width: 1200, height: Number.NaN }, 290),
    null,
  );
});

function memoryStorage() {
  const items = new Map();
  return {
    items,
    getItem: (k) => (items.has(k) ? items.get(k) : null),
    setItem: (k, v) => void items.set(k, String(v)),
    removeItem: (k) => void items.delete(k),
  };
}

test("chosen sizes are remembered per viewer; blocked or broken storage never breaks the presenter", () => {
  const storage = memoryStorage();
  assert.equal(readPresenterLayout(storage), null, "nothing chosen yet");
  savePresenterLayout({ columns: [55.04, 44.96], rows: [62, 38] }, storage);
  assert.deepEqual(readPresenterLayout(storage), {
    columns: [55, 45],
    rows: [62, 38],
  });
  assert.deepEqual([...storage.items.keys()], [PRESENTER_LAYOUT_KEY]);
  forgetPresenterLayout(storage);
  assert.equal(readPresenterLayout(storage), null, "a double-click forgets");
  for (const text of [
    "{not json",
    JSON.stringify({ columns: [55, 45] }),
    JSON.stringify({ columns: [20, 80], rows: [62, 38] }),
    JSON.stringify({ columns: [55, 40], rows: [62, 38] }),
    JSON.stringify({ columns: [55, 45], rows: [95, 5] }),
    JSON.stringify({ columns: ["55", 45], rows: [62, 38] }),
  ]) {
    storage.setItem(PRESENTER_LAYOUT_KEY, text);
    assert.equal(readPresenterLayout(storage), null, text);
  }
  const refusing = {
    getItem() {
      throw new Error("SecurityError");
    },
    setItem() {
      throw new Error("QuotaExceededError");
    },
    removeItem() {
      throw new Error("SecurityError");
    },
  };
  assert.equal(readPresenterLayout(refusing), null);
  assert.doesNotThrow(() => savePresenterLayout(FALLBACK_LAYOUT, refusing));
  assert.doesNotThrow(() => forgetPresenterLayout(refusing));
  assert.equal(readPresenterLayout(null), null);
});

test("a focused resize edge keeps its arrows, Home, End, Space and Enter; letters and Page Down reach the story", () => {
  const edge = document.createElement("div");
  edge.setAttribute("role", "separator");
  edge.tabIndex = 0;
  document.body.append(edge);
  /** What the story and Present make of a key pressed on the focused edge. */
  const pressed = (key) => {
    let seen;
    const listen = (event) => {
      seen = {
        story: storyKeyOperation(event),
        letters: storyHasKeys(event),
        present: presentKeyOperation(event),
      };
    };
    document.addEventListener("keydown", listen);
    edge.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      }),
    );
    document.removeEventListener("keydown", listen);
    return seen;
  };
  try {
    for (const key of [
      "ArrowLeft",
      "ArrowRight",
      "ArrowUp",
      "ArrowDown",
      "Home",
      "End",
      " ",
      "Enter",
    ])
      assert.deepEqual(
        pressed(key),
        { story: null, letters: false, present: null },
        JSON.stringify(key),
      );
    assert.equal(pressed("PageDown").present, "continue");
    assert.equal(pressed("PageUp").present, "back");
    assert.equal(pressed("b").present, "blank");
  } finally {
    edge.remove();
  }
});
