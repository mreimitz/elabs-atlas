/**
 * DG-208 — comments on a Markdown document, in its visual editor. The page's comments host is
 * the one every asset page uses (`DiagramComments` with `surface="document"`: binding, panel,
 * toggle, comment links); this adds the document's side:
 *
 * - the marks: each thread's anchor found again in the editor (`engine/comment-marks.ts`) and
 *   drawn with DG-207's shared marks and chips (`MarkOverlay`): a highlighter stroke over every
 *   line of a text range, a bracket beside a block, a chart bar's arrow, a bracket under a
 *   chart category's bars; the chips in one column in the right margin, stacked without
 *   overlap, each with a leader from the text's right edge (DG-193's block handle is on the
 *   left);
 * - the entry points: Add comment in the right-click menu (DG-206) for a selection, a block, a
 *   chart part, and for an embedded figure its two choices, Comment on the figure (a thread on
 *   the figure's own asset) and Comment on its placement here (an embed anchor on this
 *   document); the bubble toolbar's Add comment (`addComment`); the "+" in the right margin
 *   beside the hovered block; Cmd/Ctrl+Alt+M on a selection, in Edit and View mode;
 * - the threads of each embedded figure's own asset, drawn read-only beside the figure: a
 *   chip opens the figure's page on that thread.
 *
 * Nothing here writes to the document: the marks are an overlay over the editor's page, so the
 * Markdown stays exactly as it was. The overlay is left out of exported pictures.
 */
import { IconButton } from "@elabs-ai/components-ui";
import { $prose } from "@milkdown/kit/utils";
import type { EditorView } from "@milkdown/kit/prose/view";
import type { VirtualElement } from "@floating-ui/react-dom";
import { Plus } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import type { AtlasEditorHandle } from "../document-editor/engine/create-editor";
import { setHeadingIds } from "../document-editor/engine/heading-ids";
import { headingIdsOf } from "../../server/managed/document-heading-ids.mjs";
import {
  anchorOfDocumentTarget,
  anchorOfSelection,
  commentMarksPlugin,
  documentFigures,
  figureDocumentId,
  locateDocumentAnchor,
  readText,
  sectionAt,
  sectionLabel,
  type LocatedAnchor,
} from "../document-editor/engine/comment-marks";
import { directiveNameOf } from "../document-editor/block-names";
import { registerContextAction } from "../interaction/context-actions";
import type {
  ContextTarget,
  DocumentRange,
} from "../interaction/context-targets";
import {
  chartModelOf,
  chartPartMarks,
  chartValueLabel,
  PLACED_CHART,
  placedChartMarks,
  pressedSelection,
  selectionLabel,
} from "../interaction/document-targets";
import { usedInHref } from "../managed/used-in";
import { createStore } from "../state/create-store";
import { withComment } from "./deep-link";
import { WHOLE_PICTURE } from "./image-anchor";
import { layoutMarginChips, marginColumn } from "./marks/chip-layout";
import { MarkOverlay } from "./marks/mark-layer";
import type {
  Box,
  CommentMarksValue,
  MarkTarget,
  MarkThread,
} from "./marks/types";
import {
  isDocumentAnchor,
  markThreads,
  threadNumbers,
  type CommentThreadSummary,
  type DocumentAnchor,
} from "./model";
import { comments, drawnThreads } from "./store";
import { useComments } from "./use-comments";
import {
  composeBeside,
  elementRect,
  menuRect,
  selectionRect,
} from "./floating-composer";
import { draftSectionIds, writeSectionIds } from "./section-ids";

export const DOCUMENT_COMMENT_LABELS = {
  add: "Add comment",
  suggest: "Suggest a change",
  onFigure: "Comment on the figure",
  onPlacement: "Comment on its placement here",
  reattach: "Attach comment here",
  margin: "Add comment",
} as const;

// ── The editor the marks are measured in ───────────────────────────────────────────────

/** The visual editor's view, and a count that moves on every change of it. */
const editorStore = createStore<{ view: EditorView | null; tick: number }>({
  view: null,
  tick: 0,
});

function onView(view: EditorView | null, gone?: EditorView): void {
  const current = editorStore.get();
  // A remounted editor's new view may be reported before the old one goes.
  if (view === null && gone !== undefined && gone !== current.view) return;
  editorStore.set({ view, tick: current.tick + 1 });
}

