// DG-577: typing over a selection made backwards (Shift+Home, Shift+ArrowLeft) keeps
// every typed character. The Source, YAML and documentation editors run Monaco with
// `editContext: false` (assistive tech reads the textarea), so typed text goes through
// Monaco's hidden-textarea input logic. Monaco 0.55.1 wrote a backward selection into
// that textarea as selectionStart > selectionEnd: the browser collapsed it, and
// deduceInput took the larger offset as the common prefix, so the first typed
// character was dropped. patches/monaco-editor@0.55.1.patch writes every selection
// forwards. These tests drive Monaco's own installed (patched) modules.
import assert from "node:assert/strict";
import { test } from "node:test";

const base = "monaco-editor/esm/vs/editor/";
const { SimplePagedScreenReaderStrategy } = await import(
  `${base}browser/controller/editContext/screenReaderUtils.js`
);
const { TextAreaState } = await import(
  `${base}browser/controller/editContext/textArea/textAreaEditContextState.js`
);
const { Selection } = await import(`${base}common/core/selection.js`);

// The smallest model the screen-reader strategy reads: one line of text.
function oneLineModel(line) {
  const model = {
    getValueInRange(range) {
      if (range.startLineNumber !== 1 || range.endLineNumber !== 1) {
        assert.fail("one-line model read outside its line");
      }
      return line.slice(range.startColumn - 1, range.endColumn - 1);
    },
    getValueLengthInRange(range) {
      return model.getValueInRange(range).length;
    },
    getLineCount: () => 1,
    getLineMaxColumn: () => line.length + 1,
  };
  return model;
}

// What the textarea holds for an editor selection, as Monaco writes it when no
// screen reader is known to be off (the default `accessibilitySupport: "auto"`).
function written(line, selection) {
  const strategy = new SimplePagedScreenReaderStrategy();
  return TextAreaState.fromScreenReaderContentState(
    strategy.fromEditorSelection(oneLineModel(line), selection, 10, true),
  );
}

// The text Monaco types after one character replaced the textarea's selection.
function typed(previous, character) {
  const value =
    previous.value.slice(
      0,
      Math.min(previous.selectionStart, previous.selectionEnd),
    ) +
    character +
    previous.value.slice(
      Math.max(previous.selectionStart, previous.selectionEnd),
    );
  const caret =
    Math.min(previous.selectionStart, previous.selectionEnd) + character.length;
  const current = new TextAreaState(value, caret, caret, null, undefined);
  return TextAreaState.deduceInput(previous, current, false).text;
}

test("a backward selection is written forwards into the textarea", () => {
  // `# first` selected from its end back to column 1, as Shift+Home leaves it.
  const backward = new Selection(1, 8, 1, 1);
  assert.equal(backward.getDirection(), 1, "the selection runs right to left");
  const state = written("# first", backward);
  assert.equal(state.value, "# first");
  assert.deepEqual([state.selectionStart, state.selectionEnd], [0, 7]);
});

test("the first character typed over a backward selection is kept", () => {
  for (const character of ["#", "x", "-"]) {
    const state = written("# first", new Selection(1, 8, 1, 1));
    assert.equal(
      typed(state, character),
      character,
      `typing ${character} over the line`,
    );
  }
});

// Guard, passes with and without the patch: forward selections are unchanged.
test("a forward selection still types as before", () => {
  const state = written("# first", new Selection(1, 1, 1, 8));
  assert.deepEqual([state.selectionStart, state.selectionEnd], [0, 7]);
  assert.equal(typed(state, "#"), "#");
});
