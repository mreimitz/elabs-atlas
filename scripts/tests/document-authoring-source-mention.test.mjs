/**
 * DG-160 (owner decision): the Markdown source editor's `@` menu. The `@` run opens where the
 * visual editor's does (a word start in prose), never in a directive line, a heading, inline
 * code, a code fence or front matter; choosing a diagram, a document or a catalog entry writes
 * byte for byte the directive line the visual editor's `@` menu and the picker dialog write, as
 * one edit that the document parser reads back unchanged; and the picker's Source insert is the
 * same edit (`pickedEdit`).
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";
import {
  decodeDirectiveValue,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

let window;
let engine;
let mention;
let picker;
let pickerMention;
let inserts;
let prose;
let source;

before(async () => {
  window = installEditorDom();
  engine = await load("src/document-editor/engine/create-editor.ts");
  mention = await load("src/document-editor/mention-menu.tsx");
  picker = await load("src/managed/reference-picker/model.ts");
  pickerMention = await load("src/managed/reference-picker/mention.ts");
  inserts = await load("src/managed/reference-picker/insert-directive.ts");
  source = await load("src/managed/authoring/source-mention.ts");
  prose = await import("@milkdown/kit/prose/state");
});

after(() => window?.close());

const DIAGRAM = uuid(311);
const DOCUMENT = uuid(312);
const picks = [
  {
    source: "ws",
    documentId: DIAGRAM,
    title: "Architecture overview",
    kind: "diagram",
  },
  {
    source: "ws",
    documentId: DOCUMENT,
    title: "Architecture notes",
    kind: "doc",
  },
  {
    source: "catalog",
    ref: "catalog/aws/lambda",
    title: "AWS Lambda",
    name: "aws/lambda",
  },
];

/** The caret where `|` stands in `text`. */
function caret(text) {
  const offset = text.indexOf("|");
  const value = text.slice(0, offset) + text.slice(offset + 1);
  const before = value.slice(0, offset);
  const line = before.split("\n").length;
  const column = before.length - (before.lastIndexOf("\n") + 1) + 1;
  return {
    source: value,
    line,
    column,
    lineText: value.split("\n")[line - 1],
  };
}

/** A Monaco stand-in: a model of lines, the caret, and the edit calls the menu makes. */
function fakeEditor(text) {
  const position = caret(text);
  let lines = position.source.split("\n");
  const state = {
    position: { lineNumber: position.line, column: position.column },
    undoStops: 0,
    edits: 0,
    focused: false,
  };
  const model = {
    getValue: () => lines.join("\n"),
    getLineContent: (n) => lines[n - 1],
    getLineCount: () => lines.length,
    getEOL: () => "\n",
  };
  return {
    state,
    value: () => lines.join("\n"),
    getModel: () => model,
    getPosition: () => state.position,
    getSelection: () => ({ isEmpty: () => true }),
    setPosition: (next) => {
      state.position = next;
    },
    pushUndoStop: () => {
      state.undoStops++;
    },
    focus: () => {
      state.focused = true;
    },
    executeEdits: (_source, edits) => {
      state.edits += edits.length;
      for (const { range, text: inserted } of edits) {
        assert.equal(range.startLineNumber, range.endLineNumber);
        const lineText = lines[range.startLineNumber - 1];
        const next =
          lineText.slice(0, range.startColumn - 1) +
          inserted +
          lineText.slice(range.endColumn - 1);
        lines = [
          ...lines.slice(0, range.startLineNumber - 1),
          ...next.split("\n"),
          ...lines.slice(range.startLineNumber),
        ];
      }
    },
  };
}

test("the @ run opens at a word start in prose only", () => {
  const at = (text) => source.sourceMention(caret(text));
  assert.deepEqual(at("@arch|"), { line: 1, from: 1, to: 6, query: "arch" });
  assert.deepEqual(at("See @arch|"), {
    line: 1,
    from: 5,
    to: 10,
    query: "arch",
  });
  assert.deepEqual(at("Intro\n\n(@ar|"), {
    line: 3,
    from: 2,
    to: 5,
    query: "ar",
  });
  assert.equal(at("- item @x|").query, "x", "a list item is prose");
  assert.equal(at("    - nested @x|").query, "x", "so is a nested one");
  assert.equal(at("> quoted @x|").query, "x");
  assert.equal(at("@|").query, "", "a bare @ opens the menu");
  assert.equal(at("mail a@b|"), null, "an address is not a mention");
  assert.equal(at("See @arch more|"), null, "a space ends the query");
  assert.equal(at("Run `npm i @scope|"), null, "inside inline code");
  assert.equal(at("# Title @x|"), null, "a heading");
  assert.equal(at('::diagram{ref="@da|"}'), null, "the ref= completion's");
  assert.equal(at("    code @x|"), null, "indented code");
  assert.equal(at("```\n@da|\n```"), null, "a code fence");
  assert.equal(at("---\nt: @da|\n---\n"), null, "front matter");
});

