import { useEffect, useRef } from "react";
// P4: flow does not export its engine's imperative store; no React rerender per camera frame.
import { useStoreApi, type ReactFlowState } from "@xyflow/react";
import { haloRects, type HaloRect } from "./dot-halo";
import { DotPaper } from "./dot-paper";
import {
  BOARD_MASK_UNIT,
  BOARD_REPAINT_MS,
  EMPTY_BOARD_AREA,
  paintGround,
} from "./ground-painter";

export interface DotGroundProps {
  /**
   * Hug every shown node, children too, not only top-level ones: a whiteboard frame's members
   * may sit outside its box.
   */
  nested?: boolean;
  /** The area the paper surrounds when there is no node; none: the paper hides. Keep stable. */
  empty?: HaloRect | null;
  /** Least time between two halo paints while nodes move, in ms; 0: at most once a frame. */
  every?: number;
  /** The finest halo mask pixel in flow units; none: 4. */
  unit?: number;
}

/**
 * The canvas paper (owner, 2026-10-04): a dot grid that stays visible around the drawing and
 * fades out beyond its outermost boxes and zones, the fade wandering around them (owner
 * 2026-10-18, `organic-halo.ts`). Render it as a `CanvasShell` child with the
 * shell's own `background={false}`. The mask is redrawn only when a box moves or resizes;
 * panning and zooming only move it. The dots keep one on-screen size at every zoom and their
 * spacing steps by powers of two (owner 2026-12-06, `dot-levels.ts`). Like the shell's grid it
 * sits outside the renderer, so no export or thumbnail carries it.
 */
export function DotGround({
  nested = false,
  empty = null,
  every = 0,
  unit,
}: DotGroundProps = {}) {
  const paper = useRef<SVGSVGElement>(null);
  const store = useStoreApi();
  useEffect(() => {
    const svg = paper.current;
    if (!svg) return;
    const painter = paintGround(svg, { empty, every, unit });
    let nodes: unknown = null;
    let transform: ReactFlowState["transform"] | null = null;
    const sync = (state: ReactFlowState) => {
      // A camera frame changes the transform and nothing else: the boxes stay as they are.
      // Assumption (React Flow 12): a pan or zoom sets `transform` alone, and measuring sets
      // `{}` with the transform kept, so neither hides a box change. `nodeLookup` is one Map
      // mutated in place, so its identity cannot tell; the rects' key in `boxes` still does.
      if (state.nodes !== nodes || state.transform === transform)
        painter.boxes(haloRects(state.nodeLookup.values(), { nested }));
      if (state.transform !== transform) {
        const [x, y, zoom] = state.transform;
        painter.camera(x, y, zoom);
      }
      nodes = state.nodes;
      transform = state.transform;
    };
    sync(store.getState());
    const unsubscribe = store.subscribe(sync);
    return () => {
      unsubscribe();
      painter.dispose();
    };
  }, [store, nested, empty, every, unit]);
  // Owner, 2026-10-04: a little denser than the shell's 20. DG-285 (RS-24): the dot is smaller
  // and its ink lighter (index.css), the owner's pitch kept.
  return <DotPaper ref={paper} gap={16} size={1.25} />;
}

/**
 * The whiteboard's paper (DG-534): the diagrams' halo and steady dots around every object,
 * frame members and connector ends included, around the origin on an empty board, and a halo
 * repainted at most every 100 ms while objects move, on a mask half as fine.
 */
export function BoardGround() {
  return (
    <DotGround
      nested
      empty={EMPTY_BOARD_AREA}
      every={BOARD_REPAINT_MS}
      unit={BOARD_MASK_UNIT}
    />
  );
}
