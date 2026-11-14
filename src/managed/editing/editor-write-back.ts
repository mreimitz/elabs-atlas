/**
 * DG-137 (owner decision 2026-10-15, "ids join your edit"): how the text a save sends (new story
 * step and heading ids, DG-122's zone `flow` conversion) reaches the source editor showing it.
 *
 * The editor package applies a changed `value` as an edit of its own, with no cursor state:
 * Monaco then moves a cursor at the insertion point after the inserted id, and the edit becomes
 * an undo step of its own whenever the step before it was closed (a field fill closes its step).
 * So the session's write-back is applied here, straight to the model, before the editor sees the
 * new `value` (which it then finds equal and leaves alone):
 * - as fine-grained edits (`textEdits`), so every character the person typed keeps its place;
 * - joined to the last undo step (`popStackElement` reopens it, `pushStackElement` closes it
 *   again), so one undo takes back the person's change together with the ids its save added,
 *   and one redo brings both back;
 * - with every cursor and selection kept where it was in the person's text (`mapOffset`): an id
 *   inserted at the cursor leaves the cursor in front of it.
 * Each source editor registers itself under its slot (`attachEditor`); it also records whether
 * the text it shows came from an undo or redo, which the session reads (`undoneInEditor`): after
 * one, a save sends ids without writing them into the editor, so the next undo goes on taking
 * back the person's own steps.
 *
 * React-free and Monaco-free (the editor and its `Selection` class are passed in), so its rules
 * are testable against a stand-in editor.
 */

/** A replacement of `before.slice(start, end)` by `text`; offsets are in the text before. */
export interface TextEdit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** The most differing lines the line diff aligns; past it, the changed region is one edit. */
const MAX_LINE_DIFF = 1000;
/** The longest token a fine edit treats as moved within a line (`{#` + a 64-character id + `} `). */
const MAX_MOVED = 72;

function splitLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

/**
 * The shortest line edit script from `a` to `b` (Myers): "e" keeps a line, "d" deletes one of
 * `a`, "i" inserts one of `b`. Null when more than `MAX_LINE_DIFF` lines differ.
 */
function lineScript(a: readonly string[], b: readonly string[]) {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  // v before step d, for diagonals -d-1 … d+1 (all the backtrack reads).
  const trace: Int32Array[] = [];
  for (let d = 0; d <= Math.min(max, MAX_LINE_DIFF); d++) {
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!)
          ? v[offset + k + 1]!
          : v[offset + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) return backtrack(trace, n, m);
    }
  }
  return null;
}

function backtrack(trace: Int32Array[], n: number, m: number) {
  const ops: ("e" | "d" | "i")[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; d--) {
    const band = trace[d]!;
    const at = (k: number) => band[k + d + 1]!;
    const k = x - y;
    const prevK =
      k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push("e");
      x--;
      y--;
    }
    if (d > 0) ops.push(x === prevX ? "i" : "d");
    x = prevX;
    y = prevY;
  }
  return ops.reverse();
}

/**
 * The edits within one changed stretch: the differing middle after the common start and end,
 * or, when that middle is a token moved from the inside to the end (`{#id} ` or `{#id}` out,
 * ` {#id}` in, the person's words between kept), a deletion and an insertion, whatever blanks
 * leave or come with the token: a cursor after the words then stays in front of the moved id.
 */
function inlineEdits(old: string, next: string, base: number): TextEdit[] {
  if (old === next) return [];
  const shorter = Math.min(old.length, next.length);
  let p = 0;
  while (p < shorter && old[p] === next[p]) p++;
  let s = 0;
  while (
    s < shorter - p &&
    old[old.length - 1 - s] === next[next.length - 1 - s]
  )
    s++;
  const oldMid = old.slice(p, old.length - s);
  const newMid = next.slice(p, next.length - s);
  const start = base + p;
  if (oldMid.length > 0)
    for (let k = 1; k < oldMid.length && k <= MAX_MOVED; k++) {
      const kept = oldMid.slice(k);
      if (!newMid.startsWith(kept)) continue;
      const out = oldMid.slice(0, k);
      const back = newMid.slice(kept.length);
      const token = out.trim();
      if (token === "" || token !== back.trim()) continue;
      return [
        { start, end: start + k, text: "" },
        {
          start: start + oldMid.length,
          end: start + oldMid.length,
          text: back,
        },
      ];
    }
  return [{ start, end: start + oldMid.length, text: newMid }];
}