function useEditorView(): { view: EditorView | null; tick: number } {
  return useSyncExternalStore(editorStore.subscribe, editorStore.get);
}

/** A new comment may start here: a bound host, and no orphaned thread waiting to re-attach. */
export function canComment(): boolean {
  const state = comments.store.get();
  return state.host !== null && state.reattaching === null;
}

/**
 * What `find` finds in the editor's document, or else in it with the ids its next save gives the
 * headings (`section-ids.ts`), with the step that writes those ids into the draft first.
 */
function inEditor<T extends { anchor: DocumentAnchor }>(
  view: EditorView,
  find: (doc: ProseNode) => T | null,
): (T & { prepare?: () => boolean }) | null {
  const found = find(view.state.doc);
  if (found) return found;
  const draft = draftSectionIds();
  if (!draft || draft.next === draft.text) return null;
  const tr = setHeadingIds(view.state, headingIdsOf(draft.next));
  const named = tr ? find(tr.doc) : null;
  if (!named) return null;
  return {
    ...named,
    prepare: () => writeSectionIds(draft.text, named.anchor.blockId),
  };
}

/** Opens the composer on the editor's text selection; false when it holds no comment. */
export function commentOnSelection(view: EditorView): boolean {
  const range = pressedSelection(view.state);
  if (!range || !canComment()) return false;
  const found = prepared(
    inEditor(view, (doc) => anchorOfSelection(doc, range)),
  );
  if (!found) return false;
  composeBeside(
    selectionRect() ?? rangeRectIn(view, range),
    found.anchor,
    selectionLabel(readText(view.state.doc, range.from, range.to)),
  );
  return true;
}

/**
 * A range's rectangle in the editor, from its ends' coordinates: for when the page's selection is
 * not drawn (the editor unfocused).
 */
function rangeRectIn(view: EditorView, range: DocumentRange): VirtualElement {
  const rect = () => {
    try {
      const start = view.coordsAtPos(range.from);
      const end = view.coordsAtPos(range.to);
      const left = Math.min(start.left, end.left);
      return new DOMRect(
        left,
        start.top,
        Math.max(start.right, end.right) - left,
        end.bottom - start.top,
      );
    } catch {
      return new DOMRect(0, 0, 0, 0);
    }
  };
  return { getBoundingClientRect: rect, getClientRects: () => [rect()] };
}

/** The bubble toolbar's Add comment (the editor's `addComment` hook). */
export function addCommentOn(handle: AtlasEditorHandle): void {
  commentOnSelection(handle.view());
}

/**
 * The editor plugin the visual pane passes through `plugins`: it reports the editor's view for
 * measuring the marks, and binds Cmd/Ctrl+Alt+M on a selection. It never writes to the document.
 */
export function documentCommentsPlugin() {
  return $prose(() =>
    commentMarksPlugin({
      onView,
      onCommentKey: (view) => commentOnSelection(view),
    }),
  );
}

// ── The right-click menu's comment actions ─────────────────────────────────────────────

/** Where a thread on a document target goes: its anchor, and the composer's header. */
export interface DocumentPlace {
  anchor: DocumentAnchor;
  label: string;
  /**
   * Before a thread starts here: gives the draft the heading id its section needs
   * (`section-ids.ts`); false when it cannot, and no composer opens. Absent: nothing to do.
   */
  prepare?: () => boolean;
}

/** `place` once its section exists in the draft, or null. */
function prepared<T extends { prepare?: () => boolean }>(
  place: T | null,
): T | null {
  return place && (place.prepare?.() ?? true) ? place : null;
}

/**
 * The read view's targets (`preview-comments.tsx`), each with the place its thread goes (null:
 * none, as for a figure that is not a `ws/` reference): it has no editor to find it in.
 */
const readPlaces = new WeakMap<ContextTarget, DocumentPlace | null>();

/** Records where a read view's target puts a thread, for the menu's comment actions. */
export function placeInReadView(
  target: ContextTarget,
  place: DocumentPlace | null,
): void {
  readPlaces.set(target, place);
}

/** Where a document target puts a thread on this document, or null. */
function placeOf(target: ContextTarget): DocumentPlace | null {
  const read = readPlaces.get(target);
  if (read !== undefined) return read;
  const view = editorStore.get().view;
  if (!view || !target.surface) return null;
  return inEditor(view, (doc) => anchorOfDocumentTarget(doc, target));
}

