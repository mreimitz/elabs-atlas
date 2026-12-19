// DG-285 (RS-24 "Canvas composition", A15): the canvas's craft pieces, rendered in JSDOM as
// the canvas renders them. The title card is at most 320 px and shows its title and purpose,
// with the counts and sheet cells behind a Details control; the legend starts closed and on a
// phone opens as a bottom sheet; node titles are 14 px and supporting and edge labels 12 px;
// a selected node is marked by more than colour (a heavy flush outline against the focus
// ring's gap, a dashed outline on its path); faded nodes keep their text; dots and hatch are
// lighter; and a zoomed-out camera adds no "Overview" or "Read labels" control (owner,
// 2026-11-06, GitHub #24). Rendered pixels and the phone sheet at 390 px are measured by the
// hosted walk.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM(
  "<!doctype html><html><head></head><body></body></html>",
  { pretendToBeVisual: true, url: "http://localhost/" },
);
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
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = NoResizeObserver;
window.ResizeObserver = NoResizeObserver;
window.HTMLElement.prototype.hasPointerCapture ??= () => false;
window.HTMLElement.prototype.scrollIntoView ??= () => {};

/** The window width the media queries answer for; a phone below 40rem. */
let phone = false;
window.matchMedia = (query) => ({
  matches: query.includes("max-width: 39.99rem") ? phone : false,
  media: query,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
globalThis.matchMedia = window.matchMedia;

const m = (
  await runnerImport(`${root}scripts/tests/helpers/canvas-craft-entry.ts`, {
    server: { fs: { strict: false } },
  })
).module;
const { act, createElement: h } = m;

const zone = (id, owner) => ({
  id,
  type: "arch/zone",
  position: { x: 0, y: 0 },
  data: { title: id, owner },
});

/** Render `element` inside a flow provider holding `nodes`; returns the host and the store. */
async function mount(element, nodes = []) {
  const host = document.createElement("div");
  document.body.append(host);
  const view = m.createRoot(host);
  let store;
  function Capture() {
    store = m.useStoreApi();
    return null;
  }
  await act(async () =>
    view.render(
      h(m.ReactFlowProvider, { initialNodes: nodes }, h(Capture), element),
    ),
  );
  return {
    host,
    store: () => store,
    async close() {
      await act(async () => view.unmount());
      host.remove();
    },
  };
}

/** DG-164 S5: a labelled control that is not the accent is the gray plate: `bg-secondary`, no
 * border, no outline, never the ghost's bare hover. */
function assertGrayPlate(button, name) {
  assert.ok(button, `${name} renders`);
  const classes = button.className;
  assert.match(
    classes,
    /(?<![-:\w])bg-secondary(?![-/\w])/,
    `${name} is the gray plate`,
  );
  assert.doesNotMatch(classes, /(^| )border( |$)/, `${name} has no border`);
  assert.doesNotMatch(
    classes,
    /(^| )hover:bg-accent( |$)/,
    `${name} is no ghost`,
  );
}

const click = (el) =>
  act(async () => {
    el.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });

test("the title card is capped at 320 px and keeps its counts behind Details", async () => {
  const card = await mount(
    h(m.TitleBlock, {
      title: "Checkout",
      description: "How an order reaches the warehouse.",
      meta: "Atlas · 3 nodes · 2 flows",
    }),
  );
  try {
    const panel = card.host.querySelector('[data-slot="diagram-title"]');
    assert.ok(panel, "the title card renders");
    assert.match(panel.className, /max-w-\[min\(320px,calc\(100%-2rem\)\)\]/);
    const purpose = card.host.querySelector(
      '[data-slot="diagram-title-purpose"]',
    );
    assert.equal(purpose.textContent, "How an order reaches the warehouse.");
    assert.match(purpose.className, /line-clamp-2/, "a compact purpose");
    const toggle = card.host.querySelector(
      '[data-slot="diagram-title-details-toggle"]',
    );
    assert.ok(toggle, "a Details control");
    assert.match(toggle.textContent, new RegExp(m.TITLE_LABELS.details));
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.equal(toggle.getAttribute("data-diagram-export"), "exclude");
    const details = card.host.querySelector(
      `[id="${toggle.getAttribute("aria-controls")}"]`,
    );
    assert.equal(details?.dataset.slot, "diagram-title-details");
    assert.equal(details.hidden, true, "the counts wait behind Details");
    assert.match(details.textContent, /3 nodes/);
    await click(toggle);
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    assert.equal(details.hidden, false, "Details shows the counts");
    assert.doesNotMatch(purpose.className, /line-clamp-2/);
    await click(toggle);
    assert.equal(details.hidden, true, "and folds them away again");
  } finally {
    await card.close();
  }
});

test("a figure picture shows its details without a control", async () => {
  const card = await mount(
    h(m.TitleBlock, { title: "Figure", meta: "Atlas · 1 node", picture: true }),
  );
  try {
    assert.equal(
      card.host.querySelector('[data-slot="diagram-title-details-toggle"]'),
      null,
    );
    const details = card.host.querySelector(
      '[data-slot="diagram-title-details"]',
    );
    assert.equal(details.hidden, false);
  } finally {
    await card.close();
  }
});

test("the legend starts closed and its row is 32 px, 44 px under a coarse pointer", async () => {
  phone = false;
  sessionStorage.clear();
  const nodes = [zone("a", "customer"), zone("b", "saas")];
  const legend = await mount(h(m.DiagramLegend, { mode: "auto" }), nodes);
  try {
    const trigger = legend.host.querySelector(
      '[data-slot="diagram-legend-trigger"]',
    );
    assert.ok(trigger, "the legend renders for two owners");
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    assert.match(trigger.className, /(^| )h-8( |$)/);
    assert.match(trigger.className, /\[@media\(pointer:coarse\)\]:h-11/);
    assert.equal(
      document.querySelector('[data-slot="diagram-legend-sheet"]'),
      null,
    );
    await click(trigger);
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
  } finally {
    await legend.close();
    sessionStorage.clear();
  }
});

test("DG-164 S5: the canvas's labelled controls are the gray plate: Details, Legend, Exit presentation", async () => {
  phone = false;
  sessionStorage.clear();
  const card = await mount(
    h(m.TitleBlock, {
      title: "Checkout",
      description: "How an order reaches the warehouse.",
      meta: "Atlas · 3 nodes · 2 flows",
    }),
  );
  try {
    assertGrayPlate(
      card.host.querySelector('[data-slot="diagram-title-details-toggle"]'),
      "Details",
    );
  } finally {
    await card.close();
  }
  for (const onPhone of [false, true]) {
    phone = onPhone;
    const nodes = [zone("a", "customer"), zone("b", "saas")];
    const legend = await mount(h(m.DiagramLegend, { mode: "auto" }), nodes);
    try {
      assertGrayPlate(
        legend.host.querySelector('[data-slot="diagram-legend-trigger"]'),
        onPhone ? "Legend (phone)" : "Legend",
      );
    } finally {
      await legend.close();
    }
  }
  phone = false;
  const exit = await mount(h(m.ExitButton));
  try {
    const button = exit.host.querySelector("button");
    assert.equal(button?.textContent, "Exit presentation");
    assertGrayPlate(button, "Exit presentation");
  } finally {
    await exit.close();
  }
});

test("on a phone the legend opens as a bottom sheet, never by itself", async () => {
  phone = true;
  sessionStorage.setItem("diagram-legend-open", "true");
  const nodes = [zone("a", "customer"), zone("b", "saas")];
  const legend = await mount(h(m.DiagramLegend, { mode: "auto" }), nodes);
  try {
    assert.equal(
      document.querySelector('[data-slot="diagram-legend-sheet"]'),
      null,
      "a kept choice opens no sheet",
    );
    const trigger = legend.host.querySelector(
      '[data-slot="diagram-legend-trigger"]',
    );
    assert.equal(trigger.getAttribute("aria-haspopup"), "dialog");
    await click(trigger);
    const sheet = document.querySelector('[data-slot="diagram-legend-sheet"]');
    assert.ok(sheet, "the sheet opens");
    assert.equal(sheet.getAttribute("role"), "dialog");
    assert.match(sheet.textContent, /Legend/);
    assert.match(sheet.textContent, /Customer/i, "it holds the legend rows");
    assert.match(sheet.className, /max-h-\[70dvh\]/);
  } finally {
    await legend.close();
    phone = false;
    sessionStorage.clear();
  }
});

test("node titles are 14 px, supporting and edge labels 12 px", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  for (const variant of ["icon", "card"]) {
    const html = renderToStaticMarkup(
      h(m.ArchNodeLayout, {
        kind: "service",
        variant,
        data: { title: "Orders", subtitle: "Order API" },
        tone: "neutral",
        emphasis: "default",
      }),
    );
    const doc = new JSDOM(html).window.document;
    const title = [...doc.querySelectorAll("div")].find(
      (el) => el.textContent === "Orders",
    );
    const subtitle = [...doc.querySelectorAll("div")].find(
      (el) => el.textContent === "Order API",
    );
    assert.match(title.className, /(^| )text-body( |$)/, `${variant} title`);
    assert.match(subtitle.className, /(^| )text-meta( |$)/, `${variant} sub`);
  }
  assert.match(m.CLUSTER_CLASS.label, /(^| )text-meta( |$)/);
  assert.doesNotMatch(m.CLUSTER_CLASS.label, /text-caption/);
});

test("a selected node is marked by a flush outline, apart from the focus ring", async () => {
  const cards = await mount(
    h(m.FlowNodeCard, { selected: true, "data-testid": "on" }, "A"),
  );
  try {
    const on = cards.host.querySelector('[data-testid="on"]');
    assert.match(on.className, /focus-ring-static/, "focus keeps its gap ring");
  } finally {
    await cards.close();
  }
  const css = readFileSync(`${root}src/index.css`, "utf8");
  assert.match(
    css,
    /\.react-flow__node\.hl-selected > \* \{\s*outline: 3px solid var\(--primary-text\);\s*outline-offset: 0;/,
    "the selection outline sits flush, unlike the focus ring's gap",
  );
  assert.match(
    css,
    /\.react-flow__node\.hl-path > \* \{\s*outline: 2px dashed /,
    "a node on the path is dashed, not only paler",
  );
  assert.doesNotMatch(
    css,
    /\.react-flow__node\.hl-faded \{\s*opacity:/,
    "a faded node keeps its text contrast",
  );
});

test("the dot ground and the zone hatch are lighter", () => {
  const css = readFileSync(`${root}src/index.css`, "utf8");
  assert.match(
    css,
    /--dot-ground-ink: color-mix\(in oklab, var\(--foreground\) 28%, transparent\);/,
  );
  const dots = readFileSync(`${root}src/ground/dot-ground.tsx`, "utf8");
  assert.match(dots, /gap=\{16\}/, "the owner's pitch is kept");
  assert.match(dots, /size=\{1\.25\}/);
  const hatch = m.zoneBodyVariants({ owner: "saas" });
  assert.match(hatch, /bg-hairline-hatch/);
  assert.match(hatch, /\[--hairline-hatch-pitch:9px\]/);
  assert.match(hatch, /before:opacity-70/);
  assert.doesNotMatch(hatch, /--hairline-hatch-ink/, "the token ink is kept");
});

test("zoomed out, the navigation adds no Overview or Read labels control", async () => {
  const nav = await mount(h(m.CanvasNavigation, {}));
  try {
    const store = nav.store();
    await act(async () =>
      store.setState({ width: 800, height: 600, transform: [0, 0, 0.3] }),
    );
    assert.equal(
      nav.host.querySelector('[data-slot="canvas-overview"]'),
      null,
      "no overview chip at 30 %",
    );
    assert.doesNotMatch(nav.host.textContent, /Overview|Read labels/);
    assert.ok(
      nav.host.querySelector('[data-slot="zoom-controls"]'),
      "the zoom and fit controls stay",
    );
  } finally {
    await nav.close();
  }
});
