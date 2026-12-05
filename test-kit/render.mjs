// The pack test kit's rendering (docs/organization-pack.md, "The pack test kit", "Rendering"):
// server-side and DOM rendering of a surface with the kit's providers, and the few React names
// a check needs, taken from the kit's own React so elements and components share one instance.
//
// One React: a Vite test server (`testServer()`) runs a source module's packages as Node's own
// (it does not bundle them), so the React, React DOM and provider packages a loaded component
// imports are the very ones the kit loads. Importing the kit loads React only: React DOM, jsdom
// and the provider packages load on first use, the providers after `mountDom` installed its
// window (test-kit/render/providers.mjs says why).
import { createRequire } from "node:module";
import { setTimeout as nodeSetTimeout } from "node:timers";
import { act } from "react";
import { PackTestKitError } from "./errors.mjs";
import { installWindow, noteTimers } from "./render/dom.mjs";
import {
  KIT_PROVIDERS,
  loadProviders,
  loadedWithoutDom,
  radixFoundDom,
  withProviders,
} from "./render/providers.mjs";

export { createElement, act, useState } from "react";

const require = createRequire(import.meta.url);

/**
 * The kit's default providers, a frozen list of components, outermost first: the design
 * system's theme provider (theme context only: it reads and stores no preference and writes
 * nothing to the page), the UI package's tooltip provider, and React Flow's provider. Each
 * renders the real provider, which `renderMarkup` and `mountDom` load before rendering.
 */
export const kitProviders = KIT_PROVIDERS;

/** `providers`, checked, with the real kit providers loaded when the list holds one. */
async function ready(providers) {
  withProviders(null, providers);
  if (providers.some((provider) => KIT_PROVIDERS.includes(provider)))
    await loadProviders();
}

/**
 * `element`'s server-rendered static markup (React DOM's `renderToStaticMarkup`), wrapped in
 * `providers` (a list of components, outermost first; `kitProviders` by default, `[]` for none).
 * None of the kit's providers adds markup of its own. Async: the providers load on first use.
 */
export async function renderMarkup(element, { providers = kitProviders } = {}) {
  await ready(providers);
  const { renderToStaticMarkup } = require("react-dom/server");
  return renderToStaticMarkup(withProviders(element, providers));
}

/** The DOM document mountDom opened and has not closed yet (one at a time: it owns the globals). */
let open = null;

/** Rounds of the event loop `close()` lets run after unmounting, before it closes the window. */
const SETTLE_ROUNDS = 5;

/**
 * How long after it was called `close()` keeps the globals installed at most, for Node timers
 * started while it runs (a component's cleanup timer, for one), in milliseconds.
 */
const TIMER_BOUND_MS = 1000;

/** Lets timers and immediates an unmount queued (Radix's focus scope, for one) run while the window is still installed. */
async function settle() {
  for (let round = 0; round < SETTLE_ROUNDS; round += 1) {
    await new Promise((done) => nodeSetTimeout(done, 0));
    await new Promise((done) => setImmediate(done));
  }
}

let warnedLoadedWithoutDom = false;

/**
 * A jsdom document at `url` (default `http://localhost/`), installed as the global scope as the
 * core tests' DOM helpers install it; `editor` adds what a document editor (Milkdown,
 * ProseMirror) needs. Async: `await mountDom()` installs the window, then loads React DOM and the
 * kit's providers, so Radix and React Flow find a DOM. Returns `{ window, document, render, act,
 * unmount, close }`:
 * `await render(element, { providers? })` mounts the element in a new container under `body`
 * with the kit's providers (as `renderMarkup`) and settles it, returning `{ container,
 * rerender(element), unmount() }`; `unmount()` unmounts everything rendered; `await close()`
 * unmounts, lets the work unmounting queued run, closes the window and puts every global back as
 * it was. One document at a time.
 *
 * What `close()` guarantees: the work unmounting queued runs while the window is installed (five
 * rounds of the event loop); then the window's own timers (`window.setTimeout`,
 * `window.setInterval`) end, and the window and the globals stay until every one-shot Node timer
 * started while `close()` runs (a component's cleanup timer, and the timers those start, from
 * the global `setTimeout` or `node:timers`) has run or been cleared, waiting at most until 1 s
 * after `close()` was called; then the window closes and every global goes back. A timer started
 * before `close()`, one due later than that, or a Node interval finds the globals gone: a
 * component's timer started with the global `setTimeout` before `close()` and never cleared
 * throws a `ReferenceError` (`window`, `document` not defined) when it fires after `close()`, and
 * the check fails. Clear it in the effect's cleanup, or start it with `window.setTimeout`, which
 * ends with the window. The wait covers every one-shot timer the process starts while `close()`
 * runs and that is due within the bound, not only the component's, so a concurrent test's timer
 * can hold `close()` for up to 1 s. A library that polls every second or faster makes each
 * `close()` take up to 1 s. `close()` notes timers
 * through an async hook and never replaces `setTimeout`, so a timer override (`node:test`'s
 * `mock.timers`) stays as the check set it; a timer the override holds is not waited for.
 *
 * React Flow binds the first document: its key-press hook listens by default on the document
 * there was when React Flow loaded, so in one process only the first `mountDom` document (or
 * none, if React Flow loaded before it) hears React Flow's keyboard shortcuts.
 */
