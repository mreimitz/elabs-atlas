/**
 * DG-169: the whitepaper template and Markdown footnotes. The template is seeded, valid with no
 * diagnostics and fillable; a body with footnotes passes the server's checks unchanged; the one
 * renderer (preview, published view) numbers the notes in reading order, draws each reference as
 * a superscript link and lists the notes at the end with links back; the print step turns each
 * first reference into the note element the print stylesheet floats to the foot of its page; the
 * visual editor keeps footnotes byte for byte, also through an edit and its undo.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { inspectDocument } from "../../server/managed/document-inspection.mjs";

import { installEditorDom } from "./helpers/editor-dom.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

/** Two notes, one named, one repeated, one referred to from a note, one never referred to. */
const NOTES = [
  "# Title",
  "",
  "A claim.[^data] Another claim.[^1] The first again.[^data]",
  "",
  "<!-- a comment the source keeps -->",
  "",
  "Undefined stays text.[^missing] <b>raw</b>",
  "",
  "[^1]: The first note, see also.[^inner]",
  "",
  "[^data]: Gartner, *Data report*, 2025.",
  "",
  "[^inner]: A note referred to only from a note.",
  "",
  "[^unused]: Nothing refers to this one.",
  "",
  "More text.",
  "",
].join("\n");

let window;

before(() => {
  window = installEditorDom();
});

after(() => window?.close());

// ---------------------------------------------------------------- template

test("a body with footnotes passes the server's checks unchanged", () => {
  assert.deepEqual(inspectDocument(NOTES), { valid: true, diagnostics: [] });
});

// ---------------------------------------------------------------- continuous view

async function draw(text) {
  const { DocumentationMarkdown } = await load(
    "src/documentation/documentation-markdown.tsx",
  );
  const { bodyExtensionsOf } = await load(
    "src/managed/use-document-references.ts",
  );
  const extensions = bodyExtensionsOf(text, null, {
    images: { kind: "document" },
  });
  return renderToStaticMarkup(h(DocumentationMarkdown, { text, extensions }));
}

function domOf(html) {
  const host = document.createElement("div");
  host.innerHTML = html;
  return host;
}

test("references are numbered in reading order and link to an end list", async () => {
  const host = domOf(await draw(NOTES));
  const refs = Array.from(
    host.querySelectorAll('[data-slot="document-footnote-ref"]'),
  );
  // data, 1, data again; inner is numbered right after the note that refers to it.
  assert.deepEqual(
    refs.map((ref) => ref.getAttribute("data-footnote-number")),
    ["1", "2", "1", "3"],
  );
  assert.ok(refs.every((ref) => ref.tagName === "SUP"));
  const list = host.querySelector('[data-slot="document-footnotes"]');
  assert.ok(list, "the end list is drawn");
  assert.equal(list.getAttribute("aria-label"), "Footnotes");
  assert.equal(
    list.parentElement.lastElementChild,
    list,
    "the list ends the text",
  );
  const items = Array.from(
    list.querySelectorAll('[data-slot="document-footnote-item"]'),
  );
  assert.deepEqual(
    items.map((item) => item.textContent.replace(/\s*↩︎/g, "").trim()),
    [
      "Gartner, Data report, 2025.",
      "The first note, see also.3",
      "A note referred to only from a note.",
    ],
  );
  // Every reference links to its note; every note links back to each reference.
  for (const ref of refs) {
    const link = ref.querySelector("a");
    const n = ref.getAttribute("data-footnote-number");
    assert.equal(link.getAttribute("aria-label"), `Footnote ${n}`);
    const target = host.querySelector(link.getAttribute("href"));
    assert.equal(target, items[Number(n) - 1]);
  }
  const backs = Array.from(
    items[0].querySelectorAll('[data-slot="document-footnote-back"]'),
  );
  assert.deepEqual(
    backs.map((back) => back.getAttribute("aria-label")),
    ["Back to reference 1", "Back to reference 1 (2)"],
  );
  assert.deepEqual(
    backs.map((back) => host.querySelector(back.getAttribute("href"))),
    [refs[0].querySelector("a"), refs[2].querySelector("a")],
  );
  assert.equal(
    items[1].querySelectorAll('[data-slot="document-footnote-back"]').length,
    1,
  );
});

test("an unused note is not drawn, an undefined reference and raw HTML stay text", async () => {
  const html = await draw(NOTES);
  assert.doesNotMatch(html, /Nothing refers to this one/);
  assert.match(html, /Undefined stays text\.\[\^missing\]/);
  // Raw HTML is drawn as its text, as before footnotes.
  assert.match(html, /&lt;b&gt;/);
  assert.doesNotMatch(html, /<b>/);
});

