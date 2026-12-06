/**
 * DG-158 (owner decision 2026-10-18): the toolbar over the Markdown source, in the same shell
 * and groups as the visual editor's (`document-tools.tsx`), acting on Monaco: marks wrap the
 * selection (or place a pair for the caret), block styles set the line's prefix, lists prefix
 * every selected line, blocks are inserted on a line of their own after the caret's line. Each
 * tool is one Monaco edit, so one undo takes it back. The picture and the reference go through
 * the page's authoring aids (an upload, the picker), as the slash commands do.
 */
import {
  Bold,
  Code,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Highlighter,
  Image,
  Italic,
  LayoutPanelLeft,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Pilcrow,
  Quote,
  Redo2,
  Scissors,
  SquareCode,
  Strikethrough,
  Table,
  Undo2,
  SquarePlus,
  Blocks,
  Link as Reference,
} from "lucide-react";
import type { MonacoCodeEditor } from "@elabs-ai/components-editor";
import {
  DOCUMENT_TOOL_LABELS as t,
  WHITEPAPER_INSERT_ICONS,
} from "./document-tools";
import { WHITEPAPER_INSERTS, whitepaperSnippet } from "./engine/whitepaper";
import type { ToolGroup } from "./toolbar/tools";
import { BRAND_BLOCK_INSERTS } from "./blocks/brand-block-insert";
import { brandBlockSource } from "./blocks/brand-blocks";

export interface SourceToolContext {
  editor: MonacoCodeEditor;
  readOnly: boolean;
  /** The caret's line text and the selection, read when the context was built. */
  line: string;
  hasSelection: boolean;
  canUndo: boolean;
  canRedo: boolean;
  insertPicture: () => void;
  insertReference: () => void;
  /** DG-165: inserts one of the document's blocks; absent: no Block… choice. */
  insertBlock?: () => void;
  /** DG-555: Insert › Chart makes a new saved chart and places it; absent: the chart block. */
  insertChart?: () => void;
}

/**
 * What the toolbar asks the page's authoring aids for: the Picture and Reference commands.
 * Declared here, not in the aids, so the page names it without referencing the lazy aids module.
 */
export type SourceInserts = Pick<
  SourceToolContext,
  "insertPicture" | "insertReference" | "insertBlock" | "insertChart"
>;

/** The context for the editor as it is now (the page rebuilds it on every cursor change). */
export function sourceToolContext(
  editor: MonacoCodeEditor,
  readOnly: boolean,
  inserts: SourceInserts,
): SourceToolContext {
  const model = editor.getModel();
  const position = editor.getPosition();
  const selection = editor.getSelection();
  const line =
    model && position ? model.getLineContent(position.lineNumber) : "";
  const undoable = (model as unknown as { canUndo?: () => boolean }) ?? {};
  const redoable = (model as unknown as { canRedo?: () => boolean }) ?? {};
  return {
    editor,
    readOnly,
    line,
    hasSelection: selection ? !selection.isEmpty() : false,
    canUndo: undoable.canUndo?.() ?? true,
    canRedo: redoable.canRedo?.() ?? true,
    ...inserts,
  };
}

const writable = (c: SourceToolContext) => !c.readOnly;

/** Wraps the selection in `before` … `after`; with no selection, places the pair and the caret inside. */
export function wrapSelection(
  editor: MonacoCodeEditor,
  before: string,
  after = before,
): void {
  const selection = editor.getSelection();
  const model = editor.getModel();
  if (!selection || !model) return;
  const text = model.getValueInRange(selection);
  editor.pushUndoStop();
  editor.executeEdits("atlas-toolbar", [
    {
      range: selection,
      text: `${before}${text}${after}`,
      forceMoveMarkers: true,
    },
  ]);
  if (!text) {
    const at = selection.getStartPosition();
    editor.setPosition({
      lineNumber: at.lineNumber,
      column: at.column + before.length,
    });
  }
  editor.pushUndoStop();
  editor.focus();
}

