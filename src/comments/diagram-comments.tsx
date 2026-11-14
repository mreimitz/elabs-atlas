/**
 * DG-207 — the comments host of a hosted diagram page (`managed/document-view.tsx`):
 *
 * - binds the page's asset to the comments store (and unbinds on leaving);
 * - provides the canvas's marks (`CommentMarksProvider`, DG-207-b draws them);
 * - registers the right-click menu's comment actions (DG-206): Add comment on an element or a
 *   marked area, Comment on this step while a story step plays, and Attach comment here while
 *   an orphaned thread waits to be re-attached;
 * - C and Shift+C (`shell/keymap.ts`): comment mode, where the next click on an element, or
 *   Enter on a focused one, opens the composer there, and a drag on the empty sheet marks an
 *   area and opens it on that area; Shift+C opens it on the focused or selected element;
 * - opens the thread a `&comment=<id>` link names, once, then drops that part of the address;
 * - keeps the Comments panel, the Inspector and the Details panel exclusive (DG-190's rule).
 */
import {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  detailsPanelActions,
  detailsPanelStore,
} from "../managed/details-store";
import {
  areaMarqueeActions,
  clientToSheet,
  rectBetween,
} from "../interaction/area-marquee";
import { registerContextAction } from "../interaction/context-actions";
import {
  AREA_LABEL,
  resolveDiagramTarget,
  zoneAtPoint,
  type ContextTarget,
} from "../interaction/context-targets";
import { lookupElement } from "../interaction/element-lookup";
import { useCommentKeys, type CommentKeys } from "../shell/keymap";
import { useLayer } from "../shell/layer-stack";
import { createStore } from "../state/create-store";
import { diagramStore, editActions } from "../state/diagram-store";
import { storyStore, useStory } from "../story/story-store";
import { CommentsPanel } from "./comments-panel";
import { commentFromHash, withoutComment } from "./deep-link";
import { CommentMarksContext, type CommentMarksValue } from "./marks-seam";
import { PICTURE_SELECTOR, WHOLE_PICTURE } from "./image-anchor";
import { rectAnchorOf, type CommentAnchor, type SheetBox } from "./model";
import { comments, drawnThreads, type CommentsHost } from "./store";
import { useComments } from "./use-comments";

export const COMMENT_ACTION_LABELS = {
  add: "Add comment",
  step: "Comment on this step",
  reattach: "Attach comment here",
  stepLabel: (index: number) => `Story step ${index + 1}`,
} as const;

/**
 * The drawing's extent in sheet (flow) coordinates: the union of every drawn node's box, the
 * space a rect anchor's fractions are of (as DG-207-b's `use-anchor-geometry.ts` defines it).
 */
export function measureSheet(viewport: HTMLElement): SheetBox | null {
  let box: { x0: number; y0: number; x1: number; y1: number } | null = null;
  for (const node of viewport.querySelectorAll<HTMLElement>(
    ".react-flow__node",
  )) {
    const rect = node.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    const a = clientToSheet(viewport, rect.left, rect.top);
    const b = clientToSheet(viewport, rect.right, rect.bottom);
    box = box
      ? {
          x0: Math.min(box.x0, a.x),
          y0: Math.min(box.y0, a.y),
          x1: Math.max(box.x1, b.x),
          y1: Math.max(box.y1, b.y),
        }
      : { x0: a.x, y0: a.y, x1: b.x, y1: b.y };
  }
  return box
    ? { x: box.x0, y: box.y0, width: box.x1 - box.x0, height: box.y1 - box.y0 }
    : null;
}

/** Where a right-click target puts a new comment, or `null` when it cannot hold one. */
export function anchorOfTarget(
  target: ContextTarget,
): { anchor: CommentAnchor; label: string } | null {
  if (target.kind === "area" && target.area) {
    const viewport =
      areaMarqueeActions.current().viewport ??
      document.querySelector<HTMLElement>(".react-flow__viewport");
    const sheet = viewport ? measureSheet(viewport) : null;
    const anchor = sheet ? rectAnchorOf(target.area, sheet) : null;
    return anchor ? { anchor, label: target.label } : null;
  }
  if (target.id !== undefined)
    return {
      anchor: { kind: "element", elementId: target.id },
      label: target.label,
    };
  return null;
}

