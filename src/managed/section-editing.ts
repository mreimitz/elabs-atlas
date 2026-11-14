/**
 * DG-254 (RS-20 contract §9, owner answers 2026-10-29): editing one section of a Markdown
 * document in the source editor.
 *
 * "Edit this section" in the Web view's section menu (`web-section-menu.tsx`) opens the chapter
 * it sits under: `openSectionEdit` gives every heading its id the way the next save would
 * (`writeAllSectionIds`, `prepareMarkdownForSave`), so the section's two ids exist in the draft,
 * and keeps the section's anchor here. The source editor then shows only that section
 * (`restrictToSection`): it keeps its one Monaco model of the whole text, so one undo history
 * runs through the section edit and back out of it (no model swap). The lines before and after
 * the section are hidden, the cursor and selection stay inside it, and every change is checked
 * against the anchor, whose span is computed from the ids again each time (`sectionChange`):
 * - a change inside the slice is kept; a retyped heading id moves the anchor along;
 * - a person's change that reaches text outside the slice (front matter included) is taken back
 *   in the same undo step, as the save's id write-back joins one (`writeInto`);
 * - a change the person did not type (an undo or redo, a save's id write-back, the text store
 *   writing a field fill or a newer revision) is kept as it is, and editing returns to the whole
 *   document when it left the slice; so does a slice that no longer starts with a heading its
 *   ids find (the text is always written first).
 * The breadcrumb's *Document* (`endSectionEdit` with the caret) returns to the whole document
 * with the caret on the section's heading. The RS-17 edit lock stays document-wide: entering
 * goes through Edit mode as any edit does.
 */