/**
 * Edits that turn `before` into `after`, each as small as the change allows: changed lines are
 * found by a line diff, and within a line only the differing characters are replaced. Sorted,
 * never overlapping, so a cursor can be carried across them (`mapOffset`).
 */
export function textEdits(before: string, after: string): TextEdit[] {
  if (before === after) return [];
  const a = splitLines(before);
  const b = splitLines(after);
  // The common first and last lines are left out of the line diff.
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++;
  const offsets = [0];
  for (const line of a) offsets.push(offsets.at(-1)! + line.length);
  const oldLines = a.slice(head, a.length - tail);
  const newLines = b.slice(head, b.length - tail);
  const script = lineScript(oldLines, newLines);
  if (script === null)
    return inlineEdits(oldLines.join(""), newLines.join(""), offsets[head]!);
  const edits: TextEdit[] = [];
  let i = 0;
  let j = 0;
  let index = 0;
  while (index < script.length) {
    if (script[index] === "e") {
      i++;
      j++;
      index++;
      continue;
    }
    const fromOld = i;
    const fromNew = j;
    while (index < script.length && script[index] !== "e") {
      if (script[index] === "d") i++;
      else j++;
      index++;
    }
    if (i - fromOld === j - fromNew)
      for (let line = 0; line < i - fromOld; line++)
        edits.push(
          ...inlineEdits(
            oldLines[fromOld + line]!,
            newLines[fromNew + line]!,
            offsets[head + fromOld + line]!,
          ),
        );
    else
      edits.push(
        ...inlineEdits(
          oldLines.slice(fromOld, i).join(""),
          newLines.slice(fromNew, j).join(""),
          offsets[head + fromOld]!,
        ),
      );
  }
  return edits;
}

/**
 * Where `offset` of `before` lands once `edits` are applied. An offset inside a replaced or
 * deleted stretch goes to its start. At an insertion point it stays in front of the inserted
 * text (the person's text ends there), except before whole inserted lines at a line start: it
 * belongs to the line that follows and moves with it.
 */
export function mapOffset(
  before: string,
  edits: readonly TextEdit[],
  offset: number,
): number {
  let delta = 0;
  for (const edit of edits) {
    if (offset < edit.start) break;
    const removed = edit.end - edit.start;
    if (offset === edit.start && removed === 0) {
      const wholeLines =
        edit.text.endsWith("\n") &&
        (edit.start === 0 || before[edit.start - 1] === "\n");
      if (!wholeLines) break;
    } else if (offset < edit.end) return edit.start + delta;
    delta += edit.text.length - removed;
  }
  return offset + delta;
}

/** `stored` as a model with line ending `eol` holds it: no byte order mark, one line ending. */
export function modelText(stored: string, eol: string): string {
  const text = stored.startsWith("﻿") ? stored.slice(1) : stored;
  return text.replace(/\r\n|\r|\n/g, eol);
}

/** Monaco's `ISelection`. */
export interface EditorSelection {
  readonly selectionStartLineNumber: number;
  readonly selectionStartColumn: number;
  readonly positionLineNumber: number;
  readonly positionColumn: number;
}

interface EditorPosition {
  readonly lineNumber: number;
  readonly column: number;
}

interface EditorRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

interface Disposable {
  dispose(): void;
}

/** The parts of Monaco's `ITextModel` the write-back uses. */
export interface WriteBackModel {
  getValue(): string;
  getEOL(): string;
  getOffsetAt(position: EditorPosition): number;
  getPositionAt(offset: number): EditorPosition;
  pushStackElement(): void;
  popStackElement(): void;
  pushEditOperations(
    beforeCursorState: EditorSelection[] | null,
    editOperations: { range: EditorRange; text: string }[],
    cursorStateComputer: (
      inverseEditOperations: unknown[],
    ) => EditorSelection[] | null,
  ): unknown;
}

/** The parts of Monaco's code editor the write-back uses. */
export interface WriteBackEditor {
  getModel(): WriteBackModel | null;
  getSelections(): EditorSelection[] | null;
  setSelections(selections: readonly EditorSelection[]): void;
  onDidChangeModelContent(
    listener: (event: { isUndoing: boolean; isRedoing: boolean }) => void,
  ): Disposable;
  onDidChangeModel(listener: () => void): Disposable;
  onDidDispose(listener: () => void): Disposable;
}

