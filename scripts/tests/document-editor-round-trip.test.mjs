/**
 * DG-158: real documents round-trip through the visual editor. Every document template of the
 * starter content (`workspace/templates/` and the active pack's) and the sanitisation corpus's
 * hostile texts (`helpers/document-sanitisation-texts.mjs`) open in the engine as the visual pane opens them
 * (the body, the front matter kept aside); written back with no edit, the body is byte for byte
 * the stored one, and an edit of one paragraph changes that paragraph and nothing else.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test, before, after } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { layeredWorkspace } from "./helpers/layered-workspace.mjs";
import {
  BODY,
  DIRECTIVES,
  MARKDOWN,
} from "./helpers/document-sanitisation-texts.mjs";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const layered = layeredWorkspace();
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;
const template = (name) =>
  readFileSync(`${layered}/templates/${name}.md`, "utf8");

let window;
let engine;
let writeBack;
let parse;
let body;

before(async () => {
  window = installEditorDom();
  engine = await load("src/document-editor/engine/create-editor.ts");
  writeBack = await load("src/document-editor/engine/write-back.ts");
  body = await load("src/document-editor/engine/body.ts");
  parse = await load("src/document-editor/engine/blocks.ts");
});

after(() => window?.close());

/**
 * Every document template the active pack's starter content holds (`templates/*.md`, stories
 * aside): the base's and the pack's own, so each one a pack ships is checked with it.
 */
const TEMPLATES = readdirSync(`${layered}/templates`)
  .filter((file) => file.endsWith(".md") && !file.endsWith(".story.md"))
  .map((file) => file.slice(0, -".md".length))
  .sort();
assert.ok(TEMPLATES.includes("solution-design"), "the base's template");
const DOCUMENTS = {
  ...Object.fromEntries(
    TEMPLATES.map((name) => [
      `the ${name.replace(/-/g, " ")} template`,
      () => template(name),
    ]),
  ),
  "the sanitisation corpus's document": () => `${BODY}\n`,
  "the sanitisation corpus's Markdown": () => `${MARKDOWN}\n`,
  "the sanitisation corpus's directives": () => `${DIRECTIVES}\n`,
};

async function open(markdown) {
  const element = document.getElementById("root");
  element.innerHTML = "";
  return engine.createAtlasEditor({ root: element, defaultValue: markdown });
}

const toolsOf = (handle) => ({
  blocksOf: parse.blocksOf,
  normalize: handle.normalize,
});

for (const [name, text] of Object.entries(DOCUMENTS)) {
  test(`${name} opens in the visual editor and is written back byte for byte`, async () => {
    const stored = text();
    const { head, body: storedBody } = body.splitBody(stored);
    const handle = await open(storedBody);
    const merged = writeBack.mergeWriteBack(
      storedBody,
      handle.markdown(),
      toolsOf(handle),
    );
    assert.equal(body.joinBody(head, merged), stored);
    await handle.destroy();
  });
}

for (const [name, text] of Object.entries(DOCUMENTS)) {
  test(`${name}: an edit of one paragraph changes that paragraph and nothing else`, async () => {
    const { head, body: storedBody } = body.splitBody(text());
    const handle = await open(storedBody);
    const view = handle.view();
    // The last paragraph with text, at any depth, gets a sentence appended at its end.
    let end = null;
    view.state.doc.descendants((node, pos) => {
      if (node.type.name === "paragraph" && node.textContent.trim())
        end = pos + node.nodeSize - 1;
    });
    assert.ok(end, "the document has a paragraph to edit");
    view.dispatch(view.state.tr.insertText(" Edited.", end));
    const merged = writeBack.mergeWriteBack(
      storedBody,
      handle.markdown(),
      toolsOf(handle),
    );
    // The write-back works on top-level blocks: the block holding the paragraph takes the
    // editor's spelling, every other block and every gap between them stays as stored.
    const pieces = (text) => {
      const blocks = parse.blocksOf(text);
      return blocks.map((block, index) => ({
        text: text.slice(block.start, block.end),
        gap: text.slice(block.end, blocks[index + 1]?.start ?? text.length),
      }));
    };
    const before = pieces(storedBody);
    const after = pieces(merged);
    assert.equal(after.length, before.length, "no block is added or lost");
    const changed = after.filter(
      (piece, index) => piece.text !== before[index].text,
    );
    assert.equal(changed.length, 1, "one block changed");
    assert.ok(changed[0].text.includes(" Edited."), changed[0].text);
    assert.deepEqual(
      after.map((piece) => piece.gap),
      before.map((piece) => piece.gap),
      "the blank lines between the blocks stay",
    );
    assert.ok(
      body.joinBody(head, merged).startsWith(head),
      "the front matter stays",
    );
    await handle.destroy();
  });
}

test("a link reference definition stays, and keeps every reference that is kept as written", async () => {
  const stored = `Read [the guide][g] first.\n\nMiddle.\n\nLast.\n\n[g]: https://example.com/guide\n`;
  const handle = await open(stored);
  const tools = toolsOf(handle);
  assert.equal(
    writeBack.mergeWriteBack(stored, handle.markdown(), tools),
    stored,
    "no edit: byte for byte",
  );
  const edited = handle.markdown().replace("Middle.", "Middle, edited.");
  assert.equal(
    writeBack.mergeWriteBack(stored, edited, tools),
    stored.replace("Middle.", "Middle, edited."),
    "an edit elsewhere keeps the reference and its definition",
  );
  // A paragraph added at the end moves the definition's place; it is kept after the new one.
  const added = `${handle.markdown().trimEnd()}\n\nAdded.\n`;
  assert.equal(
    writeBack.mergeWriteBack(stored, added, tools),
    `Read [the guide][g] first.\n\nMiddle.\n\nLast.\n\nAdded.\n\n[g]: https://example.com/guide\n`,
  );
  await handle.destroy();
});

test("a definition after an edited paragraph stays before the block that followed it", async () => {
  // Seen in the hosted walk (step 21t6): the edited paragraph, then a definition, then a kept
  // footnote; the definition went to the end, below the footnote.
  const stored = `See [the guide][g].\n\nTarget.\n\n[g]: https://example.com/guide\n\n[^1]: The note.\n`;
  const handle = await open(stored);
  const edited = handle.markdown().replace("Target.", "Target. Edited.");
  assert.equal(
    writeBack.mergeWriteBack(stored, edited, toolsOf(handle)),
    stored.replace("Target.", "Target. Edited."),
  );
  await handle.destroy();
});
