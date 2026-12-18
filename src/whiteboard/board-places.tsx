/**
 * DG-541: what lies over a board's canvas and belongs to a place on it: the outline around the spot
 * an opened link names, and the board's comments (`board-comments.tsx`). The view and the editor
 * draw it beside their canvas, so a press on a pin is never a press on the board.
 */
import { toast } from "@elabs-ai/components-ui";
import { useEffect, useRef, useState, type RefObject } from "react";
import { prefersReducedMotion } from "../motion";
import type { Rect, WhiteboardBoard } from "../spec/whiteboard-source.mjs";
import { BoardComments } from "./board-comments";
import { PLACE_LABELS, useBoardPage } from "./board-page";
import { scopeBox, type BoardPick } from "./board-scope";
import { BOARD_INK } from "./board-style";
import { fitTransform, type ViewTransform } from "./view-transform";
import { visibleCanvas } from "./whiteboard-outline";

/** How long the outline around a linked spot stays. */
const HIGHLIGHT_MS = 2000;
/** Screen pixels between the spot and its outline. */
const HIGHLIGHT_GAP = 4;

export interface BoardPlacesProps {
  board: WhiteboardBoard | null;
  camera: ViewTransform;
  canvas: RefObject<HTMLDivElement | null>;
  /** Glides the camera there, as a move the person asked for. */
  moveTo: (camera: ViewTransform) => void;
  /** Brings a rectangle into view; no move when it is. */
  reveal: (rect: Rect) => void;
  /** What is selected, or the empty board at the middle of the view. */
  pick: () => BoardPick | null;
  /** C turns comment mode on (the read-only view; in the editor C is the connector tool). */
  commentKey: boolean;
  /** DG-539: plays the walkthrough from the step a link names; without it the board moves there. */
  onStep?: (id: string) => void;
}

/** Moves the board to the spot its link names and answers that spot while it is marked. */
function useArrival({
  board,
  canvas,
  moveTo,
  onStep,
}: Pick<BoardPlacesProps, "board" | "canvas" | "moveTo" | "onStep">) {
  const page = useBoardPage();
  const [spot, setSpot] = useState<Rect | null>(null);
  const move = useRef(moveTo);
  const step = useRef(onStep);
  useEffect(() => {
    move.current = moveTo;
    step.current = onStep;
  });
  useEffect(() => {
    const element = canvas.current;
    if (!page?.scope || !board || !element) return;
    const box = scopeBox(board, page.scope);
    if (!box) {
      toast.info(PLACE_LABELS.missing, { id: "whiteboard-missing-place" });
      page.onArrived();
      return;
    }
    if (page.scope.type === "step" && step.current) {
      step.current(page.scope.id);
      page.onArrived();
      return;
    }
    // The canvas has its size once the page is laid out.
    const go = () => {
      const { width, height } = visibleCanvas(element);
      if (width <= 0 || height <= 0) return false;
      move.current(fitTransform(box, width, height));
      setSpot(box);
      page.onArrived();
      return true;
    };
    if (go() || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (go()) observer.disconnect();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [page, board, canvas]);
  useEffect(() => {
    if (!spot) return;
    const timer = setTimeout(() => setSpot(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [spot]);
  return spot;
}

/** The accent outline: it pulses twice, or stands still under reduced motion. */
function Highlight({ rect, camera }: { rect: Rect; camera: ViewTransform }) {
  const element = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (prefersReducedMotion()) return;
    const pulse = element.current?.animate?.(
      [{ opacity: 1 }, { opacity: 0.2 }, { opacity: 1 }],
      { duration: HIGHLIGHT_MS / 2, iterations: 2, easing: "ease-in-out" },
    );
    return () => pulse?.cancel();
  }, [rect]);
  return (
    <div
      ref={element}
      data-slot="whiteboard-place-highlight"
      aria-hidden="true"
      className="absolute rounded-sm border-2 border-(--wb-selection)"
      style={{
        left: camera.x + rect.x * camera.k - HIGHLIGHT_GAP,
        top: camera.y + rect.y * camera.k - HIGHLIGHT_GAP,
        width: rect.w * camera.k + 2 * HIGHLIGHT_GAP,
        height: rect.h * camera.k + 2 * HIGHLIGHT_GAP,
      }}
    />
  );
}

export function BoardPlaces(props: BoardPlacesProps) {
  const page = useBoardPage();
  const spot = useArrival(props);
  if (!page) return null;
  return (
    <div
      data-slot="whiteboard-places"
      className="pointer-events-none absolute inset-0 isolate overflow-hidden"
      style={BOARD_INK}
    >
      {spot ? <Highlight rect={spot} camera={props.camera} /> : null}
      <BoardComments {...props} />
    </div>
  );
}
