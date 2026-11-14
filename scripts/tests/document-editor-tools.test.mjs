/**
 * DG-158: every document tool writes the documented Markdown. Under jsdom, a fixture body
 * opens in the engine, the selection is placed, the tool runs with the same context the
 * toolbar gives it, and the serialized body is compared. The tool list itself is checked to be
 * complete (every tool id the item names is present once).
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
let tools;
let prose;

before(async () => {
  window = installEditorDom();
  engine = await load("src/document-editor/engine/create-editor.ts");
  tools = await load("src/document-editor/document-tools.tsx");
  prose = await import("@milkdown/kit/prose/state");
});

after(() => window?.close());

const byId = (groups) =>
  Object.fromEntries(
    groups.flatMap((group) => group.tools.map((tool) => [tool.id, tool])),
  );

async function open(markdown) {
  const el = document.getElementById("root");
  el.innerHTML = "";
  const handle = await engine.createAtlasEditor({
    root: el,
    defaultValue: markdown,
  });
  return handle;
}

/** Selects the first occurrence of `text` in the document. */
function select(handle, text) {
  const view = handle.view();
  let found = null;
  view.state.doc.descendants((node, pos) => {
    if (found || !node.isText) return;
    const at = node.text.indexOf(text);
    if (at !== -1) found = pos + at;
  });
  assert.notEqual(found, null, `selectable: ${text}`);
  const selection = prose.TextSelection.create(
    view.state.doc,
    found,
    found + text.length,
  );
  view.dispatch(view.state.tr.setSelection(selection));
}

function context(handle, extra = {}) {
  return {
    handle,
    state: handle.view().state,
    readOnly: false,
    openLink: () => {},
    insertPicture: () => {},
    insertReference: () => {},
    openMedia: () => {},
    ...extra,
  };
}

const EXPECTED_TOOLS = [
  "undo",
  "redo",
  "block-style",
  "bold",
  "italic",
  "strikethrough",
  "code",
  "highlight",
  "link",
  // DG-208: Add comment on the selected text (shown only where the page takes comments).
  "comment",
  "bullet-list",
  "ordered-list",
  "task-list",
  "quote",
  "code-block",
  "rule",
  "table",
  "page-break",
  "columns",
  "grid-ratio",
  "grid-divider",
  "grid-add-column",
  "grid-remove-column",
  "grid-unwrap",
  "turn-into",
  "table-add-row",
  "table-add-column",
  "table-delete-row",
  "table-delete-column",
  "table-delete",
  "node-align",
  "node-width",
  "node-replace",
  "node-open",
  "move-up",
  "move-down",
  "duplicate-block",
  "delete-block",
  "edit-media",
  "insert",
  "search",
  "node-caption",
];

test("the document tool set is complete and every id is unique", () => {
  const ids = tools
    .documentToolGroups()
    .flatMap((g) => g.tools.map((t) => t.id));
  assert.deepEqual([...ids].sort(), [...EXPECTED_TOOLS].sort());
  assert.equal(new Set(ids).size, ids.length);
});

const MARK_CASES = [
  ["bold", "Some **word** here.\n"],
  ["italic", "Some *word* here.\n"],
  ["strikethrough", "Some ~~word~~ here.\n"],
  ["code", "Some `word` here.\n"],
  ["highlight", "Some :mark[word] here.\n"],
];

for (const [id, expected] of MARK_CASES)
  test(`${id} wraps the selection`, async () => {
    const handle = await open("Some word here.\n");
    select(handle, "word");
    const tool = byId(tools.documentToolGroups())[id];
    const ctx = context(handle);
    assert.equal(tool.isActive(ctx), false);
    assert.equal(tool.isEnabled(ctx), true);
    tool.run(ctx);
    assert.equal(handle.markdown(), expected);
    assert.equal(tool.isActive(context(handle)), true, "active once applied");
    await handle.destroy();
  });

test("DG-208: Add comment shows only where the page takes comments, needs a selection, and writes nothing", async () => {
  const handle = await open("Some word here.\n");
  const tool = byId(tools.documentToolGroups()).comment;
  assert.equal(tool.isShown(context(handle)), false, "no comments here");
  let asked = 0;
  const withComments = () =>
    context(handle, { addComment: () => (asked += 1) });
  assert.equal(tool.isShown(withComments()), true);
  assert.equal(tool.isEnabled(withComments()), false, "no selection yet");
  select(handle, "word");
  assert.equal(tool.isEnabled(withComments()), true);
  tool.run(withComments());
  assert.equal(asked, 1);
  assert.equal(handle.markdown(), "Some word here.\n");
  const marks = tools
    .documentToolGroups()
    .find((group) => group.tools.some((t) => t.id === "comment"));
  assert.equal(marks.floating, true, "in the bubble toolbar's text group");
  await handle.destroy();
});

