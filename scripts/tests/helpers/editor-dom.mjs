/**
 * DG-158: a jsdom window as the global scope, enough for Milkdown and ProseMirror to mount a
 * view in a Node test. Returns the window; `close()` it when the test file ends. Without a `url` the
 * page is `about:blank`, whose history takes no new address.
 */
import { JSDOM } from "jsdom";

export function installEditorDom({ url } = {}) {
  const dom = new JSDOM(
    "<!doctype html><html><body><div id=root></div></body></html>",
    { pretendToBeVisual: true, url },
  );
  const { window } = dom;
  for (const key of [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "Element",
    "Node",
    "Text",
    "DocumentFragment",
    "MutationObserver",
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "DOMParser",
    "XMLSerializer",
    "Range",
    "Selection",
    "KeyboardEvent",
    "MouseEvent",
    "InputEvent",
    "ClipboardEvent",
    "DragEvent",
    "CustomEvent",
    "Event",
  ])
    // Node has its own Event, CustomEvent and navigator; the window's must win so that what
    // Milkdown dispatches is what jsdom accepts.
    if (key in window)
      Object.defineProperty(globalThis, key, {
        value: window[key],
        configurable: true,
        writable: true,
      });
  // Milkdown's timers listen on the global scope, as a browser's window.
  for (const key of [
    "addEventListener",
    "removeEventListener",
    "dispatchEvent",
  ])
    Object.defineProperty(globalThis, key, {
      value: window[key].bind(window),
      configurable: true,
      writable: true,
    });
  // ProseMirror asks these of the view's element; jsdom has no layout.
  const rect = () => ({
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
  window.HTMLElement.prototype.getClientRects = () => [];
  window.HTMLElement.prototype.getBoundingClientRect = rect;
  window.Range.prototype.getClientRects = () => [];
  window.Range.prototype.getBoundingClientRect = rect;
  return window;
}