/** Monaco's `Selection` constructor (`monacoApi.Selection`). */
export type MakeSelection = (
  selectionStartLineNumber: number,
  selectionStartColumn: number,
  positionLineNumber: number,
  positionColumn: number,
) => EditorSelection;

/**
 * Write `stored` into `editor`'s model as part of its last undo step, keeping every cursor and
 * selection in the person's text. False when the editor has no model.
 */
export function writeInto(
  editor: WriteBackEditor,
  stored: string,
  makeSelection: MakeSelection,
): boolean {
  const model = editor.getModel();
  if (!model) return false;
  const before = model.getValue();
  const after = modelText(stored, model.getEOL());
  if (after === before) return true;
  const edits = textEdits(before, after);
  const selections = editor.getSelections() ?? [];
  const carried = selections.map((selection) => ({
    anchor: model.getOffsetAt({
      lineNumber: selection.selectionStartLineNumber,
      column: selection.selectionStartColumn,
    }),
    active: model.getOffsetAt({
      lineNumber: selection.positionLineNumber,
      column: selection.positionColumn,
    }),
  }));
  const operations = edits.map((edit) => {
    const from = model.getPositionAt(edit.start);
    const to = model.getPositionAt(edit.end);
    return {
      range: {
        startLineNumber: from.lineNumber,
        startColumn: from.column,
        endLineNumber: to.lineNumber,
        endColumn: to.column,
      },
      text: edit.text,
    };
  });
  // Read once the edits are applied: positions in the new text.
  let placed: EditorSelection[] = [];
  const place = () => {
    placed = carried.map(({ anchor, active }) => {
      const a = model.getPositionAt(mapOffset(before, edits, anchor));
      const p = model.getPositionAt(mapOffset(before, edits, active));
      return makeSelection(a.lineNumber, a.column, p.lineNumber, p.column);
    });
    return placed;
  };
  // Reopen the last undo step, add the edits to it and close it again: never a step of its own.
  model.popStackElement();
  model.pushEditOperations(selections, operations, place);
  model.pushStackElement();
  if (placed.length > 0) editor.setSelections(placed);
  return true;
}

/** The source editors a save may write into: the Markdown document's and the YAML one. */
export type EditorSlot = "markdown" | "yaml";

interface Attached {
  editor: WriteBackEditor;
  makeSelection: MakeSelection;
  /** The text shown came from an undo or redo (the last content change was one). */
  undone: boolean;
}

const attached = new Map<EditorSlot, Attached>();

/**
 * Register the source editor of `slot` (its `onMount`); released when the editor is disposed,
 * or by the returned function.
 */
export function attachEditor(
  slot: EditorSlot,
  editor: WriteBackEditor,
  makeSelection: MakeSelection,
): () => void {
  const entry: Attached = { editor, makeSelection, undone: false };
  const subscriptions = [
    editor.onDidChangeModelContent((event) => {
      entry.undone = event.isUndoing || event.isRedoing;
    }),
    editor.onDidChangeModel(() => {
      entry.undone = false;
    }),
    editor.onDidDispose(() => release()),
  ];
  attached.set(slot, entry);
  function release() {
    if (attached.get(slot) === entry) attached.delete(slot);
    for (const subscription of subscriptions) subscription.dispose();
  }
  return release;
}

/**
 * Write a save's text into the editor of `slot` (`writeInto`). False when none is mounted: the
 * text store alone holds it, and an editor mounted later starts from it.
 */
export function writeBack(slot: EditorSlot, stored: string): boolean {
  const entry = attached.get(slot);
  if (!entry) return false;
  writing++;
  try {
    return writeInto(entry.editor, stored, entry.makeSelection);
  } finally {
    writing--;
  }
}

let writing = 0;

/**
 * DG-254: whether the content change being heard is a save's write-back (`writeBack`), not the
 * person's typing.
 */
export function writingBack(): boolean {
  return writing > 0;
}

/** Whether the editor of `slot` shows text that its last undo or redo produced. */
export function undoneInEditor(slot: EditorSlot): boolean {
  return attached.get(slot)?.undone ?? false;
}