/** A new comment may start here: a bound host, and no orphaned thread waiting to re-attach. */
export function canComment(): boolean {
  const state = comments.store.get();
  return state.host !== null && state.reattaching === null;
}

/** Opens the composer on `target`; false when it cannot hold a comment. */
function commentOn(target: ContextTarget): boolean {
  const place = canComment() ? anchorOfTarget(target) : null;
  if (place) comments.startComposer(place.anchor, place.label);
  return place !== null;
}

/** A drawn node or flow (its line, or its label above the lines). */
const ELEMENT =
  ".react-flow__node[data-id], .react-flow__edge[data-id], [data-edge-id]";

/** The diagram element at `element` (the empty sheet inside a zone is that zone), if any. */
function elementTarget(
  element: Element | null,
  point?: { x: number; y: number },
): ContextTarget | null {
  let hit = element?.closest(ELEMENT) ?? null;
  if (!hit && point && element?.closest(".react-flow__pane")) {
    const pane = element.closest("[data-lens-pane]");
    hit = pane ? zoneAtPoint(pane, point.x, point.y) : null;
  }
  const target = resolveDiagramTarget(hit, lookupElement);
  return target.id === undefined ? null : target;
}

/** C's comment mode: on until a comment opens, Escape, or C again. */
const commentModeStore = createStore<{ on: boolean }>({ on: false });

/** The document root carries the mode, for the crosshair cursor and the browser proof. */
export function setCommentMode(on: boolean): void {
  if (commentModeStore.get().on === on) return;
  commentModeStore.set({ on });
  if (on) document.documentElement.dataset.commentMode = "on";
  else delete document.documentElement.dataset.commentMode;
}

/** C's comment mode, for a surface that is not a canvas (DG-218: an Image asset's picture). */
export function useCommentMode(): boolean {
  return useSyncExternalStore(
    commentModeStore.subscribe,
    () => commentModeStore.get().on,
  );
}

/**
 * Shift+C: the element the key was pressed on, else the selected one. DG-218: on an Image
 * asset's picture, the whole picture.
 */
function commentOnElement(source: Element | null): void {
  setCommentMode(false);
  if (source?.closest(PICTURE_SELECTOR)) {
    if (canComment()) comments.startComposer(WHOLE_PICTURE, AREA_LABEL);
    return;
  }
  const selected = diagramStore.get().selectedId;
  const target =
    elementTarget(source) ??
    (selected
      ? elementTarget(
          document.querySelector(
            `[data-lens-pane] .react-flow__node[data-id="${CSS.escape(selected)}"], [data-lens-pane] .react-flow__edge[data-id="${CSS.escape(selected)}"]`,
          ),
        )
      : null);
  if (target) commentOn(target);
}

const COMMENT_KEYS: CommentKeys = {
  toggleMode: () => setCommentMode(!commentModeStore.get().on && canComment()),
  commentOn: commentOnElement,
};

/** Pixels a press moves before comment mode reads it as a drag (as the context menu does). */
const DRAG_THRESHOLD = 4;

/** The viewport of the empty sheet under `element`, or `null` on an element or elsewhere. */
function sheetViewport(element: Element | null): HTMLElement | null {
  if (!element?.closest("[data-lens-pane]") || element.closest(ELEMENT))
    return null;
  return (
    element
      .closest(".react-flow__pane")
      ?.closest(".react-flow")
      ?.querySelector<HTMLElement>(".react-flow__viewport") ?? null
  );
}

/**
 * While comment mode is on, a click on an element in a lens, or Enter on a focused one, opens
 * the composer there, and a drag on the empty sheet marks an area and opens it on the area
 * (heard first, so the canvas does not also pan or act on it). Returns the removal.
 */