/** The views that use the actions: the visual editor and the read view, both in split view. */
let actionUsers = 0;
let removeActions: () => void = () => {};

/**
 * The right-click menu's comment actions, while one of the views uses them (each call is one
 * use; the returned function ends it). Both views offer the same actions, so a second view
 * changes nothing and the first to go keeps them for the other.
 */
export function registerDocumentCommentActions(): () => void {
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    actionUsers -= 1;
    if (actionUsers === 0) removeActions();
  };
  actionUsers += 1;
  if (actionUsers > 1) return release;
  const removals = [
    registerContextAction({
      id: "add-document-comment",
      group: "comment",
      label: DOCUMENT_COMMENT_LABELS.add,
      when: (target) =>
        target.kind !== "figure" && canComment() && placeOf(target) !== null,
      run: (target) => {
        if (!canComment()) return;
        const place = prepared(placeOf(target));
        if (place) composeBeside(menuRect(), place.anchor, place.label);
      },
    }),
    registerContextAction({
      id: "suggest-document-change",
      group: "comment",
      label: DOCUMENT_COMMENT_LABELS.suggest,
      when: (target) => {
        if (target.kind === "figure" || !canComment()) return false;
        const place = placeOf(target);
        return place !== null && comments.canSuggest(place.anchor);
      },
      run: (target) => {
        if (!canComment()) return;
        const place = prepared(placeOf(target));
        if (place)
          composeBeside(menuRect(), place.anchor, place.label, {
            mode: "suggestion",
          });
      },
    }),
    registerContextAction({
      id: "comment-on-figure",
      group: "comment",
      label: DOCUMENT_COMMENT_LABELS.onFigure,
      when: (target) =>
        (target.surface !== undefined || readPlaces.has(target)) &&
        canComment() &&
        figureDocumentId(target) !== null,
      run: (target) => {
        const documentId = figureDocumentId(target);
        if (documentId === null || !canComment()) return;
        comments.startComposer(WHOLE_PICTURE, target.label, { documentId });
      },
    }),
    registerContextAction({
      id: "comment-on-placement",
      group: "comment",
      label: DOCUMENT_COMMENT_LABELS.onPlacement,
      when: (target) =>
        target.kind === "figure" && canComment() && placeOf(target) !== null,
      run: (target) => {
        if (!canComment()) return;
        const place = prepared(placeOf(target));
        if (place) composeBeside(menuRect(), place.anchor, place.label);
      },
    }),
    registerContextAction({
      id: "reattach-document-comment",
      group: "comment",
      label: DOCUMENT_COMMENT_LABELS.reattach,
      when: (target) =>
        comments.store.get().reattaching !== null && placeOf(target) !== null,
      run: (target) => {
        const place = prepared(placeOf(target));
        if (place) void comments.reattach(place.anchor, place.label);
      },
    }),
  ];
  removeActions = () => removals.forEach((remove) => remove());
  return release;
}

// ── Measuring the marks ────────────────────────────────────────────────────────────────

/** A client rectangle in the scroller's own coordinates (its scrolled content). */
export function localBox(
  rect: DOMRect | DOMRectReadOnly,
  scroller: HTMLElement,
): Box {
  const origin = scroller.getBoundingClientRect();
  return {
    x: rect.left - origin.left + scroller.scrollLeft,
    y: rect.top - origin.top + scroller.scrollTop,
    width: rect.width,
    height: rect.height,
  };
}

export function union(boxes: readonly Box[]): Box | null {
  if (boxes.length === 0) return null;
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.width));
  const y1 = Math.max(...boxes.map((b) => b.y + b.height));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * One box per line a text range runs over: the rectangles of its text, those on one line
 * joined (a wrapped range has two or more), in reading order.
 */
export function lineBoxes(rects: readonly Box[]): Box[] {
  const lines: Box[] = [];
  for (const rect of [...rects]
    .filter((r) => r.width > 0 && r.height > 0)
    .sort((a, b) => a.y - b.y || a.x - b.x)) {
    const line = lines.find((l) => {
      const overlap =
        Math.min(l.y + l.height, rect.y + rect.height) - Math.max(l.y, rect.y);
      return overlap > Math.min(l.height, rect.height) / 2;
    });
    if (!line) {
      lines.push({ ...rect });
      continue;
    }
    const joined = union([line, rect])!;
    Object.assign(line, joined);
  }
  return lines;
}

