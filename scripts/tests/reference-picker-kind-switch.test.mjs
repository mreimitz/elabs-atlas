/**
 * DG-359: the reference picker's kind switch stays inside its column. With eight kinds (All to
 * Icons; nine since DG-554 added Charts) the segmented switch is wider than the list's two-fifths column of the 64rem dialog,
 * and wider than a phone's sheet. Unwrapped, its last segments (Catalog, Icons) lay under the
 * preview pane beside it, which took their clicks: a mouse could not reach the Icons view
 * (`iconBrowserWalk` in the hosted walk). The switch is rendered from the real panel; jsdom has no
 * layout, so this checks that the switch may wrap and is held to its column's width, and the walk
 * checks the click itself.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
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
// No server here: every read is refused, so each list shows its failed state.
globalThis.fetch = async () =>
  new Response(JSON.stringify({ error: "offline" }), {
    status: 503,
    headers: { "content-type": "application/json" },
  });

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const root = fileURLToPath(new URL("../../", import.meta.url));
const { ReferencePickerPanel } = (
  await runnerImport(
    `${root}src/managed/reference-picker/reference-picker-dialog.tsx`,
    { server: { fs: { strict: false } }, logLevel: "error" },
  )
).module;

const host = document.createElement("div");
document.body.append(host);
const tree = createRoot(host);
after(() => act(async () => tree.unmount()));

const render = (props) =>
  act(async () => {
    tree.render(
      h(ReferencePickerPanel, { selfId: null, onChoice() {}, ...props }),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

/** The kind switch that holds this segment. */
const kindSwitch = (segment) => {
  const item = host.querySelector(`[data-filter="${segment}"]`);
  assert.ok(item, `the ${segment} segment is drawn`);
  const group = item.closest('[role="radiogroup"]');
  assert.ok(group, "the segments sit in one group");
  return group;
};

const assertWraps = (group) => {
  const classes = group.className.split(/\s+/);
  assert.ok(
    classes.includes("flex-wrap"),
    `the kind switch wraps onto a second row (classes: ${group.className})`,
  );
  assert.ok(
    classes.includes("max-w-full"),
    `the kind switch is never wider than its column (classes: ${group.className})`,
  );
  assert.ok(
    !classes.includes("flex-nowrap"),
    "nothing later in the class list stops the wrap",
  );
};

test("the insert picker's ten-kind switch wraps inside the list column", async () => {
  await render({});
  const group = kindSwitch("icons");
  assert.equal(
    group.querySelectorAll("[data-filter]").length,
    10,
    "All, Diagrams, Documents, Stories, Projects, Products, Charts, Whiteboards (DG-540), Catalog and Icons",
  );
  assertWraps(group);
  const column = group.closest('[data-slot="reference-step-choose"]');
  assert.ok(column, "the switch sits in the list column");
  assert.match(
    column.className,
    /md:w-2\/5/,
    "the list column is two-fifths wide beside the preview",
  );
});

// DG-540: a slide places no whiteboard, so a presentation's picker has no Whiteboards view.
test("a slide's picker shows no Whiteboards view", async () => {
  await render({ slide: true });
  const group = kindSwitch("icons");
  assert.equal(group.querySelectorAll('[data-filter="whiteboard"]').length, 0);
  assert.equal(group.querySelectorAll("[data-filter]").length, 9);
  await render({});
  assert.equal(
    kindSwitch("icons").querySelectorAll('[data-filter="whiteboard"]').length,
    1,
  );
});

test("the element identity picker's switch wraps the same way", async () => {
  await render({ identity: {} });
  assertWraps(kindSwitch("catalog"));
});
