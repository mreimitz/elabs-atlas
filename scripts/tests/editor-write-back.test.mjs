/**
 * DG-137 (owner decision 2026-10-15, "ids join your edit"): src/managed/editing/editor-write-back.ts
 * against a stand-in Monaco editor whose model keeps an undo stack the way Monaco's does (an open
 * last step takes further edits, `pushStackElement` closes it, `popStackElement` reopens it).
 * Checks the fine-grained edits, the cursor that stays in the person's text, the write-back that
 * joins the last undo step (also after a field fill closed it), and the undo/redo flag the
 * session reads. No DOM, no Monaco.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  attachEditor,
  mapOffset,
  modelText,
  textEdits,
  undoneInEditor,
  writeBack,
  writeInto,
} = (
  await runnerImport(`${root}/src/managed/editing/editor-write-back.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

/** Apply `edits` (offsets in `before`) to `before`. */
function apply(before, edits) {
  let out = "";
  let at = 0;
  for (const edit of edits) {
    assert.ok(edit.start >= at, "sorted and not overlapping");
    out += before.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  return out + before.slice(at);
}

const selection = (a, b, c, d) => ({
  selectionStartLineNumber: a,
  selectionStartColumn: b,
  positionLineNumber: c,
  positionColumn: d,
});

/**
 * A stand-in Monaco model and editor with Monaco's undo-stack rules; an edit moves the cursors as
 * Monaco's tracked ranges do unless its cursor-state computer places them.
 */
function fakeEditor(initial, eol = "\n") {
  let value = initial;
  const undo = [];
  const redo = [];
  let selections = [selection(1, 1, 1, 1)];
  const content = new Set();
  const modelChange = new Set();
  const disposeListeners = new Set();
  const offsetAt = ({ lineNumber, column }) => {
    const lines = value.split(eol);
    let offset = 0;
    for (let i = 0; i < lineNumber - 1; i++)
      offset += lines[i].length + eol.length;
    return offset + column - 1;
  };
  const positionAt = (offset) => {
    const lines = value.split(eol);
    let rest = offset;
    for (let i = 0; i < lines.length; i++) {
      if (rest <= lines[i].length)
        return { lineNumber: i + 1, column: rest + 1 };
      rest -= lines[i].length + eol.length;
    }
    return { lineNumber: lines.length, column: lines.at(-1).length + 1 };
  };
  const fire = (event) => content.forEach((listener) => listener(event));
  /** Apply operations (ranges in the current text) as one edit, Monaco-style. */
  const edit = (operations) => {
    const ranges = operations
      .map((op) => ({
        start: offsetAt({
          lineNumber: op.range.startLineNumber,
          column: op.range.startColumn,
        }),
        end: offsetAt({
          lineNumber: op.range.endLineNumber,
          column: op.range.endColumn,
        }),
        text: op.text,
      }))
      .sort((x, y) => y.start - x.start);
    // Cursors move like Monaco's tracked ranges: one at an insertion point ends after it.
    const moved = (offset) => {
      let delta = 0;
      for (const r of [...ranges].reverse()) {
        if (offset < r.start) break;
        if (offset < r.end) return r.start + delta + r.text.length;
        delta += r.text.length - (r.end - r.start);
      }
      return offset + delta;
    };
    const carried = selections.map((s) => [
      moved(
        offsetAt({
          lineNumber: s.selectionStartLineNumber,
          column: s.selectionStartColumn,
        }),
      ),
      moved(
        offsetAt({
          lineNumber: s.positionLineNumber,
          column: s.positionColumn,
        }),
      ),
    ]);
    for (const r of ranges)
      value = value.slice(0, r.start) + r.text + value.slice(r.end);
    selections = carried.map(([anchor, active]) => {
      const a = positionAt(anchor);
      const b = positionAt(active);
      return selection(a.lineNumber, a.column, b.lineNumber, b.column);
    });
  };
  const model = {
    getValue: () => value,
    getEOL: () => eol,
    getOffsetAt: offsetAt,
    getPositionAt: positionAt,
    pushStackElement() {
      const last = undo.at(-1);
      if (last) last.open = false;
    },
    popStackElement() {
      const last = undo.at(-1);
      if (last) last.open = true;
    },
    pushEditOperations(before, operations, cursorStateComputer) {
      let last = undo.at(-1);
      if (!last || !last.open) {
        last = { before: value, open: true, cursor: before };
        undo.push(last);
      }
      redo.length = 0;
      edit(operations);
      last.after = value;
      const placed = cursorStateComputer([]);
      if (placed) selections = [...placed];
      fire({ isUndoing: false, isRedoing: false });
      return placed;
    },
  };
  const editor = {
    getModel: () => model,
    getSelections: () => selections,
    setSelections(next) {
      selections = [...next];
    },
    onDidChangeModelContent(listener) {
      content.add(listener);
      return { dispose: () => content.delete(listener) };
    },
    onDidChangeModel(listener) {
      modelChange.add(listener);
      return { dispose: () => modelChange.delete(listener) };
    },
    onDidDispose(listener) {
      disposeListeners.add(listener);
      return { dispose: () => disposeListeners.delete(listener) };
    },
  };
  return {
    editor,
    model,
    value: () => value,
    steps: () => undo.length,
    listeners: () => content.size,
    /** Typing: one keystroke's edit at the cursor, into the open step, cursor after it. */
    type(text) {
      const at = offsetAt({
        lineNumber: selections[0].positionLineNumber,
        column: selections[0].positionColumn,
      });
      const from = positionAt(at);
      model.pushEditOperations(
        selections,
        [
          {
            range: {
              startLineNumber: from.lineNumber,
              startColumn: from.column,
              endLineNumber: from.lineNumber,
              endColumn: from.column,
            },
            text,
          },
        ],
        () => null,
      );
      const to = positionAt(at + text.length);
      selections = [
        selection(to.lineNumber, to.column, to.lineNumber, to.column),
      ];
    },
    /** A field fill (DG-140): its own undo step, closed on both sides. */
    fill(text) {
      model.pushStackElement();
      this.type(text);
      model.pushStackElement();
    },
    caret(offset) {
      const p = positionAt(offset);
      selections = [selection(p.lineNumber, p.column, p.lineNumber, p.column)];
    },
    caretOffset: () =>
      offsetAt({
        lineNumber: selections[0].positionLineNumber,
        column: selections[0].positionColumn,
      }),
    undo() {
      const last = undo.pop();
      redo.push(last);
      value = last.before;
      if (last.cursor) selections = [...last.cursor]; // Monaco restores the step's cursor
      fire({ isUndoing: true, isRedoing: false });
    },
    redo() {
      const next = redo.pop();
      undo.push(next);
      value = next.after;
      fire({ isUndoing: false, isRedoing: true });
    },
    switchModel: () => modelChange.forEach((listener) => listener()),
    dispose: () => disposeListeners.forEach((listener) => listener()),
  };
}

test("textEdits: the edits turn the old text into the new one, each as small as it can be", () => {
  const pairs = [
    ["# A\n\n## B\n", "# A {#s-aaa}\n\n## B {#s-bbb}\n"],
    ["", "x\n"],
    ["a\nb\nc\n", "a\nc\n"],
    ["a\nb\nc", "a\nB\nc\nd"],
    ["one\ntwo\n", "zero\none\ntwo\nthree\n"],
    ["x\r\ny\r\n", "x {#s-abc}\r\ny\r\n"],
    ["steps:\n  - title: A\n", "steps:\n  - title: A\n    id: st-abc\n"],
  ];
  for (const [before, after] of pairs)
    assert.equal(apply(before, textEdits(before, after)), after, after);
  assert.deepEqual(textEdits("# A\n\n## B\n", "# A {#s-aaa}\n\n## B\n"), [
    { start: 3, end: 3, text: " {#s-aaa}" },
  ]);
  // A pseudo-random walk of line edits: still exact.
  let seed = 7;
  const rand = (n) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % n;
  for (let round = 0; round < 200; round++) {
    const lines = Array.from({ length: rand(12) }, () => `l${rand(5)}\n`);
    const next = lines.flatMap((line) =>
      rand(4) === 0 ? [] : rand(4) === 0 ? [line, `n${rand(5)}\n`] : [line],
    );
    const before = lines.join("");
    const after = next.join("");
    assert.equal(apply(before, textEdits(before, after)), after);
  }
});

test("textEdits: an id moved to the end of its heading keeps the words between in place", () => {
  const before = "## Risks {#s-k2p} and mitigations\n";
  const after = "## Risks and mitigations {#s-k2p}\n";
  assert.deepEqual(textEdits(before, after), [
    { start: 9, end: 18, text: "" },
    { start: 33, end: 33, text: " {#s-k2p}" },
  ]);
});

test("textEdits and mapOffset: an id moved alone or with a blank leaves the cursor after the words typed", () => {
  // [typed, saved (moveHeadingIdsToEnd), edits, cursor at the end of the words, where it lands]
  const cases = [
    [
      "## Risks {#s-k2p}?\n",
      "## Risks ? {#s-k2p}\n",
      [
        { start: 9, end: 17, text: "" },
        { start: 18, end: 18, text: " {#s-k2p}" },
      ],
      18,
      10,
    ],
    [
      "## Risks {#s-k2p}more\n",
      "## Risks more {#s-k2p}\n",
      [
        { start: 9, end: 17, text: "" },
        { start: 21, end: 21, text: " {#s-k2p}" },
      ],
      21,
      13,
    ],
    [
      "## Risks {#s-k2p} and\n",
      "## Risks and {#s-k2p}\n",
      [
        { start: 9, end: 18, text: "" },
        { start: 21, end: 21, text: " {#s-k2p}" },
      ],
      21,
      12,
    ],
    [
      "## Risks{#s-k2p} and\n",
      "## Risks and {#s-k2p}\n",
      [
        { start: 8, end: 16, text: "" },
        { start: 20, end: 20, text: " {#s-k2p}" },
      ],
      20,
      12,
    ],
  ];
  for (const [typed, saved, edits, cursor, lands] of cases) {
    assert.deepEqual(textEdits(typed, saved), edits, typed);
    assert.equal(apply(typed, edits), saved, typed);
    assert.equal(mapOffset(typed, edits, cursor), lands, typed);
    assert.equal(
      saved.slice(lands),
      " {#s-k2p}\n",
      `${typed}: in front of the id`,
    );
  }
  // A selection of the typed word keeps the word.
  const more = textEdits("## Risks {#s-k2p}more\n", "## Risks more {#s-k2p}\n");
  assert.equal(mapOffset("## Risks {#s-k2p}more\n", more, 17), 9);
  assert.equal(mapOffset("## Risks {#s-k2p}more\n", more, 21), 13);
});

test("mapOffset: a cursor at an inserted id stays in front of it; whole new lines go before it", () => {
  const before = "## Heading\nnext\n";
  const edits = textEdits(before, "## Heading {#s-abc}\nnext\n");
  assert.equal(mapOffset(before, edits, 10), 10, "in front of the id");
  assert.equal(mapOffset(before, edits, 11), 20, "the next line moves");
  assert.equal(mapOffset(before, edits, 4), 4);
  const yaml = "  - title: A\n    targets: [a]\n";
  const lines = textEdits(
    yaml,
    "  - title: A\n    id: st-abc\n    targets: [a]\n",
  );
  assert.equal(
    mapOffset(yaml, lines, 13),
    13 + 15,
    "line start: after the new line",
  );
  assert.equal(mapOffset(yaml, lines, 12), 12, "line end: stays");
  // Inside a deleted stretch: its start. After it: shifted back.
  const moved = "## Risks {#s-k2p} and mitigations\n";
  const movedEdits = textEdits(moved, "## Risks and mitigations {#s-k2p}\n");
  assert.equal(mapOffset(moved, movedEdits, 12), 9);
  assert.equal(mapOffset(moved, movedEdits, 33), 24, "end of the words typed");
  assert.equal(mapOffset(moved, movedEdits, 21), 12, "inside 'and'");
});

test("modelText: the model's line ending, no byte order mark", () => {
  assert.equal(modelText("﻿a\nb\r\nc", "\r\n"), "a\r\nb\r\nc");
  assert.equal(modelText("a\r\nb", "\n"), "a\nb");
});

test("a write-back joins the typing's undo step; one undo takes both back, redo brings both", () => {
  const f = fakeEditor("# Notes\n\nText\n");
  f.caret(15);
  f.type("\n\n## Heading");
  f.model.pushStackElement(); // Monaco closes a step on a cursor move or a pause
  const typed = f.value();
  const steps = f.steps();
  const caret = f.caretOffset();
  assert.equal(
    writeInto(
      f.editor,
      typed.replace("## Heading", "## Heading {#s-abc}"),
      selection,
    ),
    true,
  );
  assert.equal(f.value(), "# Notes\n\nText\n\n\n## Heading {#s-abc}");
  assert.equal(f.steps(), steps, "no undo step of its own");
  assert.equal(f.caretOffset(), caret, "the cursor stays in front of the id");
  f.type(" more");
  assert.equal(f.value(), "# Notes\n\nText\n\n\n## Heading more {#s-abc}");
  // Undo: the typing after the write-back (the write-back closed its step) …
  f.undo();
  assert.equal(f.value(), "# Notes\n\nText\n\n\n## Heading {#s-abc}");
  // … then the typing together with its id.
  f.undo();
  assert.equal(f.value(), "# Notes\n\nText\n");
  f.redo();
  assert.equal(f.value(), "# Notes\n\nText\n\n\n## Heading {#s-abc}");
});

test("a write-back after a field fill joins the fill's step; the typing before it stays its own", () => {
  const f = fakeEditor("Customer: \n");
  f.caret(0);
  f.type("Word ");
  f.caret(f.value().length - 1);
  f.fill("Acme");
  const steps = f.steps();
  writeInto(f.editor, "Word Customer: Acme {#s-abc}\n", selection);
  assert.equal(f.steps(), steps);
  f.undo();
  assert.equal(
    f.value(),
    "Word Customer: \n",
    "undo #1 takes back the fill and its id",
  );
  f.undo();
  assert.equal(f.value(), "Customer: \n", "undo #2 takes back the word");
});

test("a write-back that moves an id cut alone keeps the cursor right after the typed character", () => {
  const f = fakeEditor("## Risks {#s-k2p}\n");
  f.caret(17);
  f.type("?");
  f.model.pushStackElement();
  const steps = f.steps();
  writeInto(f.editor, "## Risks ? {#s-k2p}\n", selection);
  assert.equal(f.value(), "## Risks ? {#s-k2p}\n");
  assert.equal(f.steps(), steps, "no undo step of its own");
  assert.equal(f.caretOffset(), 10, "right after the '?', in front of the id");
  f.type("!");
  assert.equal(f.value(), "## Risks ?! {#s-k2p}\n", "typing goes on there");
  f.undo(); // the "!"
  assert.equal(f.value(), "## Risks ? {#s-k2p}\n");
  f.undo();
  assert.equal(
    f.value(),
    "## Risks {#s-k2p}\n",
    "one undo takes back the '?' with the move",
  );
  assert.equal(f.caretOffset(), 17, "and puts the cursor back where it was");
});

test("every selection keeps its place; an unchanged text writes nothing", () => {
  const f = fakeEditor("## A\n## B\n");
  f.editor.setSelections([selection(1, 1, 1, 5), selection(2, 4, 2, 5)]);
  writeInto(f.editor, "## A {#s-aaa}\n## B {#s-bbb}\n", selection);
  assert.deepEqual(f.editor.getSelections(), [
    selection(1, 1, 1, 5),
    selection(2, 4, 2, 5),
  ]);
  const steps = f.steps();
  writeInto(f.editor, "## A {#s-aaa}\n## B {#s-bbb}\n", selection);
  assert.equal(f.steps(), steps);
});

test("a model with CRLF line endings takes the stored text in its own line ending", () => {
  const f = fakeEditor("## A\r\nText\r\n", "\r\n");
  f.caret(4);
  writeInto(f.editor, "﻿## A {#s-aaa}\nText\n", selection);
  assert.equal(f.value(), "## A {#s-aaa}\r\nText\r\n");
  assert.equal(f.caretOffset(), 4);
});

test("attachEditor: the slot's editor takes the write-back and reports undo and redo", () => {
  assert.equal(writeBack("markdown", "x"), false, "no editor: the store alone");
  const f = fakeEditor("## A\n");
  const release = attachEditor("markdown", f.editor, selection);
  f.caret(4);
  f.type("B");
  assert.equal(undoneInEditor("markdown"), false);
  assert.equal(writeBack("markdown", "## AB {#s-aaa}\n"), true);
  assert.equal(f.value(), "## AB {#s-aaa}\n");
  assert.equal(
    undoneInEditor("markdown"),
    false,
    "the write-back is not an undo",
  );
  f.undo();
  assert.equal(undoneInEditor("markdown"), true);
  f.redo();
  assert.equal(undoneInEditor("markdown"), true);
  f.type("C");
  assert.equal(undoneInEditor("markdown"), false);
  f.undo();
  f.switchModel();
  assert.equal(
    undoneInEditor("markdown"),
    false,
    "a new document starts fresh",
  );
  assert.equal(undoneInEditor("yaml"), false, "the other slot is separate");
  release();
  assert.equal(writeBack("markdown", "x"), false);
  assert.equal(f.listeners(), 0, "released");
  // Disposing the editor releases it too.
  const g = fakeEditor("a\n");
  attachEditor("yaml", g.editor, selection);
  g.dispose();
  assert.equal(writeBack("yaml", "b\n"), false);
  // A later editor replaces an earlier one; releasing the earlier keeps the later.
  const one = fakeEditor("a\n");
  const two = fakeEditor("a\n");
  const releaseOne = attachEditor("yaml", one.editor, selection);
  const releaseTwo = attachEditor("yaml", two.editor, selection);
  releaseOne();
  assert.equal(writeBack("yaml", "b\n"), true);
  assert.equal(two.value(), "b\n");
  releaseTwo();
});

test("the Markdown binding's rewrite reaches the store first, then the mounted source editor", async () => {
  const entry = (
    await runnerImport(
      `${root}/scripts/tests/helpers/editor-write-back-entry.ts`,
      { root, configFile: false, logLevel: "error" },
    )
  ).module;
  const { attachEditor: attach, markdownBinding, markdownTextStore } = entry;
  markdownTextStore.set({ text: "## A\n", path: "managed/doc.md" });
  const f = fakeEditor("## A\n");
  const release = attach("markdown", f.editor, selection);
  f.caret(4);
  f.type("B");
  markdownTextStore.set({ text: f.value() });
  const steps = f.steps();
  const seen = [];
  const off = markdownTextStore.subscribe(() =>
    seen.push([markdownTextStore.get().text, f.value()]),
  );
  markdownBinding.rewrite("## AB {#s-aaa}\n");
  off();
  assert.deepEqual(seen, [["## AB {#s-aaa}\n", "## AB\n"]], "store first");
  assert.equal(f.value(), "## AB {#s-aaa}\n");
  assert.equal(f.steps(), steps, "joined the typing's undo step");
  assert.equal(f.caretOffset(), 5, "in front of the id");
  assert.equal(markdownBinding.undone(), false);
  f.undo();
  assert.equal(markdownBinding.undone(), true);
  assert.equal(f.value(), "## A\n");
  release();
});