import { createContext, useEffect, useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import { draftSectionIds, writeAllSectionIds } from "../comments/section-ids";
import {
  writeInto,
  writingBack,
  type EditorSelection,
  type MakeSelection,
  type WriteBackEditor,
  type WriteBackModel,
} from "./editing/editor-write-back";
import {
  openSection,
  sectionChange,
  sectionSpan,
  type SectionAnchor,
  type SectionTarget,
} from "./section-edit";

interface SectionEditState {
  /** The document whose section is edited. */
  path: string | null;
  /** The section's anchor; null while the whole document is edited. */
  anchor: SectionAnchor | null;
  /** Editing went back to the whole document with the caret on this heading (its id). */
  caret: string | null;
}

export const sectionEditStore = createStore<SectionEditState>({
  path: null,
  anchor: null,
  caret: null,
});

/** The anchor of the section edited in the document at `path`; null while editing it whole. */
export function useSectionEdit(path: string): SectionAnchor | null {
  return useSyncExternalStore(
    sectionEditStore.subscribe,
    () => {
      const state = sectionEditStore.get();
      return state.path === path ? state.anchor : null;
    },
    () => null,
  );
}

/**
 * Starts editing the section `target` names in the page's draft (the document at `path`): its
 * headings get their ids first, as the next save would give them. A target by offset counts in
 * `from`, the text it was read from (a research bundle's menu reads one part): it opens only
 * while the draft is still that text. False when the person may not edit the draft, or the draft
 * has no such heading.
 */
export function openSectionEdit(
  path: string,
  target: SectionTarget,
  from?: string,
): boolean {
  const draft = draftSectionIds();
  if (!draft) return false;
  if ("offset" in target && from !== draft.text) return false;
  const opened = openSection(draft.text, target, () => draft.next);
  if (!opened || !writeAllSectionIds(draft.text)) return false;
  sectionEditStore.set({ path, anchor: opened.anchor, caret: null });
  return true;
}

/** Editing the document at `path` goes back to the whole text; `caret`: onto the section's heading. */
export function endSectionEdit(path: string, caret = false) {
  const state = sectionEditStore.get();
  if (state.path !== path || state.anchor === null) return;
  sectionEditStore.set({
    anchor: null,
    caret: caret ? state.anchor.id : null,
  });
}

function followAnchor(path: string, anchor: SectionAnchor) {
  const state = sectionEditStore.get();
  if (state.path !== path || state.anchor === null) return;
  if (state.anchor.id === anchor.id && state.anchor.until === anchor.until)
    return;
  sectionEditStore.set({ anchor });
}

/**
 * What a document's section menu offers: "Edit this section" on a chapter, which opens it in the
 * source editor. Null where the section edit is not offered (a reader, a phone, a page without
 * the source editor).
 */
export const SectionEditContext = createContext<
  ((target: SectionTarget, from: string) => void) | null
>(null);

/** Monaco's `IRange`. */
interface LineRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

/** The parts of Monaco's text model the section edit uses. */
export interface SectionModel extends WriteBackModel {
  getLineCount(): number;
  getLineMaxColumn(lineNumber: number): number;
}

/** The parts of Monaco's code editor the section edit uses. */
export interface SectionEditor extends Omit<
  WriteBackEditor,
  "getModel" | "onDidChangeModelContent"
> {
  getModel(): SectionModel | null;
  onDidChangeModelContent(
    listener: (event: {
      isUndoing: boolean;
      isRedoing: boolean;
      isFlush: boolean;
    }) => void,
  ): { dispose(): void };
  onDidChangeCursorSelection(listener: () => void): { dispose(): void };
  onKeyDown(
    listener: (event: {
      browserEvent: KeyboardEvent;
      preventDefault(): void;
      stopPropagation(): void;
    }) => void,
  ): { dispose(): void };
  /** Monaco's `onBeforeExecuteEdit` (not in its typings): the source of an `executeEdits`. */
  onBeforeExecuteEdit?: (listener: (event: { source?: string }) => void) => {
    dispose(): void;
  };
  /** Monaco's `setHiddenAreas` (not in its typings; the folding contribution uses it). */
  setHiddenAreas?: (
    ranges: LineRange[],
    source?: unknown,
    forceUpdate?: boolean,
  ) => void;
  setPosition(position: { lineNumber: number; column: number }): void;
  revealLineNearTop(lineNumber: number): void;
  focus(): void;
}

/** The hidden areas' source: the section edit's own, apart from folding's. */
const HIDDEN = "atlas-section-edit";
/** The editor package's own sync of a changed `value` (the text store) into the model. */
const STORE_SYNC = "controlled-value-sync";

/** A section edit running in one editor: `release` ends it (`caret`: onto the section's heading). */
export interface SectionRestriction {
  release(caret: boolean): void;
}

/**
 * Shows only the section `start` names in `editor` and keeps every change inside it (see the
 * module comment). `follow` hears the anchor as retyped ids move it; `leave` that editing went
 * back to the whole document by itself. Null when the editor cannot show the section alone.
 */
export function restrictToSection(
  editor: SectionEditor,
  start: SectionAnchor,
  makeSelection: MakeSelection,
  follow: (anchor: SectionAnchor) => void,
  leave: () => void,
): SectionRestriction | null {
  const model = editor.getModel();
  const hideAreas = editor.setHiddenAreas?.bind(editor);
  if (!model || !hideAreas) return null;
  const hide: NonNullable<SectionEditor["setHiddenAreas"]> = hideAreas;
  let anchor = start;
  let previous = model.getValue();
  let released = false;
  let reverting = false;
  let fromStore = false;

  /** The section's first and last lines, and the last column the cursor may reach. */
  const bounds = () => {
    const span = sectionSpan(previous, anchor);
    if (!span) return null;
    const first = model.getPositionAt(span.start).lineNumber;
    const lineCount = model.getLineCount();
    if (span.end >= previous.length)
      return {
        first,
        last: lineCount,
        lastColumn: model.getLineMaxColumn(lineCount),
        lineCount,
        more: false,
      };
    const end = model.getPositionAt(span.end);
    const last =
      end.column === 1 && end.lineNumber > first
        ? end.lineNumber - 1
        : end.lineNumber;
    return {
      first,
      last,
      lastColumn:
        last === end.lineNumber ? end.column : model.getLineMaxColumn(last),
      lineCount,
      more: true,
    };
  };
  let shown = bounds();
  if (!shown) return null;

  const clamp = () => {
    if (!shown) return;
    const { first, last, lastColumn } = shown;
    const inside = (line: number, column: number) =>
      line < first
        ? { line: first, column: 1 }
        : line > last || (line === last && column > lastColumn)
          ? { line: last, column: lastColumn }
          : { line, column };
    const selections = editor.getSelections() ?? [];
    let moved = false;
    const clamped: EditorSelection[] = selections.map((selection) => {
      const a = inside(
        selection.selectionStartLineNumber,
        selection.selectionStartColumn,
      );
      const p = inside(selection.positionLineNumber, selection.positionColumn);
      if (
        a.line === selection.selectionStartLineNumber &&
        a.column === selection.selectionStartColumn &&
        p.line === selection.positionLineNumber &&
        p.column === selection.positionColumn
      )
        return selection;
      moved = true;
      return makeSelection(a.line, a.column, p.line, p.column);
    });
    if (moved) editor.setSelections(clamped);
  };

  const show = () => {
    shown = bounds();
    if (!shown) return false;
    const hidden: LineRange[] = [];
    if (shown.first > 1)
      hidden.push({
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: shown.first - 1,
        endColumn: 1,
      });
    if (shown.last < shown.lineCount)
      hidden.push({
        startLineNumber: shown.last + 1,
        startColumn: 1,
        endLineNumber: shown.lineCount,
        endColumn: 1,
      });
    hide(hidden, HIDDEN, true);
    clamp();
    return true;
  };

  const stop = () => {
    if (released) return;
    release(false);
    leave();
  };

  const subscriptions = [
    editor.onBeforeExecuteEdit?.((event) => {
      if (event.source === STORE_SYNC) fromStore = true;
    }),
    editor.onDidChangeCursorSelection(() => {
      if (!reverting) clamp();
    }),
    // Backspace at the section's first column and Delete at its last would join a hidden line.
    editor.onKeyDown((event) => {
      if (!shown) return;
      const key = event.browserEvent.key;
      if (key !== "Backspace" && key !== "Delete") return;
      const selections = editor.getSelections() ?? [];
      const blocked = selections.some((selection) => {
        const empty =
          selection.selectionStartLineNumber === selection.positionLineNumber &&
          selection.selectionStartColumn === selection.positionColumn;
        if (!empty) return false;
        const { positionLineNumber: line, positionColumn: column } = selection;
        return key === "Backspace"
          ? line === shown!.first && column === 1 && shown!.first > 1
          : shown!.more && line === shown!.last && column === shown!.lastColumn;
      });
      if (!blocked) return;
      event.preventDefault();
      event.stopPropagation();
    }),
    editor.onDidChangeModelContent((event) => {
      const after = model.getValue();
      const typed =
        !fromStore && !writingBack() && !event.isUndoing && !event.isRedoing;
      fromStore = false;
      if (reverting) return;
      if (event.isFlush) {
        previous = after;
        stop();
        return;
      }
      const change = sectionChange(previous, anchor, after);
      if (change.kind === "outside" && typed) {
        // Taken back in the same undo step, once the editor has finished the person's edit: the
        // text outside the slice stays as it was.
        const back = previous;
        previous = after;
        queueMicrotask(() => {
          if (released) return;
          if (model.getValue() !== after) {
            previous = model.getValue();
            stop();
            return;
          }
          reverting = true;
          try {
            writeInto(editor, back, makeSelection);
          } finally {
            reverting = false;
          }
          previous = model.getValue();
          if (previous !== back || !show()) stop();
        });
        return;
      }
      previous = after;
      if (change.kind !== "inside" || change.anchor === null) {
        stop();
        return;
      }
      anchor = change.anchor;
      follow(anchor);
      if (!show()) stop();
    }),
  ];

  const headingLine = () => {
    const span = sectionSpan(model.getValue(), anchor);
    return span ? model.getPositionAt(span.start).lineNumber : null;
  };

  show();
  const line = headingLine();
  if (line !== null) {
    editor.setPosition({ lineNumber: line, column: 1 });
    editor.revealLineNearTop(line);
  }
  editor.focus();

  function release(caret: boolean) {
    if (released) return;
    released = true;
    for (const subscription of subscriptions) subscription?.dispose();
    const at = caret ? headingLine() : null;
    hide([], HIDDEN, true);
    if (at !== null) {
      editor.setPosition({ lineNumber: at, column: 1 });
      editor.revealLineNearTop(at);
      editor.focus();
    }
  }
  return { release };
}

/**
 * The source editor's part (`SourcePane`): while the document at `path` has a section edit, the
 * mounted `editor` shows that section alone.
 */
export function useSectionRestriction(
  editor: SectionEditor | null,
  path: string,
  makeSelection: MakeSelection | null,
) {
  const active = useSectionEdit(path) !== null;
  useEffect(() => {
    if (!editor || !makeSelection || !active) return;
    const start = sectionEditStore.get().anchor;
    if (!start) return;
    const restriction = restrictToSection(
      editor,
      start,
      makeSelection,
      (anchor) => followAnchor(path, anchor),
      () => endSectionEdit(path),
    );
    if (!restriction) {
      endSectionEdit(path);
      return;
    }
    return () => {
      const { anchor, caret } = sectionEditStore.get();
      restriction.release(anchor === null && caret !== null);
    };
  }, [editor, path, makeSelection, active]);
}