test("a text without footnotes draws no list", async () => {
  const html = await draw("# Plain\n\nNo notes here.\n");
  assert.doesNotMatch(html, /document-footnote/);
});

// ---------------------------------------------------------------- print

test("on paper each first reference becomes the floated note, in the same order", async () => {
  const { placeFootnotes } = await load(
    "src/managed/document-export/print-view.tsx",
  );
  const host = domOf(await draw(NOTES));
  placeFootnotes(host);
  assert.equal(
    host.querySelector('[data-slot="document-footnotes"]'),
    null,
    "the end list goes",
  );
  assert.equal(
    host.querySelector('[data-slot="document-footnote-ref"]'),
    null,
    "no screen link is left",
  );
  const notes = Array.from(
    host.querySelectorAll('[data-slot="document-footnote"]'),
  );
  assert.deepEqual(
    notes.map((note) => [
      note.getAttribute("data-footnote-number"),
      note.textContent,
    ]),
    [
      ["1", "Gartner, Data report, 2025."],
      ["2", "The first note, see also.3"],
      ["3", "A note referred to only from a note."],
    ],
  );
  // The note sits where its first reference was; a note's own note follows it, never inside.
  assert.match(notes[0].previousSibling.textContent, /A claim\.$/);
  assert.equal(notes[1].nextElementSibling, notes[2]);
  assert.equal(notes[1].contains(notes[2]), false);
  // A note's own reference and a repeated one print the number; the note it refers to has its
  // body call hidden (the stylesheet hides the call Paged.js copies the class to).
  const again = Array.from(
    host.querySelectorAll('[data-slot="document-footnote-again"]'),
  );
  assert.deepEqual(
    again.map((mark) => mark.textContent),
    ["3", "1"],
  );
  assert.deepEqual(
    notes.map((note) => note.classList.contains("atlas-footnote-chained")),
    [false, false, true],
  );
  assert.equal(
    notes.every((note) => note.tagName === "SPAN"),
    true,
  );
});

test("the print stylesheet floats the note to the page foot without :is()", async () => {
  const css = await readFile(
    `${root}src/managed/document-export/print.css`,
    "utf8",
  );
  assert.match(
    css,
    /\[data-slot="document-footnote"\]\s*\{[^}]*float:\s*footnote;/,
  );
  assert.match(
    css,
    /\[data-footnote-call\]\.atlas-footnote-chained::after\s*\{\s*content:\s*none;/,
  );
  // Paged.js reads no `:is(a, b)`; the comments may name it.
  assert.doesNotMatch(css.replace(/\/\*[^]*?\*\//g, ""), /:is\(/);
  const printDocument = await readFile(
    `${root}src/managed/document-export/print-document.tsx`,
    "utf8",
  );
  assert.match(
    printDocument,
    /anchorHeadings\(content\);[^]*placeFootnotes\(content\);[^]*layoutPages/,
    "the layout places the notes before Paged.js runs",
  );
});

// ---------------------------------------------------------------- editor

test("the visual editor keeps footnotes byte for byte, through an edit and its undo", async () => {
  const engine = await load("src/document-editor/engine/create-editor.ts");
  const writeBack = await load("src/document-editor/engine/write-back.ts");
  const blocks = await load("src/document-editor/engine/blocks.ts");
  const tools = await load("src/document-editor/document-tools.tsx");
  const el = document.getElementById("root");
  el.innerHTML = "";
  const handle = await engine.createAtlasEditor({
    root: el,
    defaultValue: NOTES,
  });
  const merge = { blocksOf: blocks.blocksOf, normalize: handle.normalize };
  assert.equal(
    writeBack.mergeWriteBack(NOTES, handle.markdown(), merge),
    NOTES,
  );

  // Edit the last paragraph: every footnote line stays as written.
  const view = handle.view();
  let end = null;
  view.state.doc.descendants((node, pos) => {
    if (node.isText && node.text === "More text.") end = pos + node.text.length;
  });
  assert.notEqual(end, null);
  view.dispatch(view.state.tr.insertText(" Added.", end));
  const edited = writeBack.mergeWriteBack(NOTES, handle.markdown(), merge);
  assert.equal(edited, NOTES.replace("More text.", "More text. Added."));

  const undo = tools
    .documentToolGroups()
    .flatMap((group) => group.tools)
    .find((tool) => tool.id === "undo");
  undo.run({ handle, state: handle.view().state, readOnly: false });
  assert.equal(
    writeBack.mergeWriteBack(NOTES, handle.markdown(), merge),
    NOTES,
  );
  await handle.destroy();
});
