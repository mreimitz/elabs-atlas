/**
 * DG-194 (owner decision 2026-10-26): the highlight, stored as the text directive `:mark[text]`.
 * The visual editor reads and writes it (and only it: a colon in prose stays prose); the
 * bubble's Highlight and the source bar's Highlight write byte-identical text; opening and
 * saving a document keeps every highlight byte for byte; the preview, the reading page and the
 * PDF print draw it as the editor does, with the brand `--highlight` token pair.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

let window;
let engine;
let writeBack;
let schema;
let tools;
let source;
let highlight;
let blocks;
let preview;
let prose;

before(async () => {
  window = installEditorDom();
  const entry = await load("scripts/tests/helpers/document-highlight-entry.ts");
  ({ engine, writeBack, schema, tools, source, highlight, blocks } = entry);
  preview = entry;
  prose = await import("@milkdown/kit/prose/state");
});

after(() => window?.close());

/** What a visual save writes for `stored` (untouched blocks keep their stored spelling). */
const save = (stored, handle) =>
  writeBack.mergeWriteBack(stored, handle.markdown(), {
    blocksOf: blocks.blocksOf,
    normalize: handle.normalize,
  });

async function open(markdown) {
  const el = document.getElementById("root");
  el.innerHTML = "";
  return engine.createAtlasEditor({ root: el, defaultValue: markdown });
}

/** The ProseMirror range of the first `word` in the document's text. */
function rangeOf(doc, word) {
  let found = null;
  doc.descendants((node, pos) => {
    if (found || !node.isText) return;
    const at = node.text.indexOf(word);
    if (at >= 0) found = { from: pos + at, to: pos + at + word.length };
  });
  assert.ok(found, `"${word}" is in the document`);
  return found;
}

function select(handle, word) {
  const view = handle.view();
  const { from, to } = rangeOf(view.state.doc, word);
  view.dispatch(
    view.state.tr.setSelection(
      prose.TextSelection.create(view.state.doc, from, to),
    ),
  );
}

/** The bubble's tool `id`, run on the editor as it is now. */
function runTool(handle, id) {
  const tool = tools
    .documentToolGroups()
    .flatMap((group) => group.tools)
    .find((t) => t.id === id);
  assert.ok(tool, `tool ${id}`);
  const context = {
    handle,
    state: handle.view().state,
    readOnly: false,
    openLink: () => undefined,
  };
  assert.equal(tool.isEnabled(context), true, `${id} is enabled`);
  tool.run(context);
  return tool;
}

const highlighted = (handle) => {
  const marks = [];
  handle.view().state.doc.descendants((node) => {
    if (
      node.isText &&
      node.marks.some((m) => m.type.name === "atlas_highlight")
    )
      marks.push(node.text);
  });
  return marks;
};

/** A Monaco stand-in with one selection over `[from, to)` of a one-line text. */
function fakeMonaco(text, from, to) {
  let value = text;
  let selection = { from, to };
  const range = (a, b) => ({
    startLineNumber: 1,
    startColumn: a + 1,
    endLineNumber: 1,
    endColumn: b + 1,
    isEmpty: () => a === b,
    getStartPosition: () => ({ lineNumber: 1, column: a + 1 }),
  });
  const editor = {
    value: () => value,
    undoStops: 0,
    getSelection: () => range(selection.from, selection.to),
    getModel: () => ({
      getValueInRange: (r) => value.slice(r.startColumn - 1, r.endColumn - 1),
    }),
    pushUndoStop: () => {
      editor.undoStops += 1;
    },
    executeEdits: (_source, edits) => {
      for (const edit of edits) {
        const a = edit.range.startColumn - 1;
        const b = edit.range.endColumn - 1;
        value = value.slice(0, a) + edit.text + value.slice(b);
        selection = { from: a, to: a + edit.text.length };
      }
    },
    setPosition: () => undefined,
    focus: () => undefined,
  };
  return editor;
}

test("Highlight in the bubble and in the source bar write the same `:mark[text]`, byte for byte", async () => {
  const text = "A word here.\n";
  const handle = await open(text);
  select(handle, "word");
  const tool = runTool(handle, "highlight");
  assert.equal(tool.kind, "toggle");
  const visual = handle.markdown();
  assert.equal(visual, "A :mark[word] here.\n");
  assert.equal(
    tool.isActive({ handle, state: handle.view().state }),
    true,
    "the toggle shows on",
  );

  const monaco = fakeMonaco(text, 2, 6);
  const sourceTool = source
    .sourceToolGroups()
    .flatMap((group) => group.tools)
    .find((t) => t.id === "highlight");
  assert.ok(sourceTool, "the source bar has Highlight");
  sourceTool.run({ editor: monaco, readOnly: false });
  assert.equal(monaco.value(), visual, "Visual and Source byte-identical");
  assert.equal(monaco.undoStops, 2, "one undo step in the source");

  // Toggled again in the visual editor, the text is as before.
  select(handle, "word");
  runTool(handle, "highlight");
  assert.equal(handle.markdown(), text);
  handle.destroy?.();
});