function bindCommentMode(): () => void {
  let drag: {
    viewport: HTMLElement;
    from: { x: number; y: number };
    x: number;
    y: number;
    moved: boolean;
  } | null = null;
  /** A drag just ended: the click the browser sends after it is not a click on the sheet. */
  let dragged = false;
  const open = (event: Event, target: ContextTarget | null) => {
    if (!target || !commentOn(target)) return;
    event.preventDefault();
    event.stopPropagation();
    setCommentMode(false);
  };
  const down = (event: PointerEvent) => {
    dragged = false;
    if (!commentModeStore.get().on || event.button !== 0) return;
    if (event.pointerType === "touch") return;
    const viewport = sheetViewport(
      event.target instanceof Element ? event.target : null,
    );
    if (!viewport) return;
    event.preventDefault();
    event.stopPropagation();
    drag = {
      viewport,
      from: clientToSheet(viewport, event.clientX, event.clientY),
      x: event.clientX,
      y: event.clientY,
      moved: false,
    };
  };
  const move = (event: PointerEvent) => {
    if (!drag) return;
    if (
      !drag.moved &&
      Math.hypot(event.clientX - drag.x, event.clientY - drag.y) <
        DRAG_THRESHOLD
    )
      return;
    drag.moved = true;
    areaMarqueeActions.preview(
      rectBetween(
        drag.from,
        clientToSheet(drag.viewport, event.clientX, event.clientY),
      ),
      drag.viewport,
    );
  };
  const up = (event: PointerEvent) => {
    const current = drag;
    drag = null;
    if (!current?.moved || event.button !== 0) return;
    dragged = true;
    const area = rectBetween(
      current.from,
      clientToSheet(current.viewport, event.clientX, event.clientY),
    );
    areaMarqueeActions.set(area, current.viewport);
    // An area wholly outside the drawing has no place: the rectangle goes, the mode stays.
    if (commentOn({ kind: "area", label: AREA_LABEL, area }))
      setCommentMode(false);
    else areaMarqueeActions.clear();
  };
  const click = (event: MouseEvent) => {
    if (dragged) {
      dragged = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!commentModeStore.get().on || event.button !== 0) return;
    const element = event.target instanceof Element ? event.target : null;
    if (!element?.closest("[data-lens-pane]")) return;
    open(event, elementTarget(element, { x: event.clientX, y: event.clientY }));
  };
  const key = (event: KeyboardEvent) => {
    if (!commentModeStore.get().on || event.key !== "Enter") return;
    const element = event.target instanceof Element ? event.target : null;
    if (!element?.closest("[data-lens-pane]")) return;
    open(event, elementTarget(element));
  };
  window.addEventListener("pointerdown", down, true);
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("click", click, true);
  window.addEventListener("keydown", key, true);
  return () => {
    window.removeEventListener("pointerdown", down, true);
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("click", click, true);
    window.removeEventListener("keydown", key, true);
    setCommentMode(false);
  };
}

function registerCommentActions(): () => void {
  const removals = [
    registerContextAction({
      id: "add-comment",
      group: "comment",
      label: COMMENT_ACTION_LABELS.add,
      // An area wholly outside the drawing has no place on its sheet: no entry, not a no-op.
      when: (target) => canComment() && anchorOfTarget(target) !== null,
      run: (target) => {
        commentOn(target);
      },
    }),
    registerContextAction({
      id: "comment-step",
      group: "comment",
      label: COMMENT_ACTION_LABELS.step,
      when: () =>
        comments.store.get().host !== null &&
        comments.store.get().reattaching === null &&
        storyStore.get().index !== null,
      run: () => {
        const index = storyStore.get().index;
        if (index === null) return;
        comments.startComposer(
          { kind: "story", stepIndex: index },
          COMMENT_ACTION_LABELS.stepLabel(index),
        );
      },
    }),
    registerContextAction({
      id: "reattach-comment",
      group: "comment",
      label: COMMENT_ACTION_LABELS.reattach,
      when: (target) =>
        comments.store.get().reattaching !== null && target.id !== undefined,
      run: (target) => {
        if (target.id === undefined) return;
        void comments.reattach(
          { kind: "element", elementId: target.id },
          target.label,
        );
      },
    }),
  ];
  return () => removals.forEach((remove) => remove());
}

/**
 * Whichever of the three right-hand panels opened last closes the others (DG-190). Pure
 * wiring over the stores; returns the unsubscribe.
 */
export function bindCommentsExclusive(documentId: string): () => void {
  let panelWasOpen = comments.store.get().panelOpen;
  let inspectorWasOpen = diagramStore.get().inspectorOpen;
  let lastDetails = detailsPanelStore.get().opened;
  const offComments = comments.store.subscribe(() => {
    const open = comments.store.get().panelOpen;
    const rose = open && !panelWasOpen;
    panelWasOpen = open;
    if (!rose) return;
    detailsPanelActions.closeFor(documentId);
    if (diagramStore.get().inspectorOpen) editActions.setInspectorOpen(false);
  });
  const offInspector = diagramStore.subscribe(() => {
    const open = diagramStore.get().inspectorOpen;
    const rose = open && !inspectorWasOpen;
    inspectorWasOpen = open;
    if (rose && comments.store.get().panelOpen) comments.closePanel();
  });
  const offDetails = detailsPanelStore.subscribe(() => {
    const { opened, documentId: shown } = detailsPanelStore.get();
    const fresh = opened !== lastDetails;
    lastDetails = opened;
    if (fresh && shown === documentId && comments.store.get().panelOpen)
      comments.closePanel();
  });
  return () => {
    offComments();
    offInspector();
    offDetails();
  };
}