const BLOCK_PREFIX =
  /^(\s{0,3})(#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)?/;

/** Sets the prefix of every line in the selection (`""` leaves a plain paragraph). */
export function setLinePrefix(editor: MonacoCodeEditor, prefix: string): void {
  const selection = editor.getSelection();
  const model = editor.getModel();
  if (!selection || !model) return;
  const edits = [];
  for (
    let line = selection.startLineNumber;
    line <= selection.endLineNumber;
    line += 1
  ) {
    const text = model.getLineContent(line);
    const match = BLOCK_PREFIX.exec(text);
    const indent = match?.[1] ?? "";
    const old = match?.[0] ?? "";
    edits.push({
      range: {
        startLineNumber: line,
        startColumn: 1,
        endLineNumber: line,
        endColumn: old.length + 1,
      },
      text: `${indent}${prefix}`,
    });
  }
  editor.pushUndoStop();
  editor.executeEdits("atlas-toolbar", edits);
  editor.pushUndoStop();
  editor.focus();
}

/** The caret line's block prefix (what `setLinePrefix` would replace), without indentation. */
export function linePrefix(line: string): string {
  const match = BLOCK_PREFIX.exec(line);
  return (match?.[2] ?? "").replace(/\s+$/, " ");
}

/** Inserts `text` as a block of its own after the caret's line (blank lines around it). */
export function insertBlockAfterLine(
  editor: MonacoCodeEditor,
  text: string,
): void {
  const position = editor.getPosition();
  const model = editor.getModel();
  if (!position || !model) return;
  const line = position.lineNumber;
  const current = model.getLineContent(line);
  const eol = model.getEOL();
  const empty = current.trim() === "";
  const insert = empty ? `${text}${eol}` : `${eol}${eol}${text}${eol}`;
  const column = empty ? 1 : current.length + 1;
  editor.pushUndoStop();
  editor.executeEdits("atlas-toolbar", [
    {
      range: {
        startLineNumber: line,
        startColumn: column,
        endLineNumber: line,
        endColumn: column,
      },
      text: insert,
      forceMoveMarkers: true,
    },
  ]);
  editor.pushUndoStop();
  const lines = text.split("\n").length;
  editor.setPosition({
    lineNumber: line + (empty ? 0 : 2) + lines - 1,
    column: 1,
  });
  editor.revealLineInCenterIfOutsideViewport(line + 2);
  editor.focus();
}

const heading = (level: 1 | 2 | 3 | 4) => ({
  id: `heading-${level}`,
  label: t[`heading${level}` as const],
  icon: [Heading1, Heading2, Heading3, Heading4][level - 1]!,
  isActive: (c: SourceToolContext) =>
    linePrefix(c.line) === `${"#".repeat(level)} `,
  run: (c: SourceToolContext) =>
    setLinePrefix(c.editor, `${"#".repeat(level)} `),
});

const COLUMNS = (n: number) =>
  [
    ":::columns",
    ...Array.from({ length: n }, () => ":::column\n\n:::"),
    ":::",
  ].join("\n");

export function sourceToolGroups(): ToolGroup<SourceToolContext>[] {
  return [
    {
      id: "history",
      label: t.history,
      tools: [
        {
          id: "undo",
          label: t.undo,
          icon: Undo2,
          kind: "button",
          shortcut: "Mod-z",
          isEnabled: (c) => writable(c) && c.canUndo,
          run: (c) => {
            c.editor.trigger("atlas-toolbar", "undo", null);
            c.editor.focus();
          },
        },
        {
          id: "redo",
          label: t.redo,
          icon: Redo2,
          kind: "button",
          shortcut: "Mod-Shift-z",
          isEnabled: (c) => writable(c) && c.canRedo,
          run: (c) => {
            c.editor.trigger("atlas-toolbar", "redo", null);
            c.editor.focus();
          },
        },
      ],
    },
    {
      id: "blocks",
      label: t.blocks,
      tools: [
        {
          id: "block-style",
          label: t.style,
          icon: Pilcrow,
          kind: "select",
          isEnabled: writable,
          choices: [
            {
              id: "paragraph",
              label: t.paragraph,
              icon: Pilcrow,
              isActive: (c) => !/^#{1,6} $/.test(linePrefix(c.line)),
              run: (c) => setLinePrefix(c.editor, ""),
            },
            heading(1),
            heading(2),
            heading(3),
            heading(4),
          ],
        },
      ],
    },
    {
      id: "marks",
      label: t.marks,
      tools: [
        {
          id: "bold",
          label: t.bold,
          icon: Bold,
          kind: "toggle",
          shortcut: "Mod-b",
          isEnabled: writable,
          run: (c) => wrapSelection(c.editor, "**"),
        },
        {
          id: "italic",
          label: t.italic,
          icon: Italic,
          kind: "toggle",
          shortcut: "Mod-i",
          isEnabled: writable,
          run: (c) => wrapSelection(c.editor, "*"),
        },
        {
          id: "strikethrough",
          label: t.strikethrough,
          icon: Strikethrough,
          kind: "toggle",
          isEnabled: writable,
          run: (c) => wrapSelection(c.editor, "~~"),
        },
        {
          id: "code",
          label: t.code,
          icon: Code,
          kind: "toggle",
          isEnabled: writable,
          run: (c) => wrapSelection(c.editor, "`"),
        },
        {
          // DG-194: the same `:mark[text]` the visual editor's Highlight writes.
          id: "highlight",
          label: t.highlight,
          icon: Highlighter,
          kind: "toggle",
          isEnabled: writable,
          run: (c) => wrapSelection(c.editor, ":mark[", "]"),
        },
        {
          id: "link",
          label: t.link,
          icon: Link2,
          kind: "button",
          shortcut: "Mod-k",
          isEnabled: writable,
          run: (c) => wrapSelection(c.editor, "[", "](https://)"),
        },
      ],
    },
    {
      id: "lists",
      label: t.lists,
      tools: [
        {
          id: "bullet-list",
          label: t.bulletList,
          icon: List,
          kind: "toggle",
          isActive: (c) => /^[-*+] $/.test(linePrefix(c.line)),
          isEnabled: writable,
          run: (c) =>
            setLinePrefix(
              c.editor,
              /^[-*+] $/.test(linePrefix(c.line)) ? "" : "- ",
            ),
        },
        {
          id: "ordered-list",
          label: t.orderedList,
          icon: ListOrdered,
          kind: "toggle",
          isActive: (c) => /^\d+[.)] $/.test(linePrefix(c.line)),
          isEnabled: writable,
          run: (c) =>
            setLinePrefix(
              c.editor,
              /^\d+[.)] $/.test(linePrefix(c.line)) ? "" : "1. ",
            ),
        },
        {
          id: "task-list",
          label: t.taskList,
          icon: ListChecks,
          kind: "toggle",
          isActive: (c) => /^[-*+] \[[ xX]\] $/.test(linePrefix(c.line)),
          isEnabled: writable,
          run: (c) =>
            setLinePrefix(
              c.editor,
              /^[-*+] \[[ xX]\] $/.test(linePrefix(c.line)) ? "" : "- [ ] ",
            ),
        },
      ],
    },
    {
      id: "structure",
      label: t.structure,
      tools: [
        {
          id: "quote",
          label: t.quote,
          icon: Quote,
          kind: "toggle",
          isActive: (c) => /^> ?$/.test(linePrefix(c.line)),
          isEnabled: writable,
          run: (c) =>
            setLinePrefix(
              c.editor,
              /^> ?$/.test(linePrefix(c.line)) ? "" : "> ",
            ),
        },
        {
          id: "code-block",
          label: t.codeBlock,
          icon: SquareCode,
          kind: "button",
          isEnabled: writable,
          run: (c) => insertBlockAfterLine(c.editor, "```\n\n```"),
        },
        {
          id: "rule",
          label: t.rule,
          icon: Minus,
          kind: "button",
          isEnabled: writable,
          run: (c) => insertBlockAfterLine(c.editor, "---"),
        },
        {
          id: "table",
          label: t.table,
          icon: Table,
          kind: "button",
          isEnabled: writable,
          run: (c) =>
            insertBlockAfterLine(
              c.editor,
              "| Column | Column | Column |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |",
            ),
        },
        {
          id: "page-break",
          label: t.pageBreak,
          icon: Scissors,
          kind: "button",
          isEnabled: writable,
          run: (c) => insertBlockAfterLine(c.editor, "::pagebreak"),
        },
        {
          id: "columns",
          label: t.columns,
          icon: LayoutPanelLeft,
          kind: "menu",
          isEnabled: writable,
          choices: [2, 3, 4].map((n) => ({
            id: `columns-${n}`,
            label: t.columnsEqual(n),
            run: (c: SourceToolContext) =>
              insertBlockAfterLine(c.editor, COLUMNS(n)),
          })),
        },
      ],
    },
    {
      id: "insert",
      label: t.insert,
      tools: [
        {
          id: "insert",
          label: t.insert,
          icon: SquarePlus,
          kind: "menu",
          isEnabled: writable,
          choices: [
            {
              id: "picture",
              label: t.picture,
              icon: Image,
              run: (c) => c.insertPicture(),
            },
            {
              id: "reference",
              label: t.reference,
              icon: Reference,
              run: (c) => c.insertReference(),
            },
            {
              id: "document-block",
              label: t.documentBlock,
              icon: Blocks,
              isShown: (c) => c.insertBlock !== undefined,
              run: (c) => c.insertBlock?.(),
            },
            // DG-167: the whitepaper blocks, the same text the visual editor writes.
            ...WHITEPAPER_INSERTS.map((insert) => ({
              id: `whitepaper-${insert.id}`,
              label: insert.label,
              icon: WHITEPAPER_INSERT_ICONS[insert.id],
              run: (c: SourceToolContext) =>
                insertBlockAfterLine(c.editor, whitepaperSnippet(insert.id)),
            })),
            // DG-162: a hero, a chart, a data table with starter content.
            ...BRAND_BLOCK_INSERTS.map(({ id, label, icon, name }) => ({
              id,
              label,
              icon,
              run: (c: SourceToolContext) =>
                name === "chart" && c.insertChart
                  ? c.insertChart()
                  : insertBlockAfterLine(c.editor, brandBlockSource(name)),
            })),
          ],
        },
      ],
    },
  ];
}
