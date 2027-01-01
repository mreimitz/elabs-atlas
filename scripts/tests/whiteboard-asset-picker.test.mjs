/**
 * DG-537: the whiteboard's asset picker (`src/whiteboard/editor/board-picker.tsx`): the shared
 * reference picker with the board's kinds and words.
 *
 * - It searches for every document kind and leaves the board itself out; a found document becomes
 *   the choice and "Place on board" has the focus, so nothing is placed by the search alone.
 * - A story is placed whole or as one of its scenes, read from its own source.
 * - For a story on the board it offers that story's scenes alone, from the one it shows.
 * - Closed, it leaves the focus to the board.
 * - A15: no other picker's kind list has grown, and a found document is still chosen at once there.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window)) {
  if (name in globalThis) continue;
  const value = window[name];
  globalThis[name] =
    typeof value === "function" && /^[a-z]/.test(name)
      ? value.bind(window)
      : value;
}
for (const name of ["Event", "CustomEvent", "EventTarget"])
  globalThis[name] = window[name];
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
globalThis.matchMedia = window.matchMedia;
class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = NoResizeObserver;
window.ResizeObserver = NoResizeObserver;
// jsdom has no IntersectionObserver. The search modal's preview asks for one 120 ms after a result
// is shown: on a slow machine that is before the test takes the result.
globalThis.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.HTMLElement.prototype.scrollIntoView ??= () => {};
window.HTMLElement.prototype.hasPointerCapture ??= () => false;
window.HTMLElement.prototype.releasePointerCapture ??= () => {};

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TooltipProvider } = await import("@elabs-ai/components-ui");
const { documentBody, managedSession, revision, uuid } =
  await import("./helpers/managed-ui-fixtures.mjs");

const root = fileURLToPath(new URL("../../", import.meta.url));
const SELF = uuid(801);
const STORY = uuid(802);
const DIAGRAM = uuid(803);
const REVISION = uuid(804);
const AT = "2026-12-02T10:00:00.000Z";
const STORY_TEXT = readFileSync(
  `${root}tests/fixtures/stories/minimal-mixed.md`,
  "utf8",
);

const requests = [];
let answer = [];
const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", etag: '"4"' },
  });
globalThis.fetch = async (input) => {
  const url = new URL(String(input?.url ?? input), "http://localhost");
  requests.push(url);
  if (
    url.pathname === "/api/v1/search" &&
    url.searchParams.get("objective") === "reference"
  )
    return json(200, { items: answer, nextCursor: null });
  if (url.pathname === `/api/v1/documents/${STORY}`)
    return json(
      200,
      documentBody({
        id: STORY,
        kind: "story",
        title: "Launch story",
        headRevisionId: REVISION,
      }),
    );
  if (url.pathname === `/api/v1/documents/${STORY}/revisions/${REVISION}`)
    return json(
      200,
      revision({ id: REVISION, documentId: STORY, yaml: STORY_TEXT }),
    );
  return json(503, { error: "offline" });
};

const { module: ui } = await runnerImport(
  `${root}scripts/tests/fixtures/whiteboard-asset-picker-entry.ts`,
  { server: { fs: { strict: false } }, logLevel: "error" },
);
const SCENES = ui.storyOutline(STORY_TEXT).scenes.map((scene) => scene.id);

const found = (id, kind, title) => ({
  id,
  title,
  kind,
  folderId: null,
  state: "draft",
  updatedAt: AT,
  createdAt: AT,
  reference: `ws/${id}`,
  usedIn: 0,
});

let tree = null;
afterEach(async () => {
  if (tree) await act(async () => tree.unmount());
  tree = null;
  document.body.replaceChildren();
  requests.length = 0;
  answer = [];
});
const settle = (ms = 60) =>
  act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const $ = (selector) => document.querySelector(selector);

async function render(element) {
  const host = document.createElement("div");
  document.body.append(host);
  tree = createRoot(host);
  await act(async () =>
    tree.render(
      h(
        ui.GateSessionProvider,
        { value: managedSession() },
        h(TooltipProvider, null, element),
      ),
    ),
  );
  await settle();
}

async function open(props = {}) {
  const log = { picked: [], selected: [], closed: 0 };
  await render(
    h(ui.BoardPicker, {
      selfId: SELF,
      onPick: (asset) => log.picked.push(asset),
      onSelect: (asset) => log.selected.push(asset),
      onClose: () => (log.closed += 1),
      ...props,
    }),
  );
  return log;
}

async function type(text) {
  const input = $('[data-slot="reference-search"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set.call(input, text);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await settle(500);
}

/** Enter in the search modal's field: takes the first document found. */
async function takeFirst() {
  const modal = $('[data-slot="search-modal"]');
  assert.ok(modal, "typing opens the search modal");
  const input = modal.querySelector("input");
  await act(async () =>
    input.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  await settle(300);
}

const confirm = () => $('[data-slot="reference-choose"]');

/** Opens the scene list with the keyboard and takes the option at `index`. */
async function takeScene(index) {
  const trigger = $('[data-slot="choose-scene"]');
  trigger.focus();
  await act(async () =>
    trigger.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  await settle();
  const options = [...document.querySelectorAll('[role="option"]')];
  assert.equal(options.length, SCENES.length + 1);
  assert.equal(options[0].textContent, "The whole story");
  options[index].focus();
  await act(async () =>
    options[index].dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  await settle();
}

test("the board's picker has its own words, searches every kind and places only what is confirmed", async () => {
  answer = [found(DIAGRAM, "diagram", "Zebrafinch map")];
  const log = await open();
  assert.match($('[role="dialog"]').textContent, /Add Atlas asset/);
  assert.equal(
    $('[data-slot="reference-search"]').getAttribute("aria-label"),
    "Search Atlas assets…",
  );
  assert.equal(confirm().textContent, "Place on board");
  assert.equal(confirm().disabled, true);
  await type("zebrafinch");
  const asked = requests.filter((url) => url.pathname === "/api/v1/search");
  assert.ok(asked.length > 0);
  for (const { searchParams } of asked) {
    assert.deepEqual(
      searchParams.get("kinds").split(",").sort(),
      // No board shows a form (board-picker.tsx `PLACED_KINDS`, DG-590).
      ui.DOCUMENT_KINDS.filter((kind) => kind !== "form").sort(),
    );
    assert.equal(searchParams.get("target"), SELF, "the board is left out");
    assert.equal(searchParams.get("partTypes"), "asset");
  }
  await takeFirst();
  assert.ok($('[data-slot="search-modal"]') === null);
  assert.deepEqual(log.picked, [], "the search alone places nothing");
  assert.deepEqual(log.selected, [{ assetId: DIAGRAM, kind: "diagram" }]);
  assert.ok(document.activeElement === confirm(), "Enter confirms it");
  await act(async () => confirm().click());
  assert.deepEqual(log.picked, [{ assetId: DIAGRAM, kind: "diagram" }]);
  assert.equal(log.closed, 1);
});

test("a story is placed whole, or as the scene chosen from its own source", async () => {
  assert.ok(SCENES.length >= 2, "the fixture has scenes");
  answer = [found(STORY, "story", "Launch story")];
  for (const [index, part] of [
    [0, {}],
    [2, { part: SCENES[1] }],
  ]) {
    const log = await open();
    await type("launch");
    await takeFirst();
    assert.match($('[data-slot="choose-scene"]').textContent, /whole story/);
    if (index > 0) await takeScene(index);
    await act(async () => confirm().click());
    assert.deepEqual(log.picked, [{ assetId: STORY, kind: "story", ...part }]);
    // The board takes the dialog away once it has its answer.
    await act(async () => tree.unmount());
    document.body.replaceChildren();
  }
  tree = null;
});

test("Choose scene… offers that story's scenes alone, from the one it shows, and the whole story", async () => {
  const log = await open({ story: { assetId: STORY, scene: SCENES[1] } });
  await settle(100);
  assert.ok($('[data-slot="reference-search"]') === null, "nothing else");
  assert.match($('[role="dialog"]').textContent, /Choose scene/);
  assert.ok(
    $('[data-slot="choose-scene"]').textContent.includes(SCENES[1]),
    "starts at the scene it shows",
  );
  assert.equal(confirm().disabled, false);
  await takeScene(0);
  await act(async () => confirm().click());
  assert.deepEqual(log.picked, [{ assetId: STORY, kind: "story" }]);
  assert.equal(log.closed, 1);
});

test("once the dialog has closed, the board says where the focus goes", async () => {
  for (const props of [{}, { story: { assetId: STORY, scene: null } }]) {
    const board = document.createElement("button");
    const opener = document.createElement("button");
    document.body.append(opener, board);
    opener.focus();
    let asked = 0;
    await open({
      ...props,
      onCloseAutoFocus: (event) => {
        asked += 1;
        event.preventDefault();
        board.focus();
      },
    });
    assert.ok($('[role="dialog"]').contains(document.activeElement));
    // As the board does it: the dialog goes with its element.
    await act(async () => tree.unmount());
    tree = null;
    await settle();
    assert.equal(asked, 1);
    assert.ok(document.activeElement === board);
    document.body.replaceChildren();
  }
});

test("A15: in another choose-only picker a found document is chosen at once, with that picker's words", async () => {
  answer = [found(STORY, "story", "Launch story")];
  const chosen = [];
  let closed = 0;
  await render(
    h(ui.ReferencePickerDialog, {
      open: true,
      selfId: SELF,
      onClose: () => (closed += 1),
      choose: {
        kinds: ["story"],
        title: "Choose a presentation",
        onChoose: (pick) => chosen.push(pick.documentId),
      },
    }),
  );
  assert.equal(
    $('[data-slot="reference-search"]').getAttribute("aria-label"),
    "Search by title…",
  );
  assert.equal(confirm().textContent, "Choose");
  await type("launch");
  assert.equal(
    requests
      .find((url) => url.pathname === "/api/v1/search")
      .searchParams.get("kinds"),
    "story",
  );
  await takeFirst();
  assert.deepEqual(chosen, [STORY]);
  assert.equal(closed, 1);
});

test("A15: no other picker's kind list has grown, and only the board's picker asks for the new modes", () => {
  // Inserting a reference, and an element's identity.
  assert.deepEqual([...ui.PICKABLE].sort(), [
    "component",
    "diagram",
    "doc",
    "product",
    "project",
    "story",
  ]);
  assert.deepEqual(ui.IDENTITY_KINDS, ["diagram", "component", "product"]);
  assert.deepEqual(ui.LINK_KINDS, [
    "diagram",
    "doc",
    "image",
    "project",
    "product",
  ]);
  const { related, ...below } = ui.PROJECT_PICK_KINDS;
  assert.deepEqual(below, {
    image: ["image"],
    gallery: ["image"],
    about: ["doc"],
    releases: ["doc"],
    products: ["product"],
  });
  assert.deepEqual([...related].sort(), [
    "component",
    "diagram",
    "doc",
    "image",
    "product",
    "project",
    "story",
  ]);
  assert.deepEqual(ui.PRODUCT_PICK_KINDS, {
    icon: ["image"],
    illustration: ["diagram", "image"],
    documentation: ["doc"],
    presentation: ["story"],
    gallery: ["image"],
    child: ["product"],
  });

  const callers = readdirSync(`${root}src`, { recursive: true })
    .filter((file) => file.endsWith(".tsx"))
    .filter((file) =>
      readFileSync(`${root}src/${file}`, "utf8").includes(
        "<ReferencePickerDialog",
      ),
    )
    .sort();
  assert.deepEqual(callers, [
    "interaction/element-edit-modal.tsx",
    "interaction/element-links-field.tsx",
    "managed/authoring/authoring-aids.tsx",
    "managed/block-dialogs.tsx",
    "managed/block-form.tsx",
    "managed/profile/use-pick-document.tsx",
    "managed/visual-editor-inserts.tsx",
    // DG-543: merging boards picks the target board, reviewed before Next.
    "managed/whiteboard-merge/merge-dialog.tsx",
    "whiteboard/editor/board-picker.tsx",
  ]);
  for (const file of ["block-dialogs", "block-form"])
    assert.match(
      readFileSync(`${root}src/managed/${file}.tsx`, "utf8"),
      /kinds: \["diagram", "component"\]/,
      file,
    );
  // The two board pickers may review a pick; the merge one asks for boards only, no scenes.
  const boardPickers = [
    "managed/whiteboard-merge/merge-dialog.tsx",
    "whiteboard/editor/board-picker.tsx",
  ];
  const merge = readFileSync(`${root}src/${boardPickers[0]}`, "utf8");
  assert.match(merge, /kinds: \["whiteboard"\]/);
  assert.doesNotMatch(merge, /\bscenes: true/);
  for (const file of callers.filter((file) => !boardPickers.includes(file)))
    assert.doesNotMatch(
      readFileSync(`${root}src/${file}`, "utf8"),
      /\breview: true|\bscenes: true/,
      file,
    );
});
