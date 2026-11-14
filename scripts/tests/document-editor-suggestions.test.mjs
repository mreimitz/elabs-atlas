/**
 * DG-191: the document editor's one suggestion engine. The slash menu and the toolbar's Insert
 * palette list the same items in the same groups (one item source, the Insert tool's choices);
 * the ranking puts Picture first for `pic`, `img` and `figure`; the slash run is found at any
 * word start, inside a column too; choosing removes only the `/word` and inserts the block
 * there; the keys are the ones every list shares.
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
let suggest;
let choices;
let slash;
let prose;

before(async () => {
  window = installEditorDom();
  engine = await load("src/document-editor/engine/create-editor.ts");
  tools = await load("src/document-editor/document-tools.tsx");
  suggest = await load("src/document-editor/suggest/engine.ts");
  choices = await load("src/document-editor/suggest/choices.ts");
  slash = await load("src/document-editor/slash-menu.tsx");
  prose = await import("@milkdown/kit/prose/state");
});

after(() => window?.close());

async function open(markdown) {
  const el = document.getElementById("root");
  el.innerHTML = "";
  return engine.createAtlasEditor({ root: el, defaultValue: markdown });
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

/** Puts the caret right after the first occurrence of `text`, then types `typed` there. */
function typeAfter(handle, text, typed) {
  const view = handle.view();
  let found = null;
  view.state.doc.descendants((node, pos) => {
    if (found !== null || !node.isText) return;
    const at = node.text.indexOf(text);
    if (at !== -1) found = pos + at + text.length;
  });
  assert.notEqual(found, null, `found: ${text}`);
  view.dispatch(
    view.state.tr.setSelection(
      prose.TextSelection.create(view.state.doc, found),
    ),
  );
  view.dispatch(view.state.tr.insertText(typed));
}

const shape = (groups) =>
  groups.map((group) => ({
    heading: group.heading,
    items: group.items.map((item) => item.id),
  }));

const insertTool = () =>
  tools
    .documentToolGroups()
    .flatMap((group) => group.tools)
    .find((tool) => tool.id === "insert");

test("the Insert palette and the slash menu list the same items in the same groups", async () => {
  const handle = await open("A paragraph.\n");
  const c = context(handle);
  const groups = tools.documentToolGroups();
  const tool = insertTool();
  assert.ok(tool.search, "Insert opens as a searchable palette");
  assert.equal(tool.kind, "menu");
  // What each one lists: the palette reads its tool's choices, the slash menu the Insert tool's.
  const palette = choices.choiceSuggestions(tool.choices, c);
  const menu = slash.slashSuggestions(groups, c);
  const plain = (items) =>
    items.map(({ id, title, group, aliases, subtext }) => ({
      id,
      title,
      group,
      aliases,
      subtext,
    }));
  assert.deepEqual(plain(menu), plain(palette));
  assert.equal(menu.length, tool.choices.length, "every choice is listed");
  // With no query both show every choice under its group, in the toolbar's order.
  const all = suggest.rankSuggestions(menu, "");
  assert.deepEqual(shape(all), shape(suggest.rankSuggestions(palette, "")));
  const t = tools.DOCUMENT_TOOL_LABELS;
  assert.deepEqual(
    all.map((group) => group.heading),
    [t.insertMedia, t.insertText, t.insertLayout, t.insertDesign, t.insertData],
  );
  assert.deepEqual(
    suggest.flatSuggestions(all).map((item) => item.id),
    tool.choices.map((choice) => choice.id),
  );
  // And the same ranking for any query.
  for (const query of ["pic", "band", "quote", "chart", "streak", "zzz"])
    assert.deepEqual(
      shape(suggest.rankSuggestions(menu, query)),
      shape(suggest.rankSuggestions(palette, query)),
      query,
    );
  handle.destroy?.();
});

test("pic, img and figure list Picture first; a query matching nothing lists nothing", async () => {
  const handle = await open("A paragraph.\n");
  const menu = slash.slashSuggestions(
    tools.documentToolGroups(),
    context(handle),
  );
  for (const query of ["pic", "img", "figure", "Pic", "image", "photo"]) {
    const first = suggest.flatSuggestions(
      suggest.rankSuggestions(menu, query),
    )[0];
    assert.equal(first?.id, "picture", query);
  }
  assert.equal(
    suggest.flatSuggestions(suggest.rankSuggestions(menu, "call"))[0]?.id,
    "whitepaper-callout",
  );
  // An alias finds a block whose title does not hold it.
  assert.ok(
    suggest
      .flatSuggestions(suggest.rankSuggestions(menu, "diagram"))
      .some((item) => item.id === "reference"),
  );
  assert.deepEqual(suggest.rankSuggestions(menu, "zzqx"), []);
  handle.destroy?.();
});

test("the ranking: title start, then alias, then a word of the title, then the rest", () => {
  const item = (id, title, extra = {}) => ({ id, title, value: id, ...extra });
  const items = [
    item("a", "Dark band", { group: "One" }),
    item("b", "Bandwagon", { group: "Two" }),
    item("c", "Wide", { group: "Two", aliases: ["bandwidth"] }),
    item("d", "Other", { group: "One", subtext: "has a band" }),
  ];
  const ranked = suggest.rankSuggestions(items, "band");
  // Group Two holds the best match (a title start), so it comes first.
  assert.deepEqual(shape(ranked), [
    { heading: "Two", items: ["b", "c"] },
    { heading: "One", items: ["a", "d"] },
  ]);
  // Every word of the query must match.
  assert.deepEqual(
    suggest
      .flatSuggestions(suggest.rankSuggestions(items, "dark band"))
      .map((entry) => entry.id),
    ["a"],
  );
});