/** The marks the canvas inside draws (DG-207-b's `CommentMarksContext`). */
export function CommentMarksProvider({ children }: { children: ReactNode }) {
  const storyStep = useStory((s) => s.index);
  const state = useComments((s) => s);
  const value = useMemo<CommentMarksValue>(
    () => ({
      threads: drawnThreads(state, storyStep),
      visible: state.visible && state.host !== null,
      focusedThreadId: state.focusedThreadId,
      onFocus: (threadId) => comments.focus(threadId),
      onOpen: (threadId) => comments.openThread(threadId),
      onOpenMany: (threadIds) => comments.openThreads(threadIds),
    }),
    [state, storyStep],
  );
  return (
    <CommentMarksContext.Provider value={value}>
      {children}
    </CommentMarksContext.Provider>
  );
}

export interface DiagramCommentsProps {
  host: CommentsHost;
  /** A phone: the panel lies over the canvas. */
  overlay: boolean;
  /** Draw the panel (not in presentation or canvas-only views). */
  panel: boolean;
  /**
   * DG-218: presentation mode reads comments and writes none: no Add comment in the right-click
   * menu, no comment mode, no C or Shift+C (its threads open in `CommentsReader`).
   */
  readOnly?: boolean;
  /**
   * DG-208: where the asset's comments are written. "canvas" (a diagram, a component, an
   * image): the canvas's Add comment, comment mode, C and Shift+C. "document" (a Markdown
   * document): none of those; its visual editor brings its own (`document-comments.tsx`).
   */
  surface?: "canvas" | "document";
}

export function DiagramComments({
  host,
  overlay,
  panel,
  readOnly = false,
  surface = "canvas",
}: DiagramCommentsProps) {
  const { documentId, subjectId, moderate, shownPublication, assetHash } = host;

  useEffect(() => {
    comments.bind({
      documentId,
      subjectId,
      moderate,
      shownPublication,
      assetHash,
    });
  }, [documentId, subjectId, moderate, shownPublication, assetHash]);
  useEffect(() => () => comments.unbind(documentId), [documentId]);
  useEffect(() => bindCommentsExclusive(documentId), [documentId]);
  const canvasWrites = !readOnly && surface === "canvas";
  useEffect(
    () => (canvasWrites ? registerCommentActions() : undefined),
    [canvasWrites],
  );
  useEffect(
    () => (canvasWrites ? bindCommentMode() : undefined),
    [canvasWrites],
  );
  useCommentKeys(canvasWrites ? COMMENT_KEYS : null);
  // Escape leaves comment mode and nothing else: the mode is the top layer while it is on.
  const commentMode = useCommentMode();
  useLayer(commentMode, "comment-mode", () => setCommentMode(false));

  // A comment link: open its thread, then drop `&comment=` from the address so Back or a
  // reload does not open it again. The link is read once, when this asset first shows: a
  // remount (React's development double run, which unbinds and binds again) must still find it
  // after the address no longer carries it.
  const [link] = useState(() => ({
    documentId,
    threadId: commentFromHash(window.location.hash),
  }));
  useEffect(() => {
    if (!link.threadId || link.documentId !== documentId) return;
    comments.openThread(link.threadId);
    const { pathname, search, hash } = window.location;
    window.history.replaceState(
      window.history.state,
      "",
      `${pathname}${search}${withoutComment(hash)}`,
    );
  }, [documentId, link]);

  // The marked area is kept until its comment is posted or dropped.
  const composing = useComments((s) => s.composer?.anchor.kind === "rect");
  useEffect(() => {
    if (!composing && areaMarqueeActions.current().area)
      areaMarqueeActions.clear();
  }, [composing]);

  return panel ? <CommentsPanel overlay={overlay} /> : null;
}
