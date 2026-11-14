/**
 * DG-273 (owner example 8.png) with the owner report of 2026-10-27: a comment begun on a
 * document's passage (the selection's toolbar, the right-click menu, the margin's + or
 * Cmd/Ctrl+Alt+M, in the read view and in the editor) is written in a card floating beside that
 * passage (`CommentComposer`'s `floating`), not in the panel; the panel draws no composer of its
 * own meanwhile (`comments-panel.tsx`). The entry point names the passage's rectangle
 * (`composeBeside`); without one the composer opens in the panel, as before.
 *
 * The rectangle is kept here, not in the store: it is a live reference (a range or an element)
 * that follows the page as it scrolls, and only the one composer open at a time needs it.
 */
import {
  autoUpdate,
  flip,
  offset,
  shift,
  useFloating,
  type VirtualElement,
} from "@floating-ui/react-dom";
import { useEffect } from "react";
import type { CommentAnchor, CommentMode } from "./model";
import { CommentComposer } from "./comment-composer";
import { comments } from "./store";
import { useComments } from "./use-comments";

let beside: VirtualElement | null = null;

/**
 * Opens the composer on `anchor`, floating beside `at` (the passage's rectangle); in the panel
 * when `at` is null.
 */
export function composeBeside(
  at: VirtualElement | null,
  anchor: CommentAnchor,
  label: string,
  options?: { documentId?: string; mode?: CommentMode },
): void {
  beside = at;
  comments.startComposer(anchor, label, { ...options, floating: at !== null });
}

/** A range's rectangle, kept when the selection moves on (the composer's field takes it). */
export function rangeRect(range: Range): VirtualElement {
  const kept = range.cloneRange();
  return {
    getBoundingClientRect: () => kept.getBoundingClientRect(),
    getClientRects: () => kept.getClientRects(),
  };
}

/** An element's rectangle. */
export function elementRect(element: Element): VirtualElement {
  return {
    getBoundingClientRect: () => element.getBoundingClientRect(),
    getClientRects: () => element.getClientRects(),
  };
}

/** The selection's rectangle while it holds words, else null. */
export function selectionRect(): VirtualElement | null {
  const selection =
    typeof window === "undefined" ? null : window.getSelection();
  return selection && selection.rangeCount > 0 && !selection.isCollapsed
    ? rangeRect(selection.getRangeAt(0))
    : null;
}

/**
 * Where the last right-click landed: the menu's actions run after it closes, when the selection it
 * showed may be gone, so its card floats there instead.
 */
let pointed: VirtualElement | null = null;
if (typeof document !== "undefined")
  document.addEventListener(
    "contextmenu",
    (event) => {
      const at = { x: event.clientX, y: event.clientY };
      const rect = () => new DOMRect(at.x, at.y, 0, 0);
      pointed = { getBoundingClientRect: rect, getClientRects: () => [rect()] };
    },
    true,
  );

/** For the right-click menu's actions: the selection's rectangle, else the click's place. */
export function menuRect(): VirtualElement | null {
  return selectionRect() ?? pointed;
}

/** The floating card, while a composer begun beside a passage is open. */
export function FloatingComposer() {
  const composer = useComments((s) => s.composer);
  const host = useComments((s) => s.host);
  const at = composer?.floating ? beside : null;
  const { refs, floatingStyles, update } = useFloating({
    placement: "bottom-end",
    middleware: [offset(8), flip(), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });
  useEffect(() => {
    refs.setReference(at);
    update();
  }, [at, refs, update]);
  if (!composer?.floating || !at || !host) return null;
  return (
    <div
      ref={refs.setFloating}
      style={floatingStyles}
      data-slot="comment-floating-composer"
      className="z-40"
    >
      <CommentComposer
        kind="thread"
        floating
        autoFocus
        documentId={composer.documentId ?? host.documentId}
        onCancel={() => comments.cancelComposer()}
      />
    </div>
  );
}
