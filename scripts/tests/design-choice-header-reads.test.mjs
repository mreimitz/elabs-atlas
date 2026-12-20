/**
 * DG-611 (4fe5b4474): the header badge reads only the design-systems list. Opening a document
 * whose own choice names a member name issues no per-system read; the panel's hook still does.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of [
  "HTMLElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "HTMLButtonElement",
  // Radix's checkbox dispatches a DOM event on a DOM element.
  "Event",
  "HTMLFormElement",
  "HTMLIFrameElement",
  "HTMLSelectElement",
  "KeyboardEvent",
  "MouseEvent",
  "FocusEvent",
  "Element",
  "Node",
  "MutationObserver",
  "DOMRect",
  "NodeFilter",
  "CustomEvent",
])
  globalThis[name] = window[name];
// Every other DOM interface Radix and React reach for (DocumentFragment, …), without
// replacing what Node already has.
for (const name of Object.getOwnPropertyNames(window))
  if (/^[A-Z]/.test(name) && !(name in globalThis))
    globalThis[name] = window[name];
globalThis.localStorage = window.localStorage;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.CSS = { escape: (value) => value, supports: () => false };
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
globalThis.matchMedia = window.matchMedia;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});

const m = (
  await runnerImport(
    `${root}/scripts/tests/helpers/design-choice-hooks-entry.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

const SYSTEMS = [
  { id: "s1", name: "alpha", label: "Alpha" },
  { id: "s2", name: "beta", label: "Beta" },
];

/** A client fake that records every read; only the two design-system reads exist. */
function fakeClient() {
  const calls = { list: 0, member: [] };
  return {
    calls,
    client: {
      getDesignSystems: async () => {
        calls.list++;
        return { systems: SYSTEMS };
      },
      getDesignSystem: async (id) => {
        calls.member.push(id);
        return { members: [{ kind: "document-design", name: "member-x" }] };
      },
    },
  };
}

const settle = () =>
  act(async () => {
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
  });

async function mountHook(fake, Probe) {
  m.configureManaged({ client: fake.client });
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  act(() => reactRoot.render(h(Probe)));
  await settle();
  act(() => reactRoot.unmount());
  host.remove();
}

// The own choice names a member name no system is called.
const text = m.choiceWrite("", "design", "member-x");

test("the header badge hook reads the list once and no per-system data", async () => {
  const fake = fakeClient();
  function Probe() {
    m.useChosenLabel(text, "design");
    return null;
  }
  await mountHook(fake, Probe);
  assert.equal(fake.calls.list, 1, "the design-systems list is read");
  assert.deepEqual(fake.calls.member, [], "no per-system read");
});

test("the panel's hook still reads each system's members (so the zero above is meaningful)", async () => {
  const fake = fakeClient();
  function Probe() {
    m.useChoiceSystems("member-x", "design");
    return null;
  }
  await mountHook(fake, Probe);
  assert.equal(fake.calls.list, 1);
  assert.deepEqual(fake.calls.member.sort(), ["s1", "s2"]);
});