/** The client rectangles of the text between two positions (text nodes only, not blocks). */
function textRects(view: EditorView, from: number, to: number): DOMRect[] {
  const range = document.createRange();
  try {
    const start = view.domAtPos(from);
    const end = view.domAtPos(to);
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
  } catch {
    return [];
  }
  return rangeTextRects(range);
}

/** The client rectangles of a DOM range's text (text nodes only, not blocks). */
export function rangeTextRects(range: Range): DOMRect[] {
  const root = range.commonAncestorContainer;
  if (root.nodeType === Node.TEXT_NODE) return [...range.getClientRects()];
  const rects: DOMRect[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    const part = document.createRange();
    part.selectNodeContents(node);
    if (node === range.startContainer) part.setStart(node, range.startOffset);
    if (node === range.endContainer) part.setEnd(node, range.endOffset);
    rects.push(...part.getClientRects());
  }
  return rects;
}

export function elementBox(
  dom: Node | null,
  scroller: HTMLElement,
): Box | null {
  if (!(dom instanceof Element)) return null;
  const rect = dom.getBoundingClientRect();
  return rect.width === 0 && rect.height === 0
    ? null
    : localBox(rect, scroller);
}

/** The blocks of a range at the document's top level, drawn together. */
function sectionBox(
  view: EditorView,
  from: number,
  to: number,
  scroller: HTMLElement,
): Box | null {
  const boxes: Box[] = [];
  view.state.doc.forEach((node, offset) => {
    if (offset + node.nodeSize <= from || offset >= to) return;
    const box = elementBox(view.nodeDOM(offset), scroller);
    if (box) boxes.push(box);
  });
  return union(boxes);
}

/** A chart or a figure's mark: the chart part's bars where it names one, else the block. */
function nodeTarget(
  view: EditorView,
  located: Extract<LocatedAnchor, { kind: "node" }>,
  scroller: HTMLElement,
): Pick<MarkTarget, "kind" | "box" | "axis"> | null {
  const dom = view.nodeDOM(located.pos);
  const node = view.state.doc.nodeAt(located.pos);
  const block = elementBox(dom, scroller);
  if (!block || !node) return null;
  if (dom instanceof Element && directiveNameOf(node) === PLACED_CHART)
    return (
      placedChartTarget(dom, located, scroller) ?? {
        kind: "bracket",
        box: block,
      }
    );
  const model = chartModelOf(node);
  const chart =
    dom instanceof Element
      ? (dom.querySelector('[data-slot="atlas-chart"]') ?? dom)
      : null;
  if (
    model &&
    chart &&
    (located.series !== undefined || located.category !== undefined)
  ) {
    const series =
      located.series === undefined
        ? undefined
        : model.series.findIndex((s) => s.name === located.series);
    const category =
      located.category === undefined
        ? undefined
        : model.categories.indexOf(located.category);
    if (series !== -1 && category !== -1) {
      const marks = chartPartMarks(chart, model, {
        ...(series !== undefined ? { series } : {}),
        ...(category !== undefined ? { category } : {}),
      });
      const target = chartPartTarget(marks, located, scroller);
      if (target) return target;
    }
  }
  return { kind: "bracket", box: block };
}

/** DG-557: the mark on a placed chart's part, or null where `figure` does not draw it. */
export function placedChartTarget(
  figure: Element,
  part: { series?: string; category?: string },
  scroller: HTMLElement,
) {
  return chartPartTarget(placedChartMarks(figure, part), part, scroller);
}

/**
 * A chart part's mark (the marker prototype's scene 3): one value a circle on its value label,
 * or an arrow to its bar when the series shows no labels; a category a bracket under its bars;
 * a series a bracket beside them. Every one's chip hangs below the axis (the bars' bottom).
 * Null when none of the marks is drawn.
 */