test("headings and paragraph through the style select", async () => {
  const handle = await open("Title line\n");
  select(handle, "Title");
  const style = byId(tools.documentToolGroups())["block-style"];
  const choice = (id) => style.choices.find((c) => c.id === id);
  choice("heading-2").run(context(handle));
  assert.equal(handle.markdown(), "## Title line\n");
  assert.equal(choice("heading-2").isActive(context(handle)), true);
  choice("paragraph").run(context(handle));
  assert.equal(handle.markdown(), "Title line\n");
  await handle.destroy();
});

test("lists: bullet, numbered and task, and back out", async () => {
  const handle = await open("Item one\n");
  const all = byId(tools.documentToolGroups());
  select(handle, "Item");
  all["bullet-list"].run(context(handle));
  assert.equal(handle.markdown(), "* Item one\n");
  assert.equal(all["bullet-list"].isActive(context(handle)), true);
  all["task-list"].run(context(handle));
  assert.equal(handle.markdown(), "* [ ] Item one\n");
  assert.equal(all["task-list"].isActive(context(handle)), true);
  all["task-list"].run(context(handle));
  assert.equal(handle.markdown(), "* Item one\n");
  all["bullet-list"].run(context(handle));
  assert.equal(handle.markdown(), "Item one\n");
  all["ordered-list"].run(context(handle));
  assert.equal(handle.markdown(), "1. Item one\n");
  await handle.destroy();
});

test("quote, code block, rule and table", async () => {
  const all = byId(tools.documentToolGroups());
  let handle = await open("Quoted\n");
  select(handle, "Quoted");
  all.quote.run(context(handle));
  assert.equal(handle.markdown(), "> Quoted\n");
  await handle.destroy();

  handle = await open("code here\n");
  select(handle, "code");
  all["code-block"].run(context(handle));
  assert.equal(handle.markdown(), "```\ncode here\n```\n");
  assert.equal(all["code-block"].isActive(context(handle)), true);
  await handle.destroy();

  handle = await open("Before\n");
  select(handle, "Before");
  all.rule.run(context(handle));
  assert.ok(
    handle.markdown().includes("***") || handle.markdown().includes("---"),
  );
  await handle.destroy();

  handle = await open("Table below\n");
  select(handle, "Table");
  all.table.run(context(handle));
  assert.match(handle.markdown(), /\|[^\n]*\|\n\|[^\n]*-[^\n]*\|\n/);
  await handle.destroy();
});

test("undo and redo follow the history", async () => {
  const all = byId(tools.documentToolGroups());
  const handle = await open("Some word here.\n");
  assert.equal(all.undo.isEnabled(context(handle)), false);
  select(handle, "word");
  all.bold.run(context(handle));
  assert.equal(all.undo.isEnabled(context(handle)), true);
  all.undo.run(context(handle));
  assert.equal(handle.markdown(), "Some word here.\n");
  assert.equal(all.redo.isEnabled(context(handle)), true);
  all.redo.run(context(handle));
  assert.equal(handle.markdown(), "Some **word** here.\n");
  await handle.destroy();
});

test("DG-194: link always opens the page's link popover, also on an active link", async () => {
  const all = byId(tools.documentToolGroups());
  const handle = await open("Visit here now.\n");
  select(handle, "here");
  let asked = 0;
  all.link.run(context(handle, { openLink: () => asked++ }));
  assert.equal(asked, 1);
  const { toggleLinkCommand } = await import("@milkdown/kit/preset/commonmark");
  handle.call(toggleLinkCommand.key, { href: "https://example.test" });
  assert.equal(handle.markdown(), "Visit [here](https://example.test) now.\n");
  assert.equal(all.link.isActive(context(handle)), true);
  all.link.run(context(handle, { openLink: () => asked++ }));
  assert.equal(asked, 2, "the popover opens; its Remove takes the link off");
  assert.equal(handle.markdown(), "Visit [here](https://example.test) now.\n");
  await handle.destroy();
});

