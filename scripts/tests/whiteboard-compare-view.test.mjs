/**
 * DG-541: the side-by-side view of two versions of a board (`src/whiteboard/compare/
 * board-compare.tsx`), mounted in jsdom: what each pane outlines, picking removed things by click
 * and key, the one camera, and the picture of a single version (`board-picture.tsx`). How it looks
 * is proved in the browser by `whiteboardReviewWalk`.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ENTRY = "virtual:whiteboard-compare-view-test";
const BOARD = "00000000-0000-4000-8000-000000000541";

let window;
let React;
let client;
let server;
let m;

before(async () => {
  window = installEditorDom({ url: "http://localhost/" });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.HTMLInputElement ??= window.HTMLInputElement;
  globalThis.HTMLTextAreaElement ??= window.HTMLTextAreaElement;
  // jsdom lays nothing out: every pane is 500 by 400.
  for (const [key, value] of [
    ["clientWidth", 500],
    ["clientHeight", 400],
  ])
    Object.defineProperty(window.HTMLElement.prototype, key, {
      configurable: true,
      get: () => value,
    });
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
                `export { default as BoardCompare } from "${root}src/whiteboard/compare/board-compare.tsx";`,
                `export { default as BoardPicture } from "${root}src/whiteboard/compare/board-picture.tsx";`,
              ].join("\n")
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
});

let mounted = null;
afterEach(async () => {
  const last = mounted;
  mounted = null;
  if (last) await React.act(() => last.unmount());
});
after(async () => {
  await server?.close();
  window?.close();
});

const board = (objects) =>
  ["whiteboard: 1", "title: Plan", "objects:"]
    .concat(objects.map((line) => `  - {${line}}`))
    .concat("")
    .join("\n");
const shape = (id, x, y = 0) =>
  `id: ${id}, type: shape, shape: rect, box: {x: ${x}, y: ${y}, w: 100, h: 80}`;
const KEPT = shape("r4", 0, 300);
const GROUP = [
  shape("r1", 0),
  shape("r2", 200),
  "id: g1, type: group, members: [r1, r2]",
];
const LONE = shape("r5", 400);
const before_ = board([KEPT, ...GROUP, LONE]);
const after_ = board([KEPT, shape("n1", 600, 300)]);

async function mount(Component, props) {
  document.getElementById("root").innerHTML = "";
  const host = document.createElement("div");
  document.getElementById("root").append(host);
  mounted = client.createRoot(host);
  const draw = (next) =>
    React.act(() =>
      mounted.render(React.createElement(Component, { ...props, ...next })),
    );
  await draw({});
  return { host, draw };
}
const compare = (props) =>
  mount(m.BoardCompare, {
    boardId: BOARD,
    left: { text: before_, name: "Left" },
    right: { text: after_, name: "Right" },
    ...props,
  });

const pane = (host, side) =>
  host.querySelector(
    `[data-slot="board-compare-pane"][data-side="${side}"] [data-slot="board-pane"]`,
  );
const marks = (element) =>
  [...element.querySelectorAll("[data-compare-mark]")].map((mark) => [
    mark.getAttribute("data-mark-id"),
    mark.getAttribute("data-compare-mark"),
    mark.tagName.toLowerCase(),
  ]);
const camera = (element) =>
  element
    .querySelector('[data-slot="board-pane-camera"]')
    .getAttribute("transform");
const press = (element, key) =>
  React.act(() =>
    element.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
const click = (element) => React.act(() => element.click());

test("each pane outlines its changes; only a removed thing on the left is a button", async () => {
  const { host } = await compare({ onRestore: () => undefined });
  assert.deepEqual(marks(pane(host, "left")), [
    ["g1", "removed", "button"],
    ["r5", "removed", "button"],
  ]);
  assert.deepEqual(marks(pane(host, "right")), [
    ["g1", "removed", "div"],
    ["r5", "removed", "div"],
    ["n1", "added", "div"],
  ]);
  // The list J and K step through says each change in words.
  const listed = [...host.querySelectorAll("[data-change-item]")];
  assert.deepEqual(
    listed.map((item) => item.textContent.split(":")[0]),
    ["Removed", "Removed", "Added"],
  );
});

test("picked things are counted and restored in outline order", async () => {
  const asked = [];
  const { host } = await compare({ onRestore: (ids) => asked.push(ids) });
  const restore = host.querySelector('[data-slot="board-compare-restore"]');
  assert.equal(restore.disabled, true);
  assert.equal(restore.textContent, "Restore selected");
  const [group, lone] = pane(host, "left").querySelectorAll("button");
  await click(lone);
  await click(group);
  assert.equal(group.getAttribute("aria-pressed"), "true");
  assert.equal(restore.textContent, "Restore selected (2)");
  await click(restore);
  assert.deepEqual(asked, [["g1", "r5"]]);
  await click(group);
  assert.equal(group.getAttribute("aria-pressed"), "false");
  assert.equal(restore.textContent, "Restore selected (1)");
});

test("another pair of versions starts with nothing picked", async () => {
  const { host, draw } = await compare({ onRestore: () => undefined });
  await click(pane(host, "left").querySelector("button"));
  await draw({ right: { text: board([KEPT]), name: "Right" } });
  const restore = host.querySelector('[data-slot="board-compare-restore"]');
  assert.equal(restore.textContent, "Restore selected");
  assert.equal(restore.disabled, true);
});

test("without the right to restore, nothing can be picked", async () => {
  const { host, draw } = await compare({});
  assert.equal(pane(host, "left").querySelector("button"), null);
  assert.equal(host.querySelector('[data-slot="board-compare-restore"]'), null);
  // Versions that differ by additions only have nothing to bring back either.
  await draw({
    left: { text: board([KEPT]), name: "Left" },
    onRestore: () => undefined,
  });
  assert.equal(host.querySelector('[data-slot="board-compare-restore"]'), null);
});

test("both panes show the same spot, whichever is moved", async () => {
  const { host } = await compare({});
  const left = pane(host, "left");
  const right = pane(host, "right");
  const home = camera(left);
  assert.notEqual(home, "translate(0 0) scale(1)");
  assert.equal(camera(right), home);
  await press(right, "ArrowRight");
  const moved = camera(right);
  assert.notEqual(moved, home);
  assert.equal(camera(left), moved);
  await press(left, "+");
  assert.notEqual(camera(left), moved);
  assert.equal(camera(right), camera(left));
  await press(left, "0");
  assert.equal(camera(left), home);
  // J and K are the dialog's.
  let heard = 0;
  host.addEventListener("keydown", (event) => {
    if (!event.defaultPrevented) heard += 1;
  });
  await press(left, "j");
  assert.equal(heard, 1);
  assert.equal(camera(left), home);
});

test("stepping to a change brings it into view in both panes", async () => {
  const { host, draw } = await compare({});
  const left = pane(host, "left");
  for (let i = 0; i < 12; i += 1) await press(left, "+");
  const zoomed = camera(left);
  await draw({ current: 2 });
  assert.notEqual(camera(left), zoomed);
  assert.equal(camera(left), camera(pane(host, "right")));
  const current = host.querySelectorAll("[data-compare-current]");
  assert.deepEqual(
    [...current].map((mark) => mark.getAttribute("data-mark-id")),
    ["n1"],
  );
});

test("a version that does not read as a board says so beside the other one", async () => {
  const { host } = await compare({
    right: { text: "whiteboard: 9", name: "Right" },
  });
  assert.ok(pane(host, "left"));
  assert.equal(pane(host, "right"), null);
  // The one board that is drawn keeps the zoom control.
  assert.ok(host.querySelector('[data-slot="whiteboard-zoom"]'));
  assert.match(host.textContent, /This version could not be drawn\./);
});

test("one version is drawn alone, with no outline and nothing to pick", async () => {
  const { host } = await mount(m.BoardPicture, {
    boardId: BOARD,
    text: before_,
    label: "Plan",
  });
  const picture = host.querySelector('[data-slot="board-pane"]');
  assert.equal(picture.getAttribute("aria-label"), "Plan");
  assert.ok(
    picture.querySelector('[data-slot="board-pane-camera"]').childElementCount >
      0,
  );
  assert.equal(host.querySelector("[data-compare-mark]"), null);
});