export function chartPartTarget(
  marks: readonly Element[],
  located: { series?: string; category?: string },
  scroller: HTMLElement,
): Pick<MarkTarget, "kind" | "box" | "axis"> | null {
  const bars = union(
    marks.flatMap((mark) => {
      const box = elementBox(mark, scroller);
      return box ? [box] : [];
    }),
  );
  if (!bars) return null;
  const axis = bars.y + bars.height;
  if (located.series !== undefined && located.category !== undefined) {
    const label = marks[0] ? chartValueLabel(marks[0]) : null;
    const box = label ? elementBox(label, scroller) : null;
    if (box) return { kind: "circle", box, axis };
    return { kind: "arrow", box: bars, axis };
  }
  if (located.category !== undefined) return { kind: "under", box: bars, axis };
  return { kind: "bracket", box: bars, axis };
}

/** The longest passage that takes an underline rather than a highlighter. */
const SHORT_PASSAGE = 48;

/**
 * A text range's mark: a pen underline under a short passage on one line (the prototype's
 * 43-character sentence; up to `SHORT_PASSAGE` characters), otherwise a highlighter stroke.
 * DG-209: an open suggestion's words are struck through, whatever their length.
 */
export function textMarkKind(
  quote: string,
  lines: readonly Box[],
  suggestion = false,
): "underline" | "highlight" | "strike" {
  if (suggestion) return "strike";
  return lines.length <= 1 && quote.trim().length <= SHORT_PASSAGE
    ? "underline"
    : "highlight";
}

/** The text's right edge: where a document mark's leader starts. */
function textEdge(view: EditorView, scroller: HTMLElement): number {
  const dom = view.dom;
  const box = localBox(dom.getBoundingClientRect(), scroller);
  const padding = Number.parseFloat(getComputedStyle(dom).paddingRight) || 0;
  return box.x + box.width - padding;
}

interface Measured {
  targets: MarkTarget[];
  figures: Map<string, Box>;
  edge: number;
  width: number;
  height: number;
}

function measure(
  view: EditorView,
  scroller: HTMLElement,
  threads: readonly MarkThread[],
  figureThreads: readonly { thread: MarkThread; documentId: string }[],
): Measured {
  const edge = textEdge(view, scroller);
  const targets: MarkTarget[] = [];
  const doc = view.state.doc;
  for (const thread of threads) {
    if (!isDocumentAnchor(thread.anchor)) continue;
    const located = locateDocumentAnchor(doc, thread.anchor);
    if (!located) continue;
    if (located.kind === "text") {
      const lines = lineBoxes(
        textRects(view, located.from, located.to).map((r) =>
          localBox(r, scroller),
        ),
      );
      const box = union(lines);
      if (box) {
        const quote = doc.textBetween(located.from, located.to, " ");
        const kind = textMarkKind(
          quote,
          lines,
          thread.replacement !== undefined,
        );
        targets.push({ thread, kind, box, lines, edge });
      }
      continue;
    }
    if (located.kind === "section") {
      const box = sectionBox(view, located.from, located.to, scroller);
      if (box) targets.push({ thread, kind: "bracket", box, edge });
      continue;
    }
    const drawn = nodeTarget(view, located, scroller);
    if (drawn) targets.push({ thread, ...drawn, edge });
  }
  // The figures' own threads, beside the figure's first placement.
  const figures = new Map<string, Box>();
  for (const figure of documentFigures(doc)) {
    if (figures.has(figure.documentId)) continue;
    const box = elementBox(view.nodeDOM(figure.pos), scroller);
    if (box) figures.set(figure.documentId, box);
  }
  for (const { thread, documentId } of figureThreads) {
    const box = figures.get(documentId);
    if (box) targets.push({ thread, kind: "bracket", box, edge });
  }
  return {
    targets,
    figures,
    edge,
    width: scroller.clientWidth,
    height: scroller.scrollHeight,
  };
}

const sameMeasure = (a: Measured | null, b: Measured) =>
  a !== null &&
  a.edge === b.edge &&
  a.width === b.width &&
  a.height === b.height &&
  JSON.stringify(
    a.targets.map((t) => [t.thread, t.kind, t.box, t.lines, t.axis]),
  ) ===
    JSON.stringify(
      b.targets.map((t) => [t.thread, t.kind, t.box, t.lines, t.axis]),
    );

// ── The figures' own threads ───────────────────────────────────────────────────────────

/**
 * The open and resolved threads of each embedded figure's asset (`ids`, its documents), read
 * when the figures change. The server lists only the threads the reader may see of each.
 */