test("a highlight survives open and save byte for byte, also when its paragraph is edited", async () => {
  const text = [
    "# Notes {#n-1}",
    "",
    "Text :mark[hot] and :mark[**bold** part] end.",
    "",
    "- item with :mark[a list mark]",
    "",
    "Other paragraph.",
    "",
  ].join("\n");
  const handle = await open(text);
  assert.deepEqual(highlighted(handle), [
    "hot",
    "bold",
    " part",
    "a list mark",
  ]);
  // Parse then serialise is stable: the serializer writes each highlight as it was written
  // (the list bullet is its own spelling, `*`), and a save keeps the text byte for byte.
  const out = handle.markdown();
  assert.ok(
    out.includes("Text :mark[hot] and :mark[**bold** part] end.\n"),
    out,
  );
  assert.ok(out.includes("item with :mark[a list mark]\n"), out);
  assert.equal(save(text, handle), text);

  // An edit in the highlight's own paragraph re-serializes it: the highlight is written the same.
  const view = handle.view();
  const { to } = rangeOf(view.state.doc, "end.");
  view.dispatch(view.state.tr.insertText(" More", to));
  const saved = save(text, handle);
  assert.equal(
    saved,
    text.replace("end.", "end. More"),
    "only the typed text changed",
  );
  handle.destroy?.();
});

test("a colon in prose stays prose: times, key:value, other names and an unclosed :mark[", async () => {
  const text =
    "Meet at 10:30, note:value, :markdown[x], :mark[open and :abbr[x]{t=y}.\n";
  const handle = await open(text);
  assert.deepEqual(highlighted(handle), []);
  assert.equal(
    handle.view().state.doc.textContent,
    text.trimEnd(),
    "every character is text",
  );
  assert.equal(save(text, handle), text);
  // Edited, the paragraph is written by the serializer: the colons stay as typed (only the
  // brackets get the serializer's usual escape, and the would-be highlight its own).
  const view = handle.view();
  view.dispatch(view.state.tr.insertText("!", view.state.doc.content.size - 1));
  const saved = save(text, handle);
  assert.equal(
    saved,
    "Meet at 10:30, note:value, :markdown\\[x], \\:mark\\[open and :abbr\\[x]{t=y}.!\n",
  );
  handle.destroy?.();
  const again = await open(saved);
  assert.deepEqual(highlighted(again), []);
  assert.equal(again.view().state.doc.textContent, `${text.trimEnd()}!`);
  again.destroy?.();
});

test("a literal `:mark[x]` typed as text is written escaped and reads back as text", async () => {
  const handle = await open("Start.\n");
  const view = handle.view();
  view.dispatch(view.state.tr.insertText(" See :mark[x] here", 7));
  const written = handle.markdown();
  assert.equal(written, "Start. See \\:mark\\[x] here\n");
  handle.destroy?.();
  const again = await open(written);
  assert.deepEqual(highlighted(again), []);
  assert.equal(again.markdown(), written);
  again.destroy?.();
});

test("the editor draws the highlight with the brand token classes", async () => {
  const handle = await open("A :mark[word] here.\n");
  const mark = handle.view().dom.querySelector("mark");
  assert.ok(mark, "a <mark> is drawn");
  assert.equal(mark.textContent, "word");
  assert.equal(mark.getAttribute("class"), highlight.HIGHLIGHT_CLASS);
  assert.match(highlight.HIGHLIGHT_CLASS, /\bbg-highlight\b/);
  assert.match(highlight.HIGHLIGHT_CLASS, /\btext-highlight-foreground\b/);
  assert.equal(schema.HIGHLIGHT, "atlas_highlight");
  handle.destroy?.();
});

test("the preview, the reading page and a revision draw the highlight as the editor does", () => {
  const text = "# Notes\n\nText :mark[hot **bold**] at 10:30 here.\n";
  const expected = `<mark data-slot="document-highlight" class="${highlight.HIGHLIGHT_CLASS}">hot <strong`;
  for (const [name, extensions] of [
    // The live preview, the reading page and the PDF print (`bodyExtensionsOf`).
    ["body", preview.bodyExtensionsOf(text, null, { images: null })],
    // A revision's body and its preview (`DOCUMENT_BODY_EXTENSIONS`).
    ["revision", preview.DOCUMENT_BODY_EXTENSIONS],
  ]) {
    const html = renderToStaticMarkup(
      h(preview.DocumentationMarkdown, { text, extensions }),
    );
    assert.ok(html.includes(expected), `${name}: ${html}`);
    assert.equal(html.split("<mark").length - 1, 1, name);
  }
});