export async function mountDom({
  url = "http://localhost/",
  editor = false,
} = {}) {
  if (typeof url !== "string" || !URL.canParse(url))
    throw new PackTestKitError(`mountDom: url "${url}" is not a URL`);
  if (typeof editor !== "boolean")
    throw new PackTestKitError("mountDom: editor is true or false");
  if (open)
    throw new PackTestKitError(
      "mountDom: a DOM document is open already; close() it first",
    );
  // Claimed before the first await, so a second call refuses even while this one loads.
  open = true;
  let window;
  let endWindowTimers;
  let restore;
  try {
    ({ window, endWindowTimers, restore } = installWindow({ url, editor }));
  } catch (error) {
    open = null;
    throw error;
  }
  try {
    require("react-dom/client");
    await loadProviders().catch(() => {
      // Rendering with the kit's providers names the reason; a check passing `providers: []`
      // does not need them.
    });
  } catch (error) {
    open = null;
    restore();
    throw error;
  }
  // The kit's own load tells whether its providers found a DOM; Radix's layout-effect hook tells
  // whether the UI package (or a component using it) was imported before this window.
  if (
    !warnedLoadedWithoutDom &&
    (loadedWithoutDom() || (await radixFoundDom()) === false)
  ) {
    warnedLoadedWithoutDom = true;
    process.emitWarning(
      "Radix or React Flow (the kit's providers, or the UI package) loaded before mountDom " +
        "installed a DOM, so their layout effects and portals stay off in this process; call " +
        "mountDom before renderMarkup, before importing the UI package and before " +
        "testServer().load of a component that uses them",
      { code: "ATLAS_PACK_TEST_KIT_DOM_ORDER" },
    );
  }
  const mounted = new Set();
  let closed = false;
  const live = (what) => {
    if (closed) throw new PackTestKitError(`mountDom: ${what} after close()`);
  };

  async function render(element, { providers = kitProviders } = {}) {
    live("render()");
    await ready(providers);
    live("render()");
    const tree = withProviders(element, providers);
    const { createRoot } = require("react-dom/client");
    const container = window.document.createElement("div");
    window.document.body.append(container);
    const root = createRoot(container);
    const handle = {
      container,
      rerender: (next) =>
        act(async () => root.render(withProviders(next, providers))),
      async unmount() {
        if (!mounted.delete(handle)) return;
        await act(async () => root.unmount());
        container.remove();
      },
    };
    mounted.add(handle);
    await act(async () => root.render(tree));
    await act(async () => {});
    return handle;
  }

  async function unmount() {
    for (const handle of [...mounted]) await handle.unmount();
  }

  const dom = {
    window,
    document: window.document,
    render,
    act,
    unmount,
    async close() {
      if (closed) return;
      const deadline = performance.now() + TIMER_BOUND_MS;
      const timers = noteTimers();
      try {
        await unmount();
        await settle();
        endWindowTimers();
        await timers.wait(deadline);
      } finally {
        timers.stop();
        closed = true;
        open = null;
        restore();
      }
    },
  };
  open = dom;
  return dom;
}