export function useFigureThreads(
  ids: readonly string[],
): Map<string, CommentThreadSummary[]> {
  const bound = useComments((s) => s.host?.documentId ?? null);
  const visible = useComments((s) => s.visible);
  const composingFigure = useComments(
    (s) => s.composer?.documentId !== undefined,
  );
  const key = [...new Set(ids)].sort().join(" ");
  const [lists, setLists] = useState<Map<string, CommentThreadSummary[]>>(
    () => new Map(),
  );
  useEffect(() => {
    // Read again once a thread written on a figure here is posted (or dropped).
    if (bound === null || !visible || composingFigure || key === "") {
      if (key === "") setLists(new Map());
      return;
    }
    const abort = new AbortController();
    void Promise.all(
      key.split(" ").map(async (id) => {
        try {
          const list = await comments.client().list(id, abort.signal);
          return [id, list.threads] as const;
        } catch {
          return [id, [] as CommentThreadSummary[]] as const;
        }
      }),
    ).then((entries) => {
      if (!abort.signal.aborted) setLists(new Map(entries));
    });
    return () => abort.abort();
  }, [bound, visible, composingFigure, key]);
  return lists;
}

/** The figures' threads to draw, each with its figure's document, as the filter shows them. */
export function figureMarkThreads(
  lists: ReadonlyMap<string, CommentThreadSummary[]>,
  shown: boolean,
  status: Parameters<typeof markThreads>[1],
): { thread: MarkThread; documentId: string }[] {
  if (!shown) return [];
  const drawn: { thread: MarkThread; documentId: string }[] = [];
  for (const [documentId, list] of lists) {
    const numbers = threadNumbers(list);
    for (const thread of markThreads(list, status, null, numbers))
      drawn.push({ thread, documentId });
  }
  return drawn;
}

/**
 * The marks' value with the figures' threads beside the document's own: a figure's chip opens
 * the figure's page on that thread, the document's the panel.
 */
export function marksWithFigures(
  threads: readonly MarkThread[],
  figureThreads: readonly { thread: MarkThread; documentId: string }[],
  shown: boolean,
  focusedThreadId: string | null,
): CommentMarksValue {
  const figureOf = new Map(
    figureThreads.map((f) => [f.thread.id, f.documentId] as const),
  );
  const openFigure = (threadId: string) => {
    const documentId = figureOf.get(threadId);
    if (documentId === undefined) return false;
    window.location.hash = withComment(usedInHref(documentId), threadId);
    return true;
  };
  return {
    threads: [...threads, ...figureThreads.map((f) => f.thread)],
    visible: shown,
    focusedThreadId,
    onFocus: (threadId) => comments.focus(threadId),
    onOpen: (threadId) => {
      if (!openFigure(threadId)) comments.openThread(threadId);
    },
    onOpenMany: (threadIds) => {
      const own = threadIds.filter((id) => !figureOf.has(id));
      if (own.length > 0) comments.openThreads(own);
      else if (threadIds[0] !== undefined) openFigure(threadIds[0]);
    },
  };
}

// ── The overlay ────────────────────────────────────────────────────────────────────────

/**
 * The document's marks, chips and margin "+", drawn inside the visual editor's scrolled page
 * (the editor's `overlay`), and its right-click menu actions while it is mounted.
 */
