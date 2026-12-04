// DG-514 (RS-38 contract 3): the bars the search window draws for an open kind tab come from that
// kind's series of the answer's timeline (`timeline.byKind`), so they sum to the tab's count; All
// draws the whole timeline. The whole window renders (`SearchModal`); only its time chip is a
// probe that draws the bars as text, and the client is synthetic.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import { managedSession } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
for (const key of ["window", "document"]) globalThis[key] = window[key];
for (const key of [
  "HTMLElement",
  "HTMLInputElement",
  "Element",
  "Node",
  "KeyboardEvent",
  "MouseEvent",
  "PointerEvent",
  "FocusEvent",
  "Event",
  "CustomEvent",
  "UIEvent",
  "SVGElement",
  "getComputedStyle",
  "localStorage",
  "sessionStorage",
  "customElements",
  "MutationObserver",
  "DOMRect",
])
  if (window[key]) globalThis[key] = window[key];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
globalThis.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
globalThis.matchMedia = window.matchMedia;
window.HTMLElement.prototype.scrollIntoView ??= function () {};
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);

const probe = `${root}scripts/tests/helpers/time-chip-probe.tsx`;
const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/search-modal-tab-timeline-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
      server: { fs: { strict: false } },
      plugins: [
        {
          // The window's time chip, and only the window's, is the probe.
          name: "dg-514-time-chip-probe",
          enforce: "pre",
          resolveId(source, importer) {
            if (
              source === "./time-range-popover" &&
              importer?.endsWith("/search-modal/search-modal.tsx")
            )
              return probe;
            return null;
          },
        },
      ],
    },
  )
).module;
const { act, createElement: h, createRoot } = ui;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mounted = new Set();
after(async () => {
  for (const unmount of mounted) await unmount();
});

const SESSION = managedSession();

const hit = (n, kind) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  title: `Orders ${n}`,
  kind,
  folderId: null,
  source: "publication",
  titleMatch: true,
  titleRanges: [],
  matches: [],
  tier: 0,
  parts: [],
});
// Three documents and two diagrams; each kind's series sums to its own count.
const ITEMS = [
  hit(1, "doc"),
  hit(2, "doc"),
  hit(3, "doc"),
  hit(4, "diagram"),
  hit(5, "diagram"),
];
const ANSWER = {
  items: ITEMS,
  nextCursor: null,
  stage: "all",
  counts: { all: 5, byKind: { doc: 3, diagram: 2 } },
  timeline: {
    unit: "month",
    start: "2026-09-01T00:00:00Z",
    end: "2026-12-01T00:00:00Z",
    updated: [2, 0, 3],
    created: [3, 1, 1],
    byKind: {
      doc: { updated: [1, 0, 2], created: [2, 0, 1] },
      diagram: { updated: [1, 0, 1], created: [1, 1, 0] },
    },
  },
};

/** Every other client call stays pending: the window draws without it. */
const client = new Proxy(
  {
    async searchDocuments() {
      return structuredClone(ANSWER);
    },
  },
  {
    get(target, name) {
      if (name in target) return target[name];
      if (name === "then") return undefined;
      return () => new Promise(() => {});
    },
  },
);

async function typeInto(field, text) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  ).set;
  await act(async () => {
    setter.call(field, text);
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
    await wait(200);
  });
}

async function pickTab(tab) {
  const trigger = document.querySelector(`[data-search-tab="${tab}"]`);
  assert.ok(trigger, `the ${tab} tab shows`);
  await act(async () => {
    trigger.dispatchEvent(
      new window.MouseEvent("mousedown", { bubbles: true, button: 0 }),
    );
    trigger.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    trigger.focus();
    await wait(50);
  });
  assert.equal(trigger.getAttribute("data-state"), "active", `${tab} is open`);
}

const bars = () =>
  document
    .querySelector("[data-probe-bars]")
    .textContent.split(",")
    .map(Number);
const sum = (list) => list.reduce((a, b) => a + b, 0);
const tabCount = (tab) =>
  Number(document.querySelector(`[data-search-tab="${tab}"] span`).textContent);

test("DG-514: the window's bars for an open kind tab are that kind's series and sum to its count", async () => {
  ui.configureManaged({ client });
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  const unmount = async () => {
    if (mounted.delete(unmount)) await act(async () => view.unmount());
  };
  mounted.add(unmount);
  await act(async () =>
    view.render(
      h(
        ui.GateSessionProvider,
        { value: SESSION },
        h(ui.TooltipProvider, null, h(ui.SearchModal, { onOpenSettings() {} })),
      ),
    ),
  );
  await act(async () => {
    ui.modeStore.set({ paletteOpen: true });
    await wait(50);
  });
  const field = document.querySelector('[role="dialog"] input');
  assert.ok(field, "the search window is open");
  await typeInto(field, "orders");
  // Let the real result preview settle before switching tabs, even on a fast machine.
  await act(async () => wait(200));

  assert.deepEqual(bars(), [2, 0, 3], "All draws the whole timeline");
  assert.equal(sum(bars()), tabCount("all"));

  await pickTab("doc");
  assert.deepEqual(bars(), [1, 0, 2], "Documents draws the doc series");
  assert.equal(sum(bars()), tabCount("doc"));

  await pickTab("diagram");
  assert.deepEqual(bars(), [1, 0, 1], "Diagrams draws the diagram series");
  assert.equal(sum(bars()), tabCount("diagram"));

  await pickTab("all");
  assert.deepEqual(bars(), [2, 0, 3]);
  await unmount();
});
