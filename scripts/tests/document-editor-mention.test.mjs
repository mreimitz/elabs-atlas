/**
 * DG-191: the visual editor's `@` reference menu. The `@` run opens at a word start only (never
 * mid-word as in an address, never inside inline code); Escape keeps the typed text and keeps
 * the menu closed for that `@word`; the list puts the recent parts first and narrows to the
 * query; a search that does not answer in the picker's time ends as "failed"; and choosing a
 * diagram, a document or a catalog entry writes exactly the directive the picker dialog
 * inserts for it with its default form, which the document parser reads back unchanged.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";
import { parseDocumentBody } from "../../server/managed/document-references.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

let window;
let engine;
let suggest;
let mention;
let picker;
let pickerMention;
let inserts;
let prose;

before(async () => {
  window = installEditorDom();
  engine = await load("src/document-editor/engine/create-editor.ts");
  suggest = await load("src/document-editor/suggest/engine.ts");
  mention = await load("src/document-editor/mention-menu.tsx");
  picker = await load("src/managed/reference-picker/model.ts");
  pickerMention = await load("src/managed/reference-picker/mention.ts");
  inserts = await load("src/managed/reference-picker/insert-directive.ts");
  prose = await import("@milkdown/kit/prose/state");
});

after(() => window?.close());

async function open(markdown, plugins = []) {
  const el = document.getElementById("root");
  el.innerHTML = "";
  const handle = await engine.createAtlasEditor({
    root: el,
    defaultValue: markdown,
  });
  if (plugins.length) {
    const view = handle.view();
    view.updateState(
      view.state.reconfigure({ plugins: [...view.state.plugins, ...plugins] }),
    );
  }
  return handle;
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
  if (typed) view.dispatch(view.state.tr.insertText(typed));
}

const DIAGRAM = uuid(301);
const DOCUMENT = uuid(302);
const COMPONENT = uuid(303);
const SELF = uuid(304);
const diagram = {
  source: "ws",
  documentId: DIAGRAM,
  title: "Architecture overview",
  kind: "diagram",
};
const documentPick = {
  source: "ws",
  documentId: DOCUMENT,
  title: "Architecture notes",
  kind: "doc",
};
const catalogPick = {
  source: "catalog",
  ref: "catalog/aws/lambda",
  title: "AWS Lambda",
  name: "aws/lambda",
};

test("the @ run opens at a word start only, never mid-word or inside inline code", async () => {
  const at = (text) => suggest.triggerAt(text, text.length, "@");
  assert.deepEqual(at("@arch"), { start: 0, query: "arch" });
  assert.deepEqual(at("See @arch"), { start: 4, query: "arch" });
  assert.deepEqual(at("(@arch"), { start: 1, query: "arch" });
  assert.equal(at("mail a@b"), null, "an address is not a mention");
  assert.equal(at("See @arch more"), null, "a space ends the query");

  const handle = await open("See this\n");
  typeAfter(handle, "See this", " @Arch");
  const run = mention.mentionTrigger(handle.view().state);
  assert.ok(run, "an @ after a space opens the menu");
  assert.equal(run.query, "Arch", "the query is kept as typed for the search");
  assert.equal(handle.view().state.doc.textBetween(run.from, run.to), "@Arch");
  assert.equal(mention.mentionMenuOpen(handle.view().state), true);

  const address = await open("Write to\n");
  typeAfter(address, "Write to", " name@example");
  assert.equal(
    mention.mentionTrigger(address.view().state),
    null,
    "mid-word: an address opens nothing",
  );

  const code = await open("Run `npm i @scope/pkg` now\n");
  typeAfter(code, "npm i @scope", "");
  assert.equal(
    mention.mentionTrigger(code.view().state),
    null,
    "inside inline code opens nothing",
  );
  handle.destroy?.();
  address.destroy?.();
  code.destroy?.();
});

test("Escape closes the @ menu, keeps the text, and keeps it closed for that @word only", async () => {
  const handle = await open("Left words\n", [mention.mentionDismissPlugin()]);
  const view = handle.view();
  typeAfter(handle, "Left words", " @arc");
  assert.equal(mention.mentionMenuOpen(view.state), true);
  mention.dismissMention(handle);
  assert.equal(mention.mentionMenuOpen(view.state), false, "Escape closes it");
  assert.equal(
    handle.markdown().trim(),
    "Left words @arc",
    "and keeps the text",
  );
  view.dispatch(view.state.tr.insertText("h"));
  assert.equal(mention.mentionMenuOpen(view.state), false, "typing on");
  for (let i = 0; i < "@arch".length; i += 1) {
    const at = view.state.selection.from;
    view.dispatch(view.state.tr.delete(at - 1, at));
  }
  for (const ch of "@arc") view.dispatch(view.state.tr.insertText(ch));
  assert.equal(
    mention.mentionMenuOpen(view.state),
    true,
    "an @word typed again opens the menu",
  );
  handle.destroy?.();
});

test("the @ list: recent parts first and narrowed to the query, each part once, groups in order", () => {
  const recent = picker.recentSection(
    [
      { id: COMPONENT, kind: "component", title: "Payment component" },
      { id: DIAGRAM, kind: "diagram", title: "Architecture overview" },
      { id: SELF, kind: "doc", title: "This document" },
    ],
    SELF,
  );
  const ids = (items) => items.map((item) => item.id);
  const groups = (items) => [...new Set(items.map((item) => item.group))];

  // No query: every recent part (never the document itself), then what the lists offer.
  const all = pickerMention.mentionSuggestions({
    recent,
    found: [catalogPick, documentPick, diagram],
    foundQuery: "",
    query: "",
  });
  assert.deepEqual(ids(all), [
    `ws:${COMPONENT}`,
    `ws:${DIAGRAM}`,
    `ws:${DOCUMENT}`,
    "catalog:catalog/aws/lambda",
  ]);
  assert.deepEqual(groups(all), ["Recent", "Documents", "Catalog"]);

  // A query narrows the recent parts; the search's own answer for it is kept as it came.
  const typed = pickerMention.mentionSuggestions({
    recent,
    found: [catalogPick, documentPick, diagram],
    foundQuery: "arch",
    query: "arch",
  });
  assert.deepEqual(ids(typed), [
    `ws:${DIAGRAM}`,
    `ws:${DOCUMENT}`,
    "catalog:catalog/aws/lambda",
  ]);
  assert.equal(typed[0].group, "Recent", "the recent match comes first");

  // An answer to an earlier query is narrowed at once to the query typed since.
  const stale = pickerMention.mentionSuggestions({
    recent: picker.recentSection([], null),
    found: [catalogPick, documentPick, diagram],
    foundQuery: "",
    query: "lamb",
  });
  assert.deepEqual(ids(stale), ["catalog:catalog/aws/lambda"]);

  // Each suggestion carries the directive the picker inserts with the default form.
  for (const pick of [diagram, documentPick, catalogPick]) {
    const item = pickerMention.mentionSuggestion(pick, "Any");
    assert.deepEqual(
      item.value,
      picker.directiveFor(pick, picker.defaultForm(pick)),
    );
  }
});

test("DG-261: a project found by @ is under Projects, after Documents, and inserts its card", () => {
  const projectPick = {
    source: "ws",
    documentId: uuid(305),
    title: "Atlas",
    kind: "project",
  };
  const items = pickerMention.mentionSuggestions({
    recent: picker.recentSection([], null),
    found: [catalogPick, projectPick, documentPick, diagram],
    foundQuery: "",
    query: "",
  });
  assert.deepEqual(
    items.map((item) => item.group),
    ["Diagrams", "Documents", "Projects", "Catalog"],
  );
  const item = items[2];
  assert.equal(item.subtext, "Project");
  assert.deepEqual(item.value, {
    name: "project",
    attributes: { ref: `ws/${uuid(305)}` },
  });
});

test("DG-258: a product found by @ is under Products, after Projects and before the Catalog, and inserts its card", () => {
  const productPick = {
    source: "ws",
    documentId: uuid(306),
    title: "Data Gateway",
    kind: "product",
  };
  const projectPick = {
    source: "ws",
    documentId: uuid(305),
    title: "Atlas",
    kind: "project",
  };
  const items = pickerMention.mentionSuggestions({
    recent: picker.recentSection([], null),
    found: [catalogPick, productPick, projectPick, documentPick, diagram],
    foundQuery: "",
    query: "",
  });
  assert.deepEqual(
    items.map((item) => item.group),
    ["Diagrams", "Documents", "Projects", "Products", "Catalog"],
  );
  const item = items[3];
  assert.equal(item.subtext, "Product");
  assert.deepEqual(item.value, {
    name: "product",
    attributes: { ref: `ws/${uuid(306)}` },
  });
});

test("the @ search goes through the picker's search and fails at the picker's time limit", async () => {
  const hit = {
    id: DIAGRAM,
    title: "Architecture overview",
    kind: "diagram",
    folderId: null,
    source: "head",
    titleMatch: true,
  };
  const queries = [];
  const reads = (searchDocuments) => ({
    client: {
      searchDocuments,
      listDocuments: async () => ({ items: [], nextCursor: null }),
      listLibrary: async () => ({ items: [], nextCursor: null }),
      listFolders: async () => ({ items: [], nextCursor: null }),
    },
    catalog: async () => [],
  });
  const answered = await pickerMention.searchMentions(
    reads(async ({ query }) => {
      queries.push(query);
      return { items: [hit], nextCursor: null };
    }),
    "Arch",
    new AbortController().signal,
    { selfId: SELF },
  );
  assert.deepEqual(answered, { status: "ready", picks: [diagram] });
  assert.deepEqual(queries, ["Arch"]);

  // A search that never answers: the deadline is the picker's, and it ends as "failed".
  let fire = null;
  let waited = null;
  let aborted = false;
  const pending = pickerMention.searchMentions(
    reads(
      ({ signal }) =>
        new Promise(() => {
          signal?.addEventListener("abort", () => {
            aborted = true;
          });
        }),
    ),
    "Arch",
    new AbortController().signal,
    {
      timers: {
        set: (fn, ms) => {
          fire = fn;
          waited = ms;
          return 1;
        },
        clear: () => {},
      },
    },
  );
  assert.equal(waited, picker.PICKER_LOAD_TIMEOUT_MS);
  fire();
  assert.deepEqual(await pending, { status: "failed" });
  assert.equal(aborted, true, "the search's read is aborted");

  // The empty row says so, rather than "loading".
  assert.equal(
    mention.mentionEmptyText("failed"),
    mention.MENTION_MENU_LABELS.failed,
  );
  assert.notEqual(
    mention.mentionEmptyText("failed"),
    mention.mentionEmptyText("loading"),
  );
});

test("round trip: @ writes the picker's directive for a diagram, a document and a catalog entry", async () => {
  for (const pick of [diagram, documentPick, catalogPick]) {
    const expected = picker.directiveLine(
      picker.directiveFor(pick, picker.defaultForm(pick)),
    );
    const handle = await open("Intro text\n\nAfter.\n");
    typeAfter(handle, "Intro text", " @Arch");
    const [item] = pickerMention.mentionSuggestions({
      recent: picker.recentSection([], null),
      found: [pick],
      foundQuery: "Arch",
      query: "Arch",
    });
    mention.insertFromMention(handle, item.value, inserts.insertDirective);
    const saved = handle.markdown();
    // The @word and the space before it go; the sentence stays as it was before them.
    assert.equal(saved, `Intro text\n\n${expected}\n\nAfter.\n`, pick.title);
    // The caret is back at the end of the sentence, not on the new block.
    const { selection } = handle.view().state;
    assert.equal(selection.empty, true);
    assert.equal(selection.$from.parent.textContent, "Intro text");
    assert.equal(selection.$from.parentOffset, "Intro text".length);

    // The saved Markdown parses back to the same directive.
    const parsed = parseDocumentBody(saved).directives.filter(
      (directive) => directive.name !== "pagebreak",
    );
    assert.equal(parsed.length, 1, saved);
    const spec = picker.directiveFor(pick, picker.defaultForm(pick));
    assert.equal(parsed[0].name, spec.name);
    assert.deepEqual(parsed[0].attributes, spec.attributes);
    handle.destroy?.();
  }
});

test("an @word mid-sentence goes with one of its spaces; the caret stays between the words", async () => {
  const handle = await open("See this for details.\n");
  typeAfter(handle, "See this", " @arch");
  const spec = picker.directiveFor(diagram, picker.defaultForm(diagram));
  mention.insertFromMention(handle, spec, inserts.insertDirective);
  assert.equal(
    handle.markdown(),
    `See this for details.\n\n${picker.directiveLine(spec)}\n`,
  );
  const { selection } = handle.view().state;
  assert.equal(selection.$from.parent.textContent, "See this for details.");
  assert.equal(selection.$from.parentOffset, "See this".length);
  handle.destroy?.();
});

test("an @word alone on its line becomes the reference, with no empty line left", async () => {
  const handle = await open("First.\n\n@arch\n\nLast.\n");
  typeAfter(handle, "@arch", "");
  const spec = picker.directiveFor(diagram, picker.defaultForm(diagram));
  mention.insertFromMention(handle, spec, inserts.insertDirective);
  assert.equal(
    handle.markdown(),
    `First.\n\n${picker.directiveLine(spec)}\n\nLast.\n`,
  );
  const view = handle.view();
  view.dispatch(view.state.tr.insertText("Then "));
  assert.equal(
    handle.markdown(),
    `First.\n\n${picker.directiveLine(spec)}\n\nThen Last.\n`,
    "the caret is after the new block",
  );
  handle.destroy?.();
});
