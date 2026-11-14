/**
 * DG-160 (owner decision): the `@` menu of the Markdown source editor, as a pure function of the
 * text and the caret. The run is the visual editor's (`triggerAt`): an `@` at a word start
 * (the line's start, or after a space, "(" or "[") and what follows it up to the caret; never
 * mid-word (`a@b`), inside inline code, in front matter, in a code fence, on a heading or on a
 * directive line (the `ref=` completion owns an `@` there).
 *
 * The insert is the reference picker's own Source insert (`pickedEdit`): the directive on the
 * caret's line when it is empty, else on a new line after it. The `@word` and the space before
 * it go first, as in the visual editor, so a line that held only the `@word` becomes the
 * directive. Columns are 1-based (Monaco). No React; Monaco only as a type.
 *
 * Neither insert removes a line break: the file's empty last line stands after its final line
 * break, so a directive written in its place is followed by a line break again.
 */
import type { MonacoCodeEditor } from "@elabs-ai/components-editor";
import { triggerAt } from "../../document-editor/suggest/engine";
import { directiveLine, type DirectiveSpec } from "../reference-picker/model";
import { inNonProse, type CaretPosition } from "./context";

export interface SourceMention {
  /** 1-based line of the run. */
  line: number;
  /** 1-based column of the `@`. */
  from: number;
  /** 1-based column of the caret (the end of the query). */
  to: number;
  /** What follows the `@`, as typed. */
  query: string;
}

const DIRECTIVE_LINE = /^ {0,3}:{2,}/;
const HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;
/** Indented code: four columns of indentation that do not start a list item. */
const INDENTED_CODE = /^(?: {4,}|\t)(?![ \t]*(?:[-*+]|\d{1,9}[.)])[ \t])/;

/** The `@` run ending at the caret (`See @arch` → "arch"), or null when there is none. */
export function sourceMention(position: CaretPosition): SourceMention | null {
  const { source, line, column, lineText } = position;
  const prefix = lineText.slice(0, column - 1);
  if (DIRECTIVE_LINE.test(lineText) || HEADING.test(lineText)) return null;
  if (INDENTED_CODE.test(lineText)) return null;
  // Inside an inline code span: an address or a path there is text.
  if ((prefix.match(/`/g)?.length ?? 0) % 2 === 1) return null;
  const match = triggerAt(prefix, prefix.length, "@");
  if (!match) return null;
  if (inNonProse(source, line)) return null;
  return { line, from: match.start + 1, to: column, query: match.query };
}

export interface LineEdit {
  /** 1-based first column replaced on the line. */
  startColumn: number;
  /** 1-based column after the last one replaced. */
  endColumn: number;
  text: string;
}

/**
 * The picker's Source insert of `spec` for a caret on `lineText`: the line becomes the directive
 * when it is empty, else the directive goes on a new line after it. On the file's `last` line the
 * directive that takes the line's place ends with `eol`, so the file keeps its final line break.
 */
export function pickedEdit(
  lineText: string,
  spec: DirectiveSpec,
  eol: string,
  last = false,
): LineEdit {
  const empty = lineText.trim() === "";
  return empty
    ? {
        startColumn: 1,
        endColumn: lineText.length + 1,
        text: last ? `${directiveLine(spec)}${eol}` : directiveLine(spec),
      }
    : {
        startColumn: lineText.length + 1,
        endColumn: lineText.length + 1,
        text: `${eol}${directiveLine(spec)}`,
      };
}

export interface MentionEdit {
  /** The new text of the run's whole line (it may hold a line break). */
  text: string;
  /** Where the caret goes: the line offset from the run's line and the 1-based column. */
  caret: { lineOffset: 0 | 1; column: number };
}

/**
 * What choosing `spec` for `mention` does to its `lineText`: the `@word` and the space before it
 * go, then the picker's insert writes the directive. The caret goes back where the `@word` was;
 * a line left empty becomes the directive, with the caret after it.
 */
export function mentionEdit(
  lineText: string,
  mention: Pick<SourceMention, "from" | "to">,
  spec: DirectiveSpec,
  eol: string,
  last = false,
): MentionEdit {
  const spaced = lineText[mention.from - 2] === " ";
  const cut = spaced ? mention.from - 1 : mention.from;
  const rest = lineText.slice(0, cut - 1) + lineText.slice(mention.to - 1);
  const edit = pickedEdit(rest, spec, eol, last);
  const text =
    rest.slice(0, edit.startColumn - 1) +
    edit.text +
    rest.slice(edit.endColumn - 1);
  return rest.trim() === ""
    ? {
        text,
        caret: { lineOffset: 0, column: directiveLine(spec).length + 1 },
      }
    : { text, caret: { lineOffset: 0, column: cut } };
}

/** The part of the Monaco editor the `@` menu reads and writes. */
export type MentionEditor = Pick<
  MonacoCodeEditor,
  | "getModel"
  | "getPosition"
  | "getSelection"
  | "pushUndoStop"
  | "executeEdits"
  | "setPosition"
  | "focus"
>;

/** The run at the caret of `editor`, or null (also for a non-empty selection). */
export function mentionAt(editor: MentionEditor): SourceMention | null {
  const model = editor.getModel();
  const position = editor.getPosition();
  const selection = editor.getSelection();
  if (!model || !position || (selection && !selection.isEmpty())) return null;
  const caret: CaretPosition = {
    source: model.getValue(),
    line: position.lineNumber,
    column: position.column,
    lineText: model.getLineContent(position.lineNumber),
  };
  return sourceMention(caret);
}

/** Writes `spec` for the run at the caret; false when there is none. */
export function insertSourceMention(
  editor: MentionEditor,
  spec: DirectiveSpec,
  source: string,
): boolean {
  const model = editor.getModel();
  const run = mentionAt(editor);
  if (!model || !run) return false;
  const lineText = model.getLineContent(run.line);
  const last = run.line === model.getLineCount();
  const edit = mentionEdit(lineText, run, spec, model.getEOL(), last);
  editor.pushUndoStop();
  editor.executeEdits(source, [
    {
      range: {
        startLineNumber: run.line,
        startColumn: 1,
        endLineNumber: run.line,
        endColumn: lineText.length + 1,
      },
      text: edit.text,
      forceMoveMarkers: true,
    },
  ]);
  editor.setPosition({
    lineNumber: run.line + edit.caret.lineOffset,
    column: edit.caret.column,
  });
  editor.pushUndoStop();
  editor.focus();
  return true;
}

/** The picker dialog's Source insert of `spec` for `line` of `editor`, as one undo step. */
export function insertPickedSource(
  editor: Pick<
    MonacoCodeEditor,
    "getModel" | "pushUndoStop" | "executeEdits" | "focus"
  >,
  line: number,
  spec: DirectiveSpec,
  source: string,
): boolean {
  const model = editor.getModel();
  if (!model) return false;
  const lineText = model.getLineContent(line);
  const last = line === model.getLineCount();
  const edit = pickedEdit(lineText, spec, model.getEOL(), last);
  editor.pushUndoStop();
  editor.executeEdits(source, [
    {
      range: {
        startLineNumber: line,
        startColumn: edit.startColumn,
        endLineNumber: line,
        endColumn: edit.endColumn,
      },
      text: edit.text,
      forceMoveMarkers: true,
    },
  ]);
  editor.pushUndoStop();
  editor.focus();
  return true;
}
