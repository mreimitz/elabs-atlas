/**
 * DG-285 (RS-24 "Artwork editing"): the paged view's artwork bar under jsdom. Its exit says
 * what it ends (Finish artwork; the app's own exits stay Done), its guidance wraps instead of
 * being cut off, and a document picture with a position of its own offers Reset position, which
 * takes the directive's `x` and `y` out through the document's text path; Undo puts them back.
 * Dragging and the laid-out pages are the hosted proof's (`designChangesWalk`).
 */
// A stylesheet a package imports (brand-ui's) loads as nothing, as under `pnpm test`.
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));

let window;
let React;
let client;
let layer;

before(async () => {
  window = installEditorDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  React = await import("react");
  client = await import("react-dom/client");
  layer = (
    await runnerImport("virtual:design-edit-layer-test", {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [
        {
          name: "entry",
          resolveId: (id) =>
            id === "virtual:design-edit-layer-test"
              ? "\0design-edit-layer-test"
              : null,
          load: (id) =>
            id === "\0design-edit-layer-test"
              ? `export * from "${root}src/managed/design-edit-layer.tsx";`
              : null,
        },
        {
          name: "no-css",
          enforce: "pre",
          resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
          load: (id) => (id === "\0no-css" ? "export default {}" : null),
        },
      ],
    })
  ).module;
});

after(() => window?.close());

const TEXT = [
  "# Title",
  "",
  '::decoration{ref="design/swoosh" at="bottom-left" size="0.3"}',
  "",
  '::decoration{ref="design/swoosh" at="top-right" size="0.3" x="0.25" y="0.75"}',
  "",
].join("\n");
const STILL = TEXT.indexOf("::decoration");
const MOVED = TEXT.lastIndexOf("::decoration");

async function mount() {
  const host = document.getElementById("root");
  host.innerHTML = "";
  const sheets = document.createElement("div");
  sheets.innerHTML = `<div class="pagedjs_page"><div class="pagedjs_pagebox">
      <img class="atlas-page-art" data-src="design/swoosh" data-offset="${STILL}" alt="">
      <img class="atlas-page-art" data-src="design/swoosh" data-offset="${MOVED}" alt="">
    </div></div>`;
  document.body.append(sheets);
  const writes = [];
  const path = {
    current: TEXT,
    text: () => path.current,
    setText: (next) => {
      path.current = next;
      writes.push(next);
    },
  };
  const reactRoot = client.createRoot(host);
  await React.act(async () =>
    reactRoot.render(
      React.createElement(layer.DesignEditLayer, {
        sheets: { current: sheets },
        design: null,
        ready: true,
        edit: { text: path.text, setText: path.setText },
      }),
    ),
  );
  const bar = () => host.querySelector('[data-slot="design-edit-layer"]');
  const button = (name) =>
    Array.from(bar().querySelectorAll("button")).find(
      (b) => b.textContent.trim() === name,
    ) ?? null;
  const pictures = sheets.querySelectorAll("img");
  const pick = (picture) =>
    React.act(async () => {
      picture.dispatchEvent(
        new window.MouseEvent("pointerdown", { bubbles: true, button: 0 }),
      );
    });
  const click = (el) => React.act(async () => el.click());
  return {
    bar,
    button,
    pick,
    click,
    path,
    writes,
    still: pictures[0],
    moved: pictures[1],
    unmount: () => {
      React.act(() => reactRoot.unmount());
      sheets.remove();
    },
  };
}

test("the artwork bar ends with Finish artwork and its guidance wraps", async () => {
  const m = await mount();
  await m.click(m.button("Edit artwork"));
  assert.equal(m.bar().getAttribute("data-editing"), "true");
  assert.ok(m.button("Finish artwork"), "the exit says what it finishes");
  assert.equal(m.button("Done"), null, "no second Done beside the app's own");
  const hint = m.bar().querySelector('[data-slot="design-edit-hint"]');
  assert.ok(
    !hint.className.includes("truncate"),
    "the guidance is not cut off",
  );
  assert.match(hint.getAttribute("title"), /Pictures placed in this document/);
  await m.click(m.button("Finish artwork"));
  assert.equal(m.bar().getAttribute("data-editing"), "false");
  assert.ok(m.button("Edit artwork"));
  assert.deepEqual(m.writes, [], "finishing writes nothing");
  m.unmount();
});

test("Reset position shows only for a document picture with a position of its own", async () => {
  const m = await mount();
  await m.click(m.button("Edit artwork"));
  assert.equal(m.button("Reset position"), null, "nothing selected");
  await m.pick(m.still);
  assert.match(m.bar().textContent, /\(this document\)/);
  assert.equal(m.button("Reset position"), null, "never moved");
  await m.pick(m.moved);
  const reset = m.button("Reset position");
  assert.ok(reset, "a moved picture offers it");
  assert.equal(reset.getAttribute("data-design-action"), "reset");
  m.unmount();
});

test("Reset position takes x and y out of the directive, and Undo puts them back", async () => {
  const m = await mount();
  await m.click(m.button("Edit artwork"));
  await m.pick(m.moved);
  await m.click(m.button("Reset position"));
  assert.equal(m.writes.length, 1, "one write");
  assert.equal(
    m.path.current,
    TEXT.replace(' x="0.25" y="0.75"', ""),
    "only the position goes",
  );
  assert.equal(m.button("Reset position"), null, "the selection is dropped");
  const undo = m.button("Undo");
  assert.equal(undo.disabled, false);
  await m.click(undo);
  await React.act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  assert.equal(m.path.current, TEXT, "Undo brings the position back");
  m.unmount();
});