test("the keys: arrows move and wrap, Enter and Tab choose, Escape closes", () => {
  const key = (k, extra = {}) => suggest.suggestionKey({ key: k, ...extra });
  assert.equal(key("ArrowDown"), "next");
  assert.equal(key("ArrowUp"), "previous");
  assert.equal(key("Enter"), "choose");
  assert.equal(key("Tab"), "choose");
  assert.equal(key("Escape"), "close");
  assert.equal(key("Enter", { shiftKey: true }), null);
  assert.equal(key("Tab", { shiftKey: true }), null);
  assert.equal(key("Enter", { isComposing: true }), null);
  assert.equal(key("ArrowDown", { metaKey: true }), null);
  assert.equal(key("a"), null);
  const list = [{ id: "x" }, { id: "y" }, { id: "z" }];
  assert.equal(suggest.stepSuggestion(list, "x", 1), "y");
  assert.equal(suggest.stepSuggestion(list, "z", 1), "x");
  assert.equal(suggest.stepSuggestion(list, "x", -1), "z");
  assert.equal(suggest.stepSuggestion(list, undefined, 1), "x");
  assert.equal(suggest.stepSuggestion([], "x", 1), undefined);
});

test("the slash run is found at any word start, inside a column too, and nowhere else", async () => {
  const at = (text) => suggest.triggerAt(text, text.length, "/");
  assert.deepEqual(at("/pic"), { start: 0, query: "pic" });
  assert.deepEqual(at("A word /pic"), { start: 7, query: "pic" });
  assert.deepEqual(at("(/pic"), { start: 1, query: "pic" });
  assert.equal(at("a/b"), null);
  assert.equal(at("see http://x"), null);
  assert.equal(at("A word /pic more"), null, "a space ends the query");

  const handle = await open(
    [
      ":::columns",
      ":::column",
      "A word",
      ":::",
      ":::column",
      "Right cell.",
      ":::",
      ":::",
      "",
    ].join("\n"),
  );
  typeAfter(handle, "A word", " /Pic");
  const trigger = slash.slashTrigger(handle.view().state);
  assert.ok(trigger, "the slash after a word inside a column opens the menu");
  assert.equal(trigger.query, "pic");
  assert.equal(
    handle.view().state.doc.textBetween(trigger.from, trigger.to),
    "/Pic",
  );
  handle.destroy?.();
});

test("choosing from the slash menu removes only the /word and inserts the block there", async () => {
  const handle = await open("Intro text\n\nAfter.\n");
  typeAfter(handle, "Intro text", " /call");
  const callout = insertTool().choices.find(
    (choice) => choice.id === "whitepaper-callout",
  );
  // The context's state is the one before the deletion, as the menu's render saw it.
  slash.insertFromSlash(handle, context(handle), callout);
  const markdown = handle.markdown();
  assert.ok(markdown.includes(":::callout"), markdown);
  assert.ok(markdown.includes("Intro text"), markdown);
  assert.ok(!markdown.includes("/call"), markdown);
  assert.equal(slash.slashTrigger(handle.view().state), null);

  // Picture: the slash run goes, then the page's upload starts at the caret where it was.
  const pictured = await open("Lead in\n");
  typeAfter(pictured, "Lead in", " /pic");
  let started = null;
  const picture = insertTool().choices.find(
    (choice) => choice.id === "picture",
  );
  slash.insertFromSlash(
    pictured,
    context(pictured, {
      insertPicture: () => {
        started = pictured.markdown();
      },
    }),
    picture,
  );
  assert.equal(started?.trim(), "Lead in");
  handle.destroy?.();
  pictured.destroy?.();
});

test("Escape keeps the menu closed for its /word only: deleted and typed again, it opens", async () => {
  const handle = await open("Left words\n");
  const view = handle.view();
  view.updateState(
    view.state.reconfigure({
      plugins: [...view.state.plugins, slash.slashDismissPlugin()],
    }),
  );
  typeAfter(handle, "Left words", " /pic");
  assert.equal(slash.slashMenuOpen(view.state), true);
  slash.dismissSlash(handle);
  assert.equal(slash.slashMenuOpen(view.state), false, "Escape closes it");
  assert.equal(
    handle.markdown().trim(),
    "Left words /pic",
    "and keeps the text",
  );
  // Typing on after the dismissed /word keeps it closed.
  view.dispatch(view.state.tr.insertText("t"));
  assert.equal(slash.slashMenuOpen(view.state), false, "typing on");
  // Backspace five times, then "/pic" again, one transaction each; only the last state is read,
  // as a render that skipped the ones between would see it (the text is the same as before).
  for (let i = 0; i < 5; i += 1) {
    const at = view.state.selection.from;
    view.dispatch(view.state.tr.delete(at - 1, at));
  }
  for (const ch of "/pic") view.dispatch(view.state.tr.insertText(ch));
  assert.equal(handle.markdown().trim(), "Left words /pic");
  assert.equal(
    slash.slashMenuOpen(view.state),
    true,
    "a /word typed again opens the menu",
  );
  // The caret leaving the /word also ends the dismissal.
  slash.dismissSlash(handle);
  view.dispatch(
    view.state.tr.setSelection(prose.TextSelection.create(view.state.doc, 2)),
  );
  view.dispatch(
    view.state.tr.setSelection(
      prose.TextSelection.create(
        view.state.doc,
        view.state.doc.content.size - 1,
      ),
    ),
  );
  assert.equal(slash.slashMenuOpen(view.state), true, "back at the /word");
  handle.destroy?.();
});
