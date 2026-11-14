/**
 * DG-158: the visual editor's engine round-trips the Atlas dialect. Under jsdom, a document
 * with every grammar construct opens in the engine; serialized again it keeps every directive
 * line (name, attributes in order) and every heading id, and the write-back merge keeps every
 * untouched block byte for byte, so opening a document and saving it changes nothing.
 */
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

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

const SAMPLE = `# Solution design {#s-top}

Intro paragraph with *emphasis* and a colon: like this.

::diagram{ref="ws/0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f" lens=visual caption="Landscape"}

## Scope {#s-9fa}

- one
- two

:::internal
Only for us.
:::

::story{ref="ws/0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f" step=st-ab12}

:::diagram{ref="ws/0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f"}
Override caption *here*.
:::

| a | b |
| - | - |
| 1 | 2 |

\`\`\`yaml
diagram: "1"
\`\`\`

Last paragraph.
`;

async function open(markdown) {
  const root = document.getElementById("root");
  root.innerHTML = "";
  const handle = await engine.createAtlasEditor({
    root,
    defaultValue: markdown,
  });
  return handle;
}

test("the engine serializes directives and heading ids as written", async () => {
  const handle = await open(SAMPLE);
  const out = handle.markdown();
  // The serializer's own spelling quotes every value; names, keys and their order are kept.
  for (const line of [
    '::diagram{ref="ws/0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f" lens="visual" caption="Landscape"}',
    ":::internal",
    '::story{ref="ws/0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f" step="st-ab12"}',
    ':::diagram{ref="ws/0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f"}\nOverride caption *here*.\n:::',
  ])
    assert.ok(out.includes(line), `kept: ${line}`);
  assert.ok(out.includes("# Solution design {#s-top}"));
  assert.ok(out.includes("## Scope {#s-9fa}"));
  assert.ok(out.includes("a colon: like this."), "inline colon stays text");
  await handle.destroy();
});

test("write-back of an unchanged document is byte-identical", async () => {
  const handle = await open(SAMPLE);
  const tools = { blocksOf: parse.blocksOf, normalize: handle.normalize };
  const merged = writeBack.mergeWriteBack(SAMPLE, handle.markdown(), tools);
  assert.equal(merged, SAMPLE);
  await handle.destroy();
});

test("write-back keeps untouched blocks when one paragraph changes", async () => {
  const stored = `Para *one* kept   as written.\n\n* star bullet\n* kept\n\nLast.\n`;
  const handle = await open(stored);
  const tools = { blocksOf: parse.blocksOf, normalize: handle.normalize };
  const edited = handle.markdown().replace("Last.", "Last, edited.");
  const merged = writeBack.mergeWriteBack(stored, edited, tools);
  assert.equal(
    merged,
    `Para *one* kept   as written.\n\n* star bullet\n* kept\n\nLast, edited.\n`,
  );
  await handle.destroy();
});

test("write-back keeps the blank lines before the first block when it stays first", async () => {
  // A body after front matter usually starts with a blank line; editing a later block keeps it.
  const stored = `\n<!-- a comment -->\n\nFirst para.\n\nLast.\n`;
  const handle = await open(stored);
  const tools = { blocksOf: parse.blocksOf, normalize: handle.normalize };
  const edited = handle.markdown().replace("Last.", "Last, edited.");
  const merged = writeBack.mergeWriteBack(stored, edited, tools);
  assert.equal(
    merged,
    `\n<!-- a comment -->\n\nFirst para.\n\nLast, edited.\n`,
  );
  await handle.destroy();
});

test("a task item shows a checkbox that toggles its written state", async () => {
  const handle = await open(`- [ ] pilot\n- [x] design\n- plain\n`);
  const boxes = [...document.querySelectorAll('li input[type="checkbox"]')];
  assert.deepEqual(
    boxes.map((box) => box.checked),
    [false, true],
    "one checkbox per task item, none for the plain item",
  );
  boxes[0].click();
  assert.match(handle.markdown(), /^[-*] \[x\] pilot$/m);
  await handle.destroy();
});

test("a document split keeps the front matter verbatim around the body", () => {
  const text = `---\ntitle: "X"\n---\n\n# Body {#s-1}\n`;
  const { head, body: b } = body.splitBody(text);
  assert.equal(head, `---\ntitle: "X"\n---\n`);
  assert.equal(body.joinBody(head, b), text);
});

test("nested blocks keep the grammar's three-colon fences through the engine", async () => {
  const nested = [
    ":::internal",
    "Hidden intro.",
    "",
    ':::columns{ratio="1:1"}',
    ":::column",
    "Left *text*.",
    ":::",
    ":::column",
    `::diagram{ref="ws/0d2e8a1c-7c3b-4d1a-9b6e-1a2b3c4d5e6f"}`,
    ":::",
    ":::",
    ":::",
    "",
    "```md",
    "::::not-a-directive",
    "```",
    "",
  ].join("\n");
  const handle = await open(nested);
  const out = handle.markdown();
  assert.deepEqual(
    out.split("\n").filter((line) => /^:{4,}/.test(line)),
    ["::::not-a-directive"],
    "no four-colon fence leaves the engine; code is untouched",
  );
  const tools = { blocksOf: parse.blocksOf, normalize: handle.normalize };
  assert.equal(writeBack.mergeWriteBack(nested, out, tools), nested);
  // The structure survived: the column holds the diagram, the grid sits inside internal.
  const doc = handle.view().state.doc;
  const internal = doc.firstChild;
  assert.equal(internal.attrs.name, "internal");
  const grid = internal.child(1);
  assert.equal(grid.attrs.name, "columns");
  assert.equal(grid.childCount, 2);
  assert.equal(grid.child(1).firstChild.attrs.name, "diagram");
  await handle.destroy();
});
