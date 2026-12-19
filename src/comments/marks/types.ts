/**
 * DG-207-b — the seam between the comment threads (DG-207-a: client, store, panel) and the
 * hand-drawn marks on the diagram canvas. DG-207-a's host provides a `CommentMarksValue`
 * (`context.ts`); the canvases draw what it lists and report hover and clicks back through it.
 * React-free, so the geometry and layout modules and their tests share it.
 */
import type { DocumentAnchor, StoryAnchor, WhiteboardAnchor } from "../model";

export type MarkAnchor =
  | { kind: "element"; elementId: string }
  /** Fractions 0..1 of the sheet, as the server stores them (`use-anchor-geometry.ts`). */
  | { kind: "rect"; x: number; y: number; w: number; h: number; slide?: string }
  | { kind: "story"; stepIndex: number }
  /** DG-208: a Markdown document's text, block, chart part or embedded figure. */
  | DocumentAnchor
  /** DG-541: a whiteboard's object, frame or area (`board-comments.tsx` draws its pin). */
  | WhiteboardAnchor
  /** DG-229: a story's slide, scene or connection (`story-comments.tsx` draws its pin). */
  | StoryAnchor;

export interface MarkThread {
  id: string;
  number: number;
  anchor: MarkAnchor;
  authorId: string;
  authorName: string;
  firstLine: string;
  status: "open" | "resolved";
  createdAt: string;
  /** DG-209: an open suggestion's new words, written over its struck old ones. */
  replacement?: string;
}

export interface CommentMarksValue {
  /** The ones to draw (filter applied, orphaned excluded). */
  threads: MarkThread[];
  /** The toggle. */
  visible: boolean;
  /** Hover/focus from a panel card. */
  focusedThreadId: string | null;
  onFocus(threadId: string | null): void;
  /** A chip or mark click opens the thread in the panel. */
  onOpen(threadId: string): void;
  /** A cluster click opens the panel listing only its threads. */
  onOpenMany(threadIds: readonly string[]): void;
}

/** A rectangle in one coordinate space: sheet (flow) units or screen pixels of the canvas. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/**
 * How a mark draws its target (design update 2026-10-24). The diagram surface: an arrow, a
 * frame or a circle. DG-208, the document surface: a highlighter stroke over every line of a
 * text range (`lines`), a pen underline under a short passage, a bracket in the right margin
 * beside a block, a bracket under the bars of a chart category, a circle on a bar's value label.
 * DG-209: an open suggestion strikes its old words and writes its new ones above them.
 */
export type MarkKind =
  | "arrow"
  | "frame"
  | "circle"
  | "highlight"
  | "underline"
  | "bracket"
  | "under"
  | "strike";

/** One thread's resolved target on the shown canvas, in screen pixels of the canvas. */
export interface MarkTarget {
  thread: MarkThread;
  kind: MarkKind;
  box: Box;
  /** A highlight: one box per line the range runs over (`Range.getClientRects()`). */
  lines?: Box[];
  /** DG-208: the text block's right edge, where a document mark's leader starts. */
  edge?: number;
  /** DG-208: a chart part's axis line (its bars' bottom); its chip hangs just below it. */
  axis?: number;
}
