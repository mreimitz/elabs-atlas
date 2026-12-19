/**
 * DG-164 S3 (RS-12 diagram tool-set proposal §4.3, findings [35]): the diagram's story bar
 * holds the walk and its steps only, in the controls rule's three button kinds
 * (`.claude/rules/ui-controls.md`).
 *
 * - Walk through N steps is the gray plate (`secondary`), never a bare text button.
 * - Once walking, Play is the accent (`default`) while the diagram is read and the gray plate
 *   while it is edited, where Done holds the screen's one accent.
 * - Restart and End are bare icons, End in the compact bar too.
 * - No Present story and no Story actions menu: Present is the top bar's (one entry per action).
 *
 * Static rendering, no browser.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://x/#home",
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
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
globalThis.matchMedia = window.matchMedia;

// Static rendering reads the client snapshot of `useSyncExternalStore`.
const SHIM = "/@story-bar-react-shim";
const plugins = [
  {
    name: "story-bar-react-shim",
    enforce: "pre",
    transform(code, id) {
      if (!id.startsWith(`${root}src/`)) return;
      const next = code.replace(/from "react";/g, `from "${SHIM}";`);
      return next === code ? undefined : { code: next, map: null };
    },
    resolveId(id) {
      if (id === SHIM) return `\0${SHIM}`;
    },
    load(id) {
      if (id !== `\0${SHIM}`) return;
      return [
        'import * as React from "react";',
        'export * from "react";',
        "export default React.default ?? React;",
        "export function useSyncExternalStore(subscribe, get, server) {",
        "  return React.useSyncExternalStore(subscribe, get, server ?? get);",
        "}",
      ].join("\n");
    },
  },
];
const ui = (
  await runnerImport(`${root}scripts/tests/helpers/story-bar-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
    plugins,
  })
).module;

const STEPS = [1, 2, 3].map((n) => ({
  id: `s${n}`,
  title: `Step ${n}`,
  text: "",
  callouts: [],
  focus: [],
}));

/** The story bar as the canvas draws it, at `index` (null: not walking), read or edited. */
function render({ index = null, edit = false, ended = false } = {}) {
  ui.storyStore.set({
    source: "story",
    path: null,
    story: { explicit: true, steps: STEPS, issues: [] },
    index,
    progress: ended ? 1 : 0,
    playing: false,
    camera: false,
    pendingPlay: false,
  });
  if (ended) ui.storyStore.set({ index: STEPS.length - 1 });
  ui.modeStore.set({
    modes: { [ui.shownDocumentKey()]: edit ? "edit" : "view" },
  });
  return renderToStaticMarkup(h(ui.ReactFlowProvider, null, h(ui.StoryBar)));
}

/** A button's kind from its classes: the accent, the gray plate or a bare icon. */
function kind(button) {
  const classes = button.getAttribute("class") ?? "";
  if (/(?<![-:\w])bg-primary(?![-/\w])/.test(classes)) return "accent";
  if (/(?<![-:\w])bg-secondary(?![-/\w])/.test(classes)) return "gray plate";
  if (
    /hover:bg-accent/.test(classes) &&
    !/(?<![-:\w])border(?![-\w])/.test(classes)
  )
    return "bare";
  return classes;
}

/** Every button's accessible name with its kind, in order. */
function buttons(markup) {
  const doc = new JSDOM(markup).window.document;
  return [...doc.querySelectorAll("button")].map((button) => ({
    name: button.getAttribute("aria-label") ?? button.textContent.trim(),
    variant: kind(button),
  }));
}

test("Walk through N steps is the gray plate", () => {
  const all = buttons(render());
  assert.deepEqual(all, [
    { name: "Walk through 3 steps", variant: "gray plate" },
  ]);
});

test("while read, Play is the accent; Previous, Next and End are bare icons", () => {
  assert.deepEqual(buttons(render({ index: 1 })), [
    { name: "Previous step", variant: "bare" },
    { name: "Play story", variant: "accent" },
    { name: "Next step", variant: "bare" },
    { name: "End story", variant: "bare" },
  ]);
});

test("while edited, Play is the gray plate: Done holds the accent", () => {
  const play = buttons(render({ index: 1, edit: true })).find(
    (button) => button.name === "Play story",
  );
  assert.equal(play?.variant, "gray plate");
});

test("Restart is a bare icon", () => {
  const restart = buttons(render({ ended: true })).find(
    (button) => button.name === "Restart story",
  );
  assert.equal(restart?.variant, "bare");
});

test("no Present story and no Story actions menu: Present is the top bar's", () => {
  for (const markup of [
    render({ index: 0 }),
    render({ index: 0, edit: true }),
  ]) {
    assert.doesNotMatch(markup, /Present story|Story actions/);
    // End shows once, in the wide and the compact bar alike (no hidden copy for either).
    assert.equal(markup.match(/aria-label="End story"/g)?.length, 1);
    assert.doesNotMatch(markup, /compact=true\]\/story:inline-flex/);
  }
});
