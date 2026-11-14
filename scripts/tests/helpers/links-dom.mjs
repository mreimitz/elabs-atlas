/**
 * DG-283: the jsdom page the link layer tests run in, at `https://atlas.test/`, with the browser
 * parts Radix's popover and dialog read (ResizeObserver, matchMedia), and the layer loaded in one
 * module graph (`links-entry.ts`) by a Vite test server.
 */
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

export const ORIGIN = "https://atlas.test";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: `${ORIGIN}/`,
});
export const { window } = dom;
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.Event = window.Event;
globalThis.CustomEvent = window.CustomEvent;
globalThis.MouseEvent = window.MouseEvent;
globalThis.KeyboardEvent = window.KeyboardEvent;
globalThis.FocusEvent = window.FocusEvent;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.CSS ??= { escape: (value) => value.replace(/["\\]/g, "\\$&") };
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
window.ResizeObserver ??= ResizeObserverStub;
globalThis.ResizeObserver ??= ResizeObserverStub;
window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
globalThis.matchMedia ??= window.matchMedia;
const storage = new Map();
globalThis.localStorage ??= {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};

// A server, not `runnerImport`: the Preview modal loads its asset view on demand (`React.lazy`),
// which needs the module graph still open. Each test file closes it in `after`.
const { ssrTestServer } = await import("./vite-server.mjs");
const root = fileURLToPath(new URL("../../../", import.meta.url));
export const server = await ssrTestServer(root);
export const links = await server.ssrLoadModule(
  `${root}scripts/tests/helpers/links-entry.ts`,
);
links.setManagedRoutes(true);
