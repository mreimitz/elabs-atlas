// The pack test kit's DOM document (test-kit/render.mjs, `mountDom`): a jsdom window installed
// as the global scope the way the core tests' DOM helpers install it, and every global it set
// put back when it closes. Kit-internal.
import { createHook } from "node:async_hooks";
import { createRequire } from "node:module";
import {
  setImmediate as nodeSetImmediate,
  setTimeout as nodeSetTimeout,
} from "node:timers";

const require = createRequire(import.meta.url);

/**
 * Notes every one-shot Node timer (`setTimeout`, global or from `node:timers`) started from now
 * on until `stop()`, through an async hook rather than by replacing the global `setTimeout`, so a
 * timer override (`mock.timers` of `node:test`, for one) stays as the check set it. Returns
 * `{ wait(deadline), stop() }`: `await wait(deadline)` waits until every noted timer due by
 * `deadline` (`performance.now()` time) has run or been cleared, the ones they start included.
 *
 * It reads Node's timer fields: `_idleTimeout` (the delay Node uses), `_repeat` (set for an
 * interval) and `_destroyed` (true once the timer ran or was cleared); a timer without them is
 * not noted.
 */
export function noteTimers() {
  const timers = new Map();
  const hook = createHook({
    init(asyncId, type, triggerAsyncId, timer) {
      if (type !== "Timeout" || timer._repeat != null) return;
      if (typeof timer._destroyed !== "boolean") return;
      const after = timer._idleTimeout;
      timers.set(timer, performance.now() + (after >= 1 ? after : 1));
    },
  }).enable();
  return {
    async wait(deadline) {
      for (let waited = -Infinity; ;) {
        let latest = -Infinity;
        for (const [timer, due] of timers)
          if (timer._destroyed) timers.delete(timer);
          else if (due <= deadline && due > latest) latest = due;
        // A timer still there once its time passed (stopped through its own `close()`, or held
        // by a timer override) is not waited for again.
        if (latest === -Infinity || latest <= waited) return;
        await new Promise((done) =>
          nodeSetTimeout(done, Math.max(0, latest - performance.now()) + 1),
        );
        await new Promise((done) => nodeSetImmediate(done));
        waited = latest;
      }
    },
    stop() {
      hook.disable();
      timers.clear();
    },
  };
}

/** Window parts set as globals even where Node has its own (what jsdom dispatches must win). */
const WINDOW_GLOBALS = [
  "window",
  "document",
  "HTMLElement",
  "Element",
  "Node",
  "Event",
  "CustomEvent",
  "KeyboardEvent",
  "MouseEvent",
  "FocusEvent",
];

/** What a document editor (Milkdown, ProseMirror) also needs from the window. */
const EDITOR_GLOBALS = [
  "navigator",
  "Text",
  "DocumentFragment",
  "MutationObserver",
  "DOMParser",
  "XMLSerializer",
  "Range",
  "Selection",
  "InputEvent",
  "ClipboardEvent",
  "DragEvent",
];

const noLayoutRect = () => ({
  x: 0,
  y: 0,
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  width: 0,
  height: 0,
  toJSON() {},
});

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

class DOMMatrixReadOnlyStub {
  constructor() {
    this.m22 = 1;
  }
}

const matchMediaStub = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});

/**
 * A jsdom window at `url`, installed as the global scope; `editor` adds what a document editor
 * needs. Returns `{ window, endWindowTimers, restore }`: `endWindowTimers()` ends the window's
 * own timers (`window.setTimeout`, `window.setInterval`) and leaves it open; `restore()` closes
 * the window and puts every global it set back as it was.
 */
export function installWindow({ url, editor }) {
  const { JSDOM } = require("jsdom");
  const dom = new JSDOM(
    editor
      ? "<!doctype html><html><body><div id=root></div></body></html>"
      : "<!doctype html><html><body></body></html>",
    { pretendToBeVisual: true, url },
  );
  const { window } = dom;
  const saved = new Map();
  const set = (key, value) => {
    if (!saved.has(key))
      saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      value,
      configurable: true,
      writable: true,
      enumerable: true,
    });
  };
  const endWindowTimers = () => {
    // jsdom runs each window timer through a Node timer, and its handles count up from 1, so
    // clearing every handle up to a new one's stops them all (and their Node timers).
    const last = window.setTimeout(() => {}, 0);
    for (let handle = 1; handle <= last; handle += 1)
      window.clearTimeout(handle);
  };
  const restore = () => {
    window.close();
    for (const [key, descriptor] of [...saved].reverse())
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    saved.clear();
  };
  try {
    // Every window part Node lacks, then those that must be the window's.
    for (const key of Object.getOwnPropertyNames(window)) {
      if (key in globalThis) continue;
      try {
        set(key, window[key]);
      } catch {
        // A read-only global Node already owns.
      }
    }
    for (const key of [...WINDOW_GLOBALS, ...(editor ? EDITOR_GLOBALS : [])])
      if (key in window) set(key, window[key]);
    for (const key of [
      "getComputedStyle",
      "requestAnimationFrame",
      "cancelAnimationFrame",
      // A document editor's timers listen on the global scope, as on a browser's window.
      ...(editor
        ? ["addEventListener", "removeEventListener", "dispatchEvent"]
        : []),
    ])
      set(key, window[key].bind(window));
    // What jsdom lacks and the app's components read: CSS.escape, layout observers, media queries.
    if (!globalThis.CSS)
      set("CSS", {
        escape: (value) => value.replace(/["\\]/g, "\\$&"),
        supports: () => false,
      });
    window.ResizeObserver ??= ResizeObserverStub;
    if (!globalThis.ResizeObserver) set("ResizeObserver", ResizeObserverStub);
    if (!globalThis.DOMMatrixReadOnly)
      set("DOMMatrixReadOnly", DOMMatrixReadOnlyStub);
    window.matchMedia ??= matchMediaStub;
    set("matchMedia", window.matchMedia);
    window.HTMLElement.prototype.scrollIntoView ??= () => undefined;
    if (editor) {
      // ProseMirror asks these of the view's element; jsdom has no layout.
      window.HTMLElement.prototype.getClientRects = () => [];
      window.HTMLElement.prototype.getBoundingClientRect = noLayoutRect;
      window.Range.prototype.getClientRects = () => [];
      window.Range.prototype.getBoundingClientRect = noLayoutRect;
    }
    set("IS_REACT_ACT_ENVIRONMENT", true);
  } catch (error) {
    // Partly installed: put back what was set before the caller sees the error.
    restore();
    throw error;
  }
  return { window, endWindowTimers, restore };
}