export function DocumentCommentOverlay() {
  const probe = useRef<HTMLSpanElement>(null);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setScroller(probe.current?.parentElement ?? null);
  }, []);
  useEffect(() => registerDocumentCommentActions(), []);
  const { view, tick } = useEditorView();
  const state = useComments((s) => s);
  const shown = state.visible && state.host !== null;
  const figureIds = useMemo(
    () =>
      view ? documentFigures(view.state.doc).map((f) => f.documentId) : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tick: the view's document changed
    [view, tick],
  );
  const figureLists = useFigureThreads(figureIds);

  const threads = useMemo(
    () =>
      drawnThreads(state, null).filter((thread) =>
        isDocumentAnchor(thread.anchor),
      ),
    [state],
  );
  const figureThreads = useMemo(
    () => figureMarkThreads(figureLists, shown, state.filter.status),
    [figureLists, shown, state.filter.status],
  );

  const [measured, setMeasured] = useState<Measured | null>(null);
  const frame = useRef(0);
  const remeasure = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const current = editorStore.get().view;
      if (!scroller || !current || !current.dom.isConnected) {
        setMeasured(null);
        return;
      }
      const next = measure(current, scroller, threads, figureThreads);
      setMeasured((before) => (sameMeasure(before, next) ? before : next));
    });
  }, [scroller, threads, figureThreads]);
  useEffect(() => {
    remeasure();
  }, [remeasure, tick]);
  useEffect(() => {
    if (!scroller || !view) return;
    const resize = new ResizeObserver(remeasure);
    resize.observe(scroller);
    resize.observe(view.dom);
    // Charts and figures draw after the editor (lazy views, loaded pictures).
    const mutation = new MutationObserver(remeasure);
    mutation.observe(view.dom, { childList: true, subtree: true });
    return () => {
      resize.disconnect();
      mutation.disconnect();
      cancelAnimationFrame(frame.current);
    };
  }, [scroller, view, remeasure]);

  const marks = useMemo<CommentMarksValue>(
    () =>
      marksWithFigures(threads, figureThreads, shown, state.focusedThreadId),
    [threads, figureThreads, shown, state.focusedThreadId],
  );

  // Chips go beside the text, never over it (a narrow split view keeps the marks only).
  const column = measured ? marginColumn(measured.width, measured.edge) : null;
  const columnX = column?.x ?? null;
  const compact = column?.compact ?? false;
  const layout = useCallback(
    (targets: readonly MarkTarget[]) =>
      columnX === null ? [] : layoutMarginChips(targets, columnX, compact),
    [columnX, compact],
  );

  return (
    <>
      <span ref={probe} hidden />
      {shown && measured && measured.targets.length > 0 ? (
        <MarkOverlay
          marks={marks}
          targets={measured.targets}
          sheet={null}
          canvas={{ width: measured.width, height: measured.height }}
          layout={layout}
          style={{ width: measured.width, height: measured.height }}
        />
      ) : null}
      {scroller && view && state.host !== null ? (
        <MarginAdd scroller={scroller} view={view} edge={measured?.edge} />
      ) : null}
    </>
  );
}

/**
 * The "+" in the right margin beside the block under the pointer: it opens the composer on that
 * block's section (the same composer every entry point opens).
 */
function MarginAdd({
  scroller,
  view,
  edge,
}: {
  scroller: HTMLElement;
  view: EditorView;
  edge: number | undefined;
}) {
  const [hovered, setHovered] = useState<{
    pos: number;
    top: number;
    block: Element;
  } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const move = (event: PointerEvent) => {
      const element = event.target instanceof Element ? event.target : null;
      if (!element || button.current?.contains(element)) return;
      // The block at the pointer's height, the margins either side included: the pointer
      // crosses the margin on its way to the "+".
      const block = [...view.dom.children].find((child) => {
        const rect = child.getBoundingClientRect();
        return event.clientY >= rect.top && event.clientY <= rect.bottom;
      });
      if (!block) {
        setHovered(null);
        return;
      }
      let pos: number;
      try {
        pos = view.posAtDOM(block, 0);
      } catch {
        setHovered(null);
        return;
      }
      if (!sectionAt(view.state.doc, pos)) {
        setHovered(null);
        return;
      }
      const top = localBox(block.getBoundingClientRect(), scroller).y;
      setHovered((current) =>
        current?.pos === pos && current.top === top
          ? current
          : { pos, top, block },
      );
    };
    const leave = () => setHovered(null);
    scroller.addEventListener("pointermove", move);
    scroller.addEventListener("pointerleave", leave);
    return () => {
      scroller.removeEventListener("pointermove", move);
      scroller.removeEventListener("pointerleave", leave);
    };
  }, [scroller, view]);
  if (!hovered || edge === undefined) return null;
  return (
    <div
      data-slot="comment-margin-add"
      data-diagram-export="exclude"
      className="absolute z-20"
      style={{ left: edge + 4, top: hovered.top }}
    >
      <IconButton
        ref={button}
        label={DOCUMENT_COMMENT_LABELS.margin}
        icon={<Plus />}
        variant="ghost"
        size="icon-sm"
        onClick={() => {
          const section = sectionAt(view.state.doc, hovered.pos);
          if (!section || !canComment()) return;
          composeBeside(
            elementRect(hovered.block),
            { kind: "block", blockId: section.id },
            sectionLabel(section),
          );
        }}
      />
    </div>
  );
}