test("every tool is disabled read-only, except Search (it does not change the document)", async () => {
  const handle = await open("Some word here.\n");
  select(handle, "word");
  const readOnly = context(handle, { readOnly: true, openSearch: () => {} });
  assert.equal(
    byId(tools.documentToolGroups()).search.isEnabled?.(readOnly) ?? true,
    true,
  );
  for (const tool of tools
    .documentToolGroups()
    .flatMap((g) => g.tools)
    .filter((t) => t.id !== "search"))
    assert.equal(
      tool.isEnabled(context(handle, { readOnly: true })),
      false,
      `${tool.id} disabled`,
    );
  await handle.destroy();
});

test("DG-159: page break, columns and the grid tools from the toolbar", async () => {
  const all = byId(tools.documentToolGroups());
  const handle = await open("Intro\n\nOutro\n");
  select(handle, "Intro");
  assert.equal(
    all["grid-ratio"].isShown(context(handle)),
    false,
    "no grid yet",
  );
  all["page-break"].run(context(handle));
  assert.equal(handle.markdown(), "Intro\n\n::pagebreak\n\nOutro\n");
  select(handle, "Outro");
  all.columns.choices.find((c) => c.id === "columns-1:2").run(context(handle));
  assert.ok(handle.markdown().includes(':::columns{ratio="1:2"}'));
  const inGrid = context(handle);
  assert.equal(all["grid-ratio"].isShown(inGrid), true);
  assert.equal(all.columns.isEnabled(inGrid), false, "no grid inside a grid");
  const ratio = all["grid-ratio"].choices;
  assert.equal(ratio.find((c) => c.id === "ratio-1:2").isActive(inGrid), true);
  assert.equal(
    ratio.find((c) => c.id === "ratio-1:2:1").isEnabled(inGrid),
    false,
  );
  ratio.find((c) => c.id === "ratio-equal").run(inGrid);
  assert.ok(handle.markdown().includes(":::columns\n"), handle.markdown());
  all["grid-add-column"].run(context(handle));
  assert.equal(
    ratio.find((c) => c.id === "ratio-1:2:1").isEnabled(context(handle)),
    true,
  );
  all["grid-unwrap"].run(context(handle));
  assert.ok(!handle.markdown().includes(":::columns"));
  await handle.destroy();
});

test("owner 2026-10-19: Lines between columns turns a grid's divider on and off", async () => {
  const all = byId(tools.documentToolGroups());
  const tool = all["grid-divider"];
  assert.equal(tool.kind, "toggle");
  assert.equal(tool.label, "Lines between columns");
  const handle = await open(
    ':::columns{ratio="1:2"}\n:::column\nLeft\n:::\n:::column\nRight\n:::\n:::\n\nOutro\n',
  );
  select(handle, "Outro");
  assert.equal(tool.isShown(context(handle)), false, "only inside a grid");
  select(handle, "Left");
  assert.equal(tool.isShown(context(handle)), true);
  assert.equal(tool.isEnabled(context(handle)), true);
  assert.equal(tool.isActive(context(handle)), false);
  tool.run(context(handle));
  assert.ok(
    handle.markdown().includes(':::columns{ratio="1:2" divider="true"}'),
    handle.markdown(),
  );
  assert.equal(tool.isActive(context(handle)), true);
  // The other grid tools keep the line.
  all["grid-add-column"].run(context(handle));
  assert.ok(
    handle.markdown().includes(':::columns{ratio="1:2:1" divider="true"}'),
    handle.markdown(),
  );
  tool.run(context(handle));
  assert.ok(
    handle.markdown().includes(':::columns{ratio="1:2:1"}'),
    handle.markdown(),
  );
  assert.equal(tool.isActive(context(handle)), false);
  await handle.destroy();
});

test("DG-159: move up and down from the toolbar and the keyboard shortcut", async () => {
  const all = byId(tools.documentToolGroups());
  const handle = await open("One\n\nTwo\n");
  select(handle, "Two");
  assert.equal(all["move-down"].isEnabled(context(handle)), false);
  all["move-up"].run(context(handle));
  assert.equal(handle.markdown(), "Two\n\nOne\n");
  const view = handle.view();
  const event = new window.KeyboardEvent("keydown", {
    key: "ArrowDown",
    altKey: true,
    bubbles: true,
  });
  view.dom.dispatchEvent(event);
  assert.equal(
    handle.markdown(),
    "One\n\nTwo\n",
    "Alt+ArrowDown moved it back",
  );
  await handle.destroy();
});