/** What the visual editor's `@` menu writes for `pick` (DG-191's insert path). */
async function visualDirective(pick) {
  const el = document.getElementById("root");
  el.innerHTML = "";
  const handle = await engine.createAtlasEditor({
    root: el,
    defaultValue: "Intro text\n",
  });
  const view = handle.view();
  const end = view.state.doc.firstChild.nodeSize - 1;
  view.dispatch(
    view.state.tr.setSelection(prose.TextSelection.create(view.state.doc, end)),
  );
  view.dispatch(view.state.tr.insertText(" @Arch"));
  const [item] = pickerMention.mentionSuggestions({
    recent: picker.recentSection([], null),
    found: [pick],
    foundQuery: "Arch",
    query: "Arch",
  });
  mention.insertFromMention(handle, item.value, inserts.insertDirective);
  const markdown = handle.markdown();
  handle.destroy?.();
  return { spec: item.value, line: markdown.split("\n")[2] };
}

test("round trip: Source @ writes the directive the visual @ menu and the picker dialog write", async () => {
  for (const pick of picks) {
    const visual = await visualDirective(pick);
    const dialog = picker.directiveLine(
      picker.directiveFor(pick, picker.defaultForm(pick)),
    );
    assert.equal(visual.line, dialog, `${pick.title}: visual = dialog`);

    const editor = fakeEditor("Intro text @Arch|\n\nAfter.");
    assert.equal(source.insertSourceMention(editor, visual.spec, "test"), true);
    const saved = editor.value();
    assert.equal(saved, `Intro text\n${dialog}\n\nAfter.`, pick.title);
    assert.equal(saved.split("\n")[1], visual.line, "byte for byte");
    // One edit, one undo step; the caret is back at the end of the sentence.
    assert.equal(editor.state.edits, 1);
    assert.equal(editor.state.undoStops, 2);
    assert.deepEqual(editor.state.position, {
      lineNumber: 1,
      column: "Intro text".length + 1,
    });
    assert.equal(editor.state.focused, true);

    const parsed = parseDocumentBody(saved);
    assert.deepEqual(
      parsed.diagnostics.filter((d) => d.severity === "error"),
      [],
    );
    assert.equal(parsed.directives.length, 1, saved);
    assert.equal(parsed.directives[0].name, visual.spec.name);
    assert.deepEqual(parsed.directives[0].attributes, visual.spec.attributes);
  }
});

test("an @word alone on its line becomes the directive; mid-sentence the words close up", () => {
  const spec = picker.directiveFor(picks[0], picker.defaultForm(picks[0]));
  const line = picker.directiveLine(spec);

  const alone = fakeEditor("First.\n\n@arch|\n\nLast.");
  source.insertSourceMention(alone, spec, "test");
  assert.equal(alone.value(), `First.\n\n${line}\n\nLast.`);
  assert.deepEqual(alone.state.position, {
    lineNumber: 3,
    column: line.length + 1,
  });

  const middle = source.mentionEdit(
    "See @arch| for details.".replace("|", ""),
    { from: 5, to: 10 },
    spec,
    "\n",
  );
  assert.equal(middle.text, `See for details.\n${line}`);
  assert.deepEqual(middle.caret, { lineOffset: 0, column: 4 });

  const none = fakeEditor("No mention here|");
  assert.equal(source.insertSourceMention(none, spec, "test"), false);
  assert.equal(none.value(), "No mention here");
});

test("the picker's Source insert: the directive on an empty line, else on a new line after it", () => {
  const spec = { name: "diagram", attributes: { ref: `ws/${DIAGRAM}` } };
  const line = picker.directiveLine(spec);
  assert.deepEqual(source.pickedEdit("   ", spec, "\n"), {
    startColumn: 1,
    endColumn: 4,
    text: line,
  });
  assert.deepEqual(source.pickedEdit("Text", spec, "\r\n"), {
    startColumn: 5,
    endColumn: 5,
    text: `\r\n${line}`,
  });
});

test("caption quotes: Visual and Source write byte-identical directive text that reads back the same caption", async () => {
  const pick = picks[0];
  for (const caption of [
    'The "core" flow',
    'Orders & "pay"',
    "Plain caption",
  ]) {
    const spec = picker.directiveFor(pick, {
      form: "figure",
      lens: "visual",
      caption,
    });
    // Visual: the picker's and the `@` menu's insert path, saved through the editor.
    const el = document.getElementById("root");
    el.innerHTML = "";
    const handle = await engine.createAtlasEditor({
      root: el,
      defaultValue: "Intro text\n",
    });
    const view = handle.view();
    view.dispatch(
      view.state.tr.setSelection(
        prose.TextSelection.create(
          view.state.doc,
          view.state.doc.firstChild.nodeSize - 1,
        ),
      ),
    );
    inserts.insertDirective(handle, spec);
    const visual = handle.markdown().split("\n")[2];
    handle.destroy?.();

    // Source: the picker dialog's insert and the `@` menu's.
    const dialog = fakeEditor("Intro text\n|");
    source.insertPickedSource(dialog, 2, spec, "test");
    const typed = fakeEditor("Intro text\n@Arch|");
    source.insertSourceMention(typed, spec, "test");

    assert.equal(dialog.value().split("\n")[1], visual, caption);
    assert.equal(typed.value().split("\n")[1], visual, caption);
    for (const saved of [dialog.value(), typed.value()]) {
      const parsed = parseDocumentBody(saved);
      assert.equal(parsed.directives.length, 1, saved);
      // Values come back as written; the figure reads them with references decoded.
      assert.equal(
        decodeDirectiveValue(parsed.directives[0].attributes.caption),
        caption,
      );
    }
  }
});
