/**
 * DG-194: search and replace in the visual editor. Matching ignores case and stays inside a
 * text block; the matches are decorations (searching writes nothing); Next and Previous wrap
 * round and select the match; Replace changes the current match and moves on (a replacement
 * that holds the searched words is not found again in place); Replace all is one Undo step;
 * a replacement keeps the replaced text's marks, and the saved text is what typing would give.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

let window;
let engine;
let search;
let writeBack;
let blocks;
let tools;

before(async () => {
  window = installEditorDom();
  const entry = (
    await runnerImport(
      `${root}scripts/tests/helpers/document-search-entry.ts`,
      {
        server: { fs: { strict: false } },
      },
    )
  ).module;
  ({ engine, search, writeBack, blocks, tools } = entry);
});

after(() => window?.close());

async function open(markdown) {
  const el = document.getElementById("root");
  el.innerHTML = "";
  return engine.createAtlasEditor({ root: el, defaultValue: markdown });
}

const save = (stored, handle) =>
  writeBack.mergeWriteBack(stored, handle.markdown(), {
    blocksOf: blocks.blocksOf,
    normalize: handle.normalize,
  });

const selected = (view) =>
  view.state.doc.textBetween(
    view.state.selection.from,
    view.state.selection.to,
  );

test("matches ignore case, stay in their block, and are drawn without changing the text", async () => {
  const stored = "# Atlas\n\nThe atlas and the ATLAS.\n\nAt\n\nlas apart.\n";
  const handle = await open(stored);
  const view = handle.view();
  search.setSearchQuery(view, "atlas");
  const state = search.searchStateOf(view.state);
  assert.equal(state.matches.length, 3, "two blocks hold it three times");
  assert.equal(state.current, 0);
  assert.equal(selected(view), "Atlas", "the first match is selected");
  const marked = [...view.dom.querySelectorAll("[data-search-match]")];
  assert.deepEqual(
    marked.map((el) => [el.textContent, el.getAttribute("data-search-match")]),
    [
      ["Atlas", "current"],
      ["atlas", "match"],
      ["ATLAS", "match"],
    ],
  );
  assert.ok(marked[0].className.includes("bg-highlight-active"));
  assert.ok(marked[1].className.includes("bg-highlight"));
  assert.equal(save(stored, handle), stored, "searching writes nothing");
  search.setSearchQuery(view, "");
  assert.equal(view.dom.querySelectorAll("[data-search-match]").length, 0);
  await handle.destroy();
});

test("Next and Previous wrap round and select each match", async () => {
  const handle = await open("one two one two one\n");
  const view = handle.view();
  search.setSearchQuery(view, "one");
  const at = () => search.searchStateOf(view.state).current;
  assert.equal(at(), 0);
  search.searchStep(view, 1);
  assert.equal(at(), 1);
  search.searchStep(view, 1);
  search.searchStep(view, 1);
  assert.equal(at(), 0, "past the last: the first");
  search.searchStep(view, -1);
  assert.equal(at(), 2, "before the first: the last");
  assert.equal(selected(view), "one");
  assert.equal(
    view.state.selection.from,
    search.searchStateOf(view.state).matches[2].from,
  );
  await handle.destroy();
});

test("Replace changes the current match and moves on; a longer word holding it is not found again", async () => {
  const stored = "cat and cat and cat\n";
  const handle = await open(stored);
  const view = handle.view();
  search.setSearchQuery(view, "cat");
  search.searchStep(view, 1);
  assert.equal(search.replaceCurrent(view, "concat"), true);
  assert.equal(handle.markdown(), "cat and concat and cat\n");
  const state = search.searchStateOf(view.state);
  assert.equal(state.matches.length, 3, "concat holds cat");
  assert.equal(
    state.matches[state.current].from,
    state.matches[2].from,
    "the next one after it",
  );
  search.replaceCurrent(view, "concat");
  assert.equal(handle.markdown(), "cat and concat and concat\n");
  await handle.destroy();
});

test("Replace all is one Undo step and keeps the replaced words' marks", async () => {
  const stored = "Say **hello** and hello.\n\n- hello there\n";
  const handle = await open(stored);
  const view = handle.view();
  // Some typing first, right at a match: Replace all must not join its Undo step.
  let end = null;
  view.state.doc.descendants((node, pos) => {
    if (node.isText && node.text.startsWith("hello there"))
      end = pos + "hello".length;
  });
  view.dispatch(view.state.tr.insertText("!", end));
  const typed = handle.markdown();
  search.setSearchQuery(view, "hello");
  assert.equal(search.replaceAll(view, "goodbye"), 3);
  const replaced = save(stored, handle);
  assert.ok(replaced.startsWith("Say **goodbye** and goodbye.\n"), replaced);
  assert.ok(replaced.includes("goodbye! there"), replaced);
  assert.equal(search.searchStateOf(view.state).matches.length, 0);
  const undo = tools
    .documentToolGroups()
    .flatMap((g) => g.tools)
    .find((t) => t.id === "undo");
  undo.run({ handle, state: view.state, readOnly: false });
  assert.equal(
    handle.markdown(),
    typed,
    "one Undo puts every match back, and only them",
  );
  await handle.destroy();
});

test("an empty replacement deletes the matches; nothing in a chart's data is matched", async () => {
  const handle = await open(
    'Keep x this.\n\n:::chart{type="bar" title="T"}\nA,B\nx,1\n:::\n',
  );
  const view = handle.view();
  search.setSearchQuery(view, "x ");
  assert.equal(search.searchStateOf(view.state).matches.length, 1);
  search.replaceAll(view, "");
  assert.ok(handle.markdown().startsWith("Keep this.\n"), handle.markdown());
  search.setSearchQuery(view, "B");
  assert.equal(
    search.searchStateOf(view.state).matches.length,
    0,
    "the chart keeps its own text",
  );
  await handle.destroy();
});
