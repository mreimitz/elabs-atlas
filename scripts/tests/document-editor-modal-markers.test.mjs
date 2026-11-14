/**
 * DG-176: opening a modal dialog never redraws the visual editor. A Radix dialog calls
 * `hideOthers` from the `aria-hidden` package, which marks everything outside it with
 * `data-aria-hidden` and `aria-hidden`; it keeps every `[aria-live]` region visible, so a
 * chart's navigator status inside the editor makes it descend into the editor and mark the
 * blocks around that chart. ProseMirror read those attribute changes as an outside edit over
 * the whole marked range and remade every block view in it, the chart's included, so the
 * chart block lost its open dialog (Edit chart opened nothing in a document with a second
 * chart). The markers are not content: the editor's elements and block views stay as they are,
 * while any other `aria-hidden` change is still read.
 */
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

/**
 * The `aria-hidden` package the dialog uses: Atlas's UI package → Radix dialog → aria-hidden
 * (none of the two is a dependency of Atlas itself, so each is found from the one before).
 */
async function loadHideOthers() {
  const within = (dir) => createRequire(join(realpathSync(dir), "index.js"));
  const ui = join(root, "node_modules/@elabs-ai/components-ui");
  const dialog = join(realpathSync(ui), "../../@radix-ui/react-dialog");
  const mod = await import(
    pathToFileURL(within(dialog).resolve("aria-hidden")).href
  );
  return mod.hideOthers ?? mod.default.hideOthers;
}

let window;
let engine;
let markers;
let blocks;
let hideOthers;

before(async () => {
  window = installEditorDom();
  engine = await load("src/document-editor/engine/create-editor.ts");
  markers = await load("src/document-editor/engine/modal-markers.ts");
  blocks = await load("src/document-editor/blocks/editor-node.ts");
  hideOthers = await loadHideOthers();
});

after(() => window?.close());

/** Lets the editor's mutation observer run and flush what it saw. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

const DOCUMENT = `# Charts

Intro.

:::chart{type="bar" title="Bytes"}
Step,GB
LOAD,10
:::

After the chart.
`;

/**
 * A chart block as the editor draws it: a view with no editable content (no `contentDOM`)
 * whose element holds a chart and its `aria-live` navigator status. Counts each view made.
 */
function chartViews() {
  const made = [];
  const chart = (node) => {
    const dom = document.createElement("div");
    dom.setAttribute("data-slot", "atlas-brand-block");
    dom.contentEditable = "false";
    const figure = document.createElement("figure");
    const status = document.createElement("span");
    status.setAttribute("aria-live", "polite");
    status.textContent = String(node.attrs.name);
    figure.append(document.createElement("svg"), status);
    dom.append(document.createElement("button"), figure);
    made.push(dom);
    return { dom };
  };
  return { nodeViews: { [blocks.BRAND_BLOCK]: chart }, made };
}

async function mount() {
  const host = document.getElementById("root");
  host.innerHTML = "";
  const handle = await engine.createAtlasEditor({
    root: host,
    defaultValue: DOCUMENT,
  });
  // The view as the visual editor gives it (a React view there; the same shape here).
  const views = chartViews();
  handle.view().setProps({ nodeViews: views.nodeViews });
  return { handle, made: views.made };
}

/** Compared by identity: a failing `assert.equal` would print the whole jsdom element. */
function sameBlocks(surface, before, when) {
  const now = [...surface.children];
  assert.equal(now.length, before.length, `${when}: block count changed`);
  now.forEach((element, index) =>
    assert.ok(element === before[index], `${when}: block ${index} was redrawn`),
  );
}

test("a modal's aria-hidden markers do not remake the chart's block view", async () => {
  const { handle, made } = await mount();
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  document.body.append(dialog);
  try {
    assert.equal(made.length, 1, "one chart view");
    const surface = handle.view().dom;
    const before = [...surface.children];
    const doc = handle.view().state.doc;
    // What a Radix dialog does on open: hide everything but itself and the live regions.
    const undo = hideOthers(dialog);
    await settle();
    assert.equal(made.length, 1, "the chart's view was made again on open");
    sameBlocks(surface, before, "dialog open");
    // The walk did reach into the editor: the blocks beside the chart carry the marker.
    assert.equal(before[0].getAttribute("aria-hidden"), "true");
    assert.equal(before.at(-1).getAttribute("data-aria-hidden"), "true");
    undo();
    await settle();
    sameBlocks(surface, before, "dialog closed");
    assert.equal(made.length, 1, "the chart's view was made again on close");
    assert.equal(surface.querySelector("[aria-hidden]"), null);
    assert.ok(handle.view().state.doc === doc, "the document was replaced");
  } finally {
    dialog.remove();
    await handle.destroy();
  }
});

test("an aria-hidden change that is not a modal marker is still read", async () => {
  const { handle } = await mount();
  try {
    const paragraph = handle.view().dom.querySelector("p");
    paragraph.setAttribute("aria-hidden", "true");
    await settle();
    // ProseMirror redraws a block whose attributes were changed from outside.
    assert.equal(paragraph.isConnected, false, "the change was skipped");
  } finally {
    await handle.destroy();
  }
});

test("the filter installs on this prosemirror-view, once, and comes off on destroy", async () => {
  const { handle } = await mount();
  const view = handle.view();
  const reader = view.domObserver;
  assert.equal(typeof reader?.registerMutation, "function");
  const installed = reader.registerMutation;
  assert.ok(
    reader[Symbol.for("atlas.modal-markers")] === true,
    "the filter is not installed: prosemirror-view changed its mutation reader",
  );
  assert.equal(markers.ignoreModalMarkers(view), null, "installed twice");
  assert.ok(reader.registerMutation === installed);
  await handle.destroy();
  assert.ok(reader.registerMutation !== installed, "left installed");
  assert.equal(reader[Symbol.for("atlas.modal-markers")], undefined);
});

test("a view without the mutation reader warns once", () => {
  const warn = console.warn;
  const seen = [];
  console.warn = (...args) => seen.push(args.join(" "));
  try {
    assert.equal(markers.ignoreModalMarkers({}), null);
    assert.equal(markers.ignoreModalMarkers({ domObserver: {} }), null);
  } finally {
    console.warn = warn;
  }
  assert.equal(seen.length, 1);
  assert.match(seen[0], /registerMutation/);
});
