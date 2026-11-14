/**
 * The jsdom globals and the SSR server scripts/tests/story-studio-*.test.mjs share (the pattern
 * of story-route-modes.test.mjs): `loadStudio()` returns the studio entry's exports and a close.
 */
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

export function installDom() {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    pretendToBeVisual: true,
    url: "http://localhost/",
  });
  const { window } = dom;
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
  globalThis.KeyboardEvent = window.KeyboardEvent;
  globalThis.MouseEvent = window.MouseEvent;
  globalThis.getComputedStyle = window.getComputedStyle.bind(window);
  globalThis.CSS ??= {
    escape: (value) => value.replace(/["\\]/g, "\\$&"),
    supports: () => false,
  };
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.DOMMatrixReadOnly ??= class {
    constructor() {
      this.m22 = 1;
    }
  };
  window.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  });
  globalThis.matchMedia = window.matchMedia;
  window.HTMLElement.prototype.scrollIntoView ??= () => undefined;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  return dom;
}

export async function loadStudio() {
  installDom();
  const { ssrTestServer } = await import("./vite-server.mjs");
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  // Vite cannot transform a stylesheet here: a `.css` import loads as an empty module.
  const noCss = {
    name: "story-studio-no-css",
    enforce: "pre",
    resolveId: (id) => (id.endsWith(".css") ? "\0story-studio-css" : null),
    load: (id) => (id === "\0story-studio-css" ? "export default '';" : null),
  };
  const server = await ssrTestServer(root, { plugins: [noCss] });
  const studio = await server.ssrLoadModule(
    "/scripts/tests/helpers/story-studio-entry.ts",
  );
  return { studio, close: () => server.close() };
}
