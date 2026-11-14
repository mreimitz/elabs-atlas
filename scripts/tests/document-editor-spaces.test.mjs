/**
 * Owner request 2026-10-21: an empty line left in the visual editor is space on the page. Under
 * jsdom: an empty line between blocks writes `::space` and opens as an empty line again; the
 * editor's own trailing line, empty lines at the end of a container and an empty column write
 * nothing; an empty list item stays a list item; in edit mode an empty line that is space and a
 * line break carry a marker, the editor's trailing line none.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

let window;
let engine;
let prose;

before(async () => {
  window = installEditorDom();
  engine = await load("src/document-editor/engine/create-editor.ts");
  prose = await import("@milkdown/kit/prose/state");
});

after(() => window?.close());

async function open(markdown) {
  const el = document.getElementById("root");
  el.innerHTML = "";
  return engine.createAtlasEditor({ root: el, defaultValue: markdown });
}

/** Presses Enter at the end of the paragraph holding `text`: a new empty line below it. */
function emptyLineAfter(handle, text) {
  const view = handle.view();
  let end = null;
  view.state.doc.descendants((node, pos) => {
    if (
      end === null &&
      node.type.name === "paragraph" &&
      node.textContent === text
    )
      end = pos + node.nodeSize;
  });
  assert.notEqual(end, null, `paragraph: ${text}`);
  view.dispatch(
    view.state.tr.insert(end, view.state.schema.nodes.paragraph.create()),
  );
}

test("an empty line between blocks writes ::space and opens as an empty line", async () => {
  const handle = await open("A\n\nB\n");
  emptyLineAfter(handle, "A");
  assert.equal(handle.markdown(), "A\n\n::space\n\nB\n");
  emptyLineAfter(handle, "A");
  assert.equal(handle.markdown(), "A\n\n::space\n\n::space\n\nB\n");
  const reopened = await open("A\n\n::space\n\n::space\n\nB\n");
  const kinds = [];
  reopened
    .view()
    .state.doc.forEach((node) =>
      kinds.push(node.content.size === 0 ? "empty" : node.textContent),
    );
  assert.deepEqual(kinds.slice(0, 4), ["A", "empty", "empty", "B"]);
  assert.equal(reopened.markdown(), "A\n\n::space\n\n::space\n\nB\n");
  assert.equal(
    reopened.normalize("Intro\n\n::space\n\n## Next\n"),
    "Intro\n\n::space\n\n## Next\n",
  );
});

test("the editor's trailing line, a container's last lines and an empty column write nothing", async () => {
  const handle = await open("A\n");
  emptyLineAfter(handle, "A");
  emptyLineAfter(handle, "A");
  assert.equal(handle.markdown(), "A\n");
  const grid = [
    ":::columns",
    ":::column",
    "C",
    ":::",
    ":::column",
    ":::",
    ":::",
    "",
  ].join("\n");
  const columns = await open(grid);
  emptyLineAfter(columns, "C");
  assert.equal(columns.markdown(), columns.normalize(grid));
  assert.doesNotMatch(columns.markdown(), /::space/);
  const inside = await open(":::internal\nX\n\nY\n:::\n");
  emptyLineAfter(inside, "X");
  assert.equal(inside.markdown(), ":::internal\nX\n\n::space\n\nY\n:::\n");
});

test("an empty list item stays a list item and a ::space with attributes stays a directive", async () => {
  const list = await open("- one\n- two\n");
  assert.doesNotMatch(list.normalize("- one\n-\n- two\n"), /::space/);
  const kept = await open("A\n\n::space{x=1}\n");
  assert.match(kept.markdown(), /::space\{x="?1"?\}/);
});

test("in edit mode an empty line that is space and a line break carry a marker", async () => {
  const handle = await open("A  \nB\n\n::space\n\nC\n");
  const dom = handle.view().dom;
  assert.equal(dom.querySelectorAll("[data-atlas-space]").length, 1);
  assert.equal(dom.querySelectorAll("[data-atlas-break]").length, 1);
  // Owner 2026-10-21: the empty line is named on its rule, not marked by a faint pilcrow.
  assert.equal(
    dom.querySelector("[data-atlas-space]").getAttribute("data-atlas-space"),
    "Empty line",
  );
  emptyLineAfter(handle, "C");
  assert.equal(
    handle.view().dom.querySelectorAll("[data-atlas-space]").length,
    1,
    "the trailing empty line writes nothing and has no marker",
  );
  // Deleting the empty line removes its space.
  const view = handle.view();
  let at = null;
  view.state.doc.forEach((node, offset) => {
    if (
      at === null &&
      node.type.name === "paragraph" &&
      node.content.size === 0
    )
      at = offset;
  });
  view.dispatch(view.state.tr.delete(at, at + 2));
  assert.doesNotMatch(handle.markdown(), /::space/);
  assert.equal(
    handle.view().dom.querySelectorAll("[data-atlas-space]").length,
    0,
  );
  assert.ok(prose.TextSelection);
});

test("the grammar takes ::space and the page draws it as one line of space", async () => {
  const { parseDocumentBody } =
    await import("../../server/managed/document-references.mjs");
  const text = "Intro.\n\n::space\n\n::space\n\nNext.\n";
  assert.deepEqual(parseDocumentBody(text).diagnostics, []);
  assert.ok(
    parseDocumentBody("A\n\n::space{x=1}\n").diagnostics.some(
      (d) => d.code === "unknown-prop",
    ),
  );
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const { bodyExtensionsOf } = await load(
    "src/managed/use-document-references.ts",
  );
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createElement } = await import("react");
  const markup = renderToStaticMarkup(
    createElement(DocumentationMarkdown, {
      text,
      extensions: bodyExtensionsOf(text, null, { images: null }),
    }),
  );
  assert.equal(
    (markup.match(/<div aria-hidden="true" data-slot="atlas-space"/g) ?? [])
      .length,
    2,
    markup,
  );
  assert.doesNotMatch(markup, /::space/);
});
