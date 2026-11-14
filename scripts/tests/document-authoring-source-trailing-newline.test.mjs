/**
 * DG-160 follow-up (release defect): a Source-mode reference insert never removes a line break
 * the file had. The picker's insert (`insertPickedSource`) and the `@` menu's
 * (`insertSourceMention`) write the directive in place of an empty line; on the file's last
 * line, which is empty only because the file ends with a line break, that break must stay.
 * Mid-file the insert is unchanged.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";
import { parseDocumentBody } from "../../server/managed/document-references.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

let picker;
let source;

before(async () => {
  picker = await load("src/managed/reference-picker/model.ts");
  source = await load("src/managed/authoring/source-mention.ts");
});

const spec = { name: "diagram", attributes: { ref: `ws/${uuid(411)}` } };

/** The caret where `|` stands in `text`. */
function caret(text) {
  const offset = text.indexOf("|");
  const value = text.slice(0, offset) + text.slice(offset + 1);
  const before = value.slice(0, offset);
  return {
    value,
    line: before.split("\n").length,
    column: before.length - (before.lastIndexOf("\n") + 1) + 1,
  };
}

/** A Monaco stand-in: a model of lines, the caret, and the edit calls the inserts make. */
function fakeEditor(text) {
  const at = caret(text);
  let lines = at.value.split("\n");
  const state = {
    position: { lineNumber: at.line, column: at.column },
  };
  const model = {
    getValue: () => lines.join("\n"),
    getLineContent: (n) => lines[n - 1],
    getLineCount: () => lines.length,
    getEOL: () => "\n",
  };
  return {
    state,
    line: at.line,
    value: () => lines.join("\n"),
    getModel: () => model,
    getPosition: () => state.position,
    getSelection: () => ({ isEmpty: () => true }),
    setPosition: (next) => {
      state.position = next;
    },
    pushUndoStop: () => {},
    focus: () => {},
    executeEdits: (_source, edits) => {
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

const parsesTo = (saved) => {
  const parsed = parseDocumentBody(saved);
  assert.equal(parsed.directives.length, 1, saved);
  assert.deepEqual(parsed.directives[0].attributes, spec.attributes);
};

test("picker insert on the empty last line keeps the file's trailing line break", () => {
  const line = picker.directiveLine(spec);
  const editor = fakeEditor("# Title\n\nText.\n|");
  source.insertPickedSource(editor, editor.line, spec, "test");
  assert.equal(editor.value(), `# Title\n\nText.\n${line}\n`);
  parsesTo(editor.value());
});

test("picker insert on an empty line mid-file writes the directive on that line only", () => {
  const line = picker.directiveLine(spec);
  const editor = fakeEditor("# Title\n|\nText.\n");
  source.insertPickedSource(editor, editor.line, spec, "test");
  assert.equal(editor.value(), `# Title\n${line}\nText.\n`);
  parsesTo(editor.value());
});

test("picker insert after a last line with text adds no line break the file did not have", () => {
  const line = picker.directiveLine(spec);
  const editor = fakeEditor("# Title\n\nText.|");
  source.insertPickedSource(editor, editor.line, spec, "test");
  assert.equal(editor.value(), `# Title\n\nText.\n${line}`);
});

test("@ insert on the last line keeps the line break the empty last line stood on", () => {
  const line = picker.directiveLine(spec);
  // The person typed `@arch` on the empty last line of `# Title\n\nText.\n`.
  const editor = fakeEditor("# Title\n\nText.\n@arch|");
  assert.equal(source.insertSourceMention(editor, spec, "test"), true);
  assert.equal(editor.value(), `# Title\n\nText.\n${line}\n`);
  // The caret stays at the end of the directive.
  assert.deepEqual(editor.state.position, {
    lineNumber: 4,
    column: line.length + 1,
  });
  parsesTo(editor.value());
});

test("@ insert mid-file is unchanged: the line becomes the directive, the next line stays", () => {
  const line = picker.directiveLine(spec);
  const editor = fakeEditor("# Title\n\n@arch|\n\nText.\n");
  assert.equal(source.insertSourceMention(editor, spec, "test"), true);
  assert.equal(editor.value(), `# Title\n\n${line}\n\nText.\n`);
  assert.deepEqual(editor.state.position, {
    lineNumber: 3,
    column: line.length + 1,
  });
  // Mid-sentence on the last line, the directive goes on a new line after it, as before.
  const middle = fakeEditor("# Title\n\nSee @arch|");
  source.insertSourceMention(middle, spec, "test");
  assert.equal(middle.value(), `# Title\n\nSee\n${line}`);
});
