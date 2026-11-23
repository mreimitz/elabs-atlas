/**
 * DG-381: the story panel's left edge (RS-34 section 3.6), with the sidebar sash's pointer and
 * keyboard behaviour (`shell/sidebar-sash.tsx`): the edge follows the pointer live and letting go
 * keeps what is shown; a press that does not move is a click and changes nothing; a lost pointer
 * or an edge removed mid-drag puts the width back. It is a separator that can be focused: Left
 * widens and Right narrows by 16 px, Home makes the panel its narrowest (today's width), End its
 * widest (half the window). The drag itself is the sidebar's (`createSashDrag`), fed the pointer
 * mirrored, since this edge widens its panel to the left.
 *
 * While the edge is dragged the width is written straight onto the panel (one CSS variable on
 * the published `InspectorPanel`), so the panel's contents do not re-render every frame; the
 * width in state, and in this browser's storage, changes when a release or a key keeps it.
 */
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { cn } from "@elabs-ai/components-ui";
import { SASH_LABELS, useWindowWidth } from "../shell/sidebar-sash";
import { createSashDrag } from "../shell/sidebar-drag";
import type { SashView } from "../shell/sidebar-width";
import {
  clampStoryPanelWidth,
  readStoryPanelWidth,
  saveStoryPanelWidth,
  storyPanelKey,
  storyPanelMaxWidth,
  STORY_PANEL_MIN_WIDTH,
} from "./story-panel-width";

/** The edge's strings, in one place (`conventions/i18n-strings`). */
export const STORY_PANEL_EDGE_LABELS = {
  resize: "Resize story panel",
  keys: "Left and Right arrows resize. Home makes the panel its narrowest. End makes it its widest.",
} as const;

const PANEL = '[data-slot="inspector-panel"]';

/**
 * The panel's width as drawn now: the person's kept width, held to half the window when the
 * window narrows (kept as it was, so a wider window shows it again). `keep` stores a new width.
 */
export function useStoryPanelWidth(): {
  width: number;
  max: number;
  keep: (px: number) => void;
} {
  const [stored, setStored] = useState(
    () => readStoryPanelWidth() ?? STORY_PANEL_MIN_WIDTH,
  );
  const max = storyPanelMaxWidth(useWindowWidth());
  const keep = useCallback((px: number) => {
    setStored(px);
    saveStoryPanelWidth(px);
  }, []);
  return { width: clampStoryPanelWidth(stored, max), max, keep };
}

/**
 * Draw the panel inside `frame` at `px`: live during a drag (`dragging`; `data-resizing` turns
 * its easing off), or back at its width in state once the drag is over. The panel writes the same
 * variable from its props; a kept width re-renders it with the new value.
 */
function drawPanelWidth(
  frame: HTMLElement | null,
  px: number,
  dragging: boolean,
): void {
  const panel = frame?.querySelector<HTMLElement>(PANEL);
  if (!frame || !panel) return;
  if (dragging) frame.setAttribute("data-resizing", "true");
  else frame.removeAttribute("data-resizing");
  panel.style.setProperty("--inspector-panel-width", `${px}px`);
}

/** The sidebar drag's view (open below its rail threshold) as this panel's width. */
const widthOf = (view: SashView, max: number) =>
  view.open ? clampStoryPanelWidth(view.width, max) : STORY_PANEL_MIN_WIDTH;

export function StoryPanelEdge({
  frame,
  width,
  max,
  onKeep,
}: {
  /** The panel's frame (the story panel's `aside`). */
  frame: RefObject<HTMLElement | null>;
  width: number;
  max: number;
  onKeep: (px: number) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const [live, setLive] = useState<number | null>(null);
  const keysId = useId();
  const value = live ?? width;
  // The drag outlives a render: it reads the latest props through this ref.
  const latest = useRef({ frame, width, max, onKeep });
  latest.current = { frame, width, max, onKeep };
  const [drag] = useState(() => {
    const over = () => {
      setDragging(false);
      setLive(null);
      drawPanelWidth(latest.current.frame.current, latest.current.width, false);
    };
    return createSashDrag({
      onFrame(view) {
        const px = widthOf(view, latest.current.max);
        drawPanelWidth(latest.current.frame.current, px, true);
        setLive(px);
      },
      onRelease(view) {
        latest.current.onKeep(widthOf(view, latest.current.max));
        over();
      },
      onCancel() {
        over();
      },
    });
  });
  // Removed mid-drag (the panel closed, the window became a phone): the drag is over.
  useEffect(() => () => drag.cancel(), [drag]);

  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = storyPanelKey(event.key, { width, max });
    if (
      event.key === "Home" ||
      event.key === "End" ||
      /^Arrow(Left|Right)$/.test(event.key)
    )
      event.preventDefault();
    if (next !== null) onKeep(next);
  };

  return (
    <>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={STORY_PANEL_EDGE_LABELS.resize}
        aria-valuenow={value}
        aria-valuetext={SASH_LABELS.value(value)}
        aria-valuemin={STORY_PANEL_MIN_WIDTH}
        aria-valuemax={max}
        aria-describedby={keysId}
        tabIndex={0}
        data-slot="story-panel-edge"
        data-dragging={dragging || undefined}
        className={cn(
          "absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize touch-none select-none",
          "focus-ring",
          "after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:transition-colors motion-reduce:after:transition-none",
          "hover:after:bg-primary focus-visible:after:bg-primary data-[dragging=true]:after:bg-primary",
        )}
        onKeyDown={keyDown}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          // Mirrored: the drag's "wider" is to the right, this edge's to the left.
          drag.begin(-event.clientX, { width, max });
          setDragging(true);
        }}
        onPointerMove={(event) => drag.move(-event.clientX)}
        onPointerUp={(event) => {
          // Finish first: it forgets the drag, so the capture release below is not a "lost" one.
          drag.finish(-event.clientX);
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={drag.cancel}
        onLostPointerCapture={drag.cancel}
      />
      <span id={keysId} className="sr-only">
        {STORY_PANEL_EDGE_LABELS.keys}
      </span>
    </>
  );
}
