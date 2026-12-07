/**
 * DG-207-b — the comment marks of one canvas: an SVG of hand-drawn marks and the chips in the
 * gutters around the drawing, in screen pixels over the canvas. Mounted inside the canvas's
 * React Flow provider, in its lens chrome (technical: `canvas-overlays.tsx`; visual:
 * `visual-canvas-pane.tsx`), so the lens that is not shown hides its layer with its chrome and
 * both lenses draw the same threads from the same `CommentMarksContext`. Draws nothing when
 * the toggle is off, without a comment host, or with nothing to draw. Left out of exported
 * pictures, as every interactive overlay is.
 */
import { useStore, type ReactFlowState } from "@xyflow/react"; // P4: not re-exported by flow
import { useMemo, type CSSProperties } from "react";
import { CommentChip, CommentCluster } from "./comment-chip";
import { CommentMark, type MarkState } from "./comment-mark";
import { connectorStart, layoutChips, type ChipPlacement } from "./chip-layout";
import { useCommentMarks } from "./context";
import { useAnchorGeometry, type ElementResolver } from "./use-anchor-geometry";
import type { Box, CommentMarksValue, MarkTarget, MarkThread } from "./types";

const selectSize = (s: ReactFlowState) => `${s.width}x${s.height}`;

export function CommentMarkLayer({ resolve }: { resolve?: ElementResolver }) {
  const marks = useCommentMarks();
  if (!marks.visible || marks.threads.length === 0) return null;
  return <MarkLayer marks={marks} resolve={resolve} />;
}

function MarkLayer({
  marks,
  resolve,
}: {
  marks: CommentMarksValue;
  resolve?: ElementResolver;
}) {
  const size = useStore(selectSize);
  const { targets, sheet } = useAnchorGeometry(marks.threads, resolve);
  const canvas = useMemo(() => {
    const [width, height] = size.split("x").map(Number);
    return { width: width!, height: height! };
  }, [size]);
  return (
    <MarkOverlay
      marks={marks}
      targets={targets}
      sheet={sheet}
      canvas={canvas}
    />
  );
}

/**
 * DG-218: the marks and chips of resolved targets, in screen pixels of a surface `canvas`
 * wide and high, chips in the gutters around `sheet` (the drawing, or an Image asset's
 * picture). The canvas's layer above resolves its targets through React Flow; a picture
 * resolves its own (`image-anchor.ts`).
 *
 * DG-208: a document lays its chips out in the right margin (`layout`, from
 * `layoutMarginChips`) and gives the layer its own place in the scrolled page (`style`: the
 * whole scrolled height, not the visible part `inset-0` would cover). A pane too narrow for a
 * chip beside the text keeps its marks: a target with no chip is drawn alone, without a connector.
 */
export function MarkOverlay({
  marks,
  targets,
  sheet,
  canvas,
  layout,
  style,
}: {
  marks: CommentMarksValue;
  targets: readonly MarkTarget[];
  sheet: Box | null;
  canvas: { width: number; height: number };
  layout?: (targets: readonly MarkTarget[]) => ChipPlacement[];
  style?: CSSProperties;
}) {
  const { onFocus, onOpen, onOpenMany } = marks;
  // A focused thread that is not drawn here (hidden by the filter, on another story step) dims
  // nothing: the others would fade with no mark raised among them.
  const focusedThreadId = targets.some(
    (target) => target.thread.id === marks.focusedThreadId,
  )
    ? marks.focusedThreadId
    : null;
  const placements = useMemo(
    () => (layout ? layout(targets) : layoutChips(targets, sheet, canvas)),
    [targets, sheet, canvas, layout],
  );
  const alone = useMemo(() => {
    const placed = new Set(
      placements.flatMap((p) => p.targets.map((target) => target.thread.id)),
    );
    return targets.filter((target) => !placed.has(target.thread.id));
  }, [placements, targets]);
  if (placements.length === 0 && alone.length === 0) return null;
  const now = Date.now();
  const stateOf = (thread: MarkThread): MarkState =>
    focusedThreadId === null
      ? "rest"
      : focusedThreadId === thread.id
        ? "focused"
        : "dimmed";
  const isFocused = (ids: readonly MarkThread[]) =>
    ids.some((thread) => thread.id === focusedThreadId);
  return (
    <div
      data-slot="comment-marks"
      data-diagram-export="exclude"
      className={
        style
          ? "pointer-events-none absolute top-0 left-0 overflow-hidden"
          : "pointer-events-none absolute inset-0 overflow-hidden"
      }
      style={style}
    >
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 size-full overflow-visible"
      >
        {placements.flatMap((placement) =>
          placement.targets.map((target) => (
            <CommentMark
              key={target.thread.id}
              target={target}
              start={connectorStart(placement)}
              state={stateOf(target.thread)}
              onOpen={onOpen}
              onFocus={onFocus}
            />
          )),
        )}
        {alone.map((target) => (
          <CommentMark
            key={target.thread.id}
            target={target}
            start={aloneStart(target)}
            alone
            state={stateOf(target.thread)}
            onOpen={onOpen}
            onFocus={onFocus}
          />
        ))}
      </svg>
      {placements.map((placement) => {
        const threadsHere = placement.targets.map((target) => target.thread);
        return placement.cluster ? (
          <CommentCluster
            key={threadsHere.map((thread) => thread.id).join(" ")}
            threads={threadsHere}
            x={placement.x}
            y={placement.y}
            width={placement.width}
            height={placement.height}
            focused={isFocused(threadsHere)}
            onOpenMany={onOpenMany}
            onFocus={onFocus}
          />
        ) : (
          <CommentChip
            key={threadsHere[0]!.id}
            thread={threadsHere[0]!}
            x={placement.x}
            y={placement.y}
            width={placement.width}
            height={placement.height}
            focused={isFocused(threadsHere)}
            now={now}
            onOpen={onOpen}
            onFocus={onFocus}
          />
        );
      })}
    </div>
  );
}

/** Where an arrow with no chip starts: above and right of its target, pointing at it. */
function aloneStart(target: MarkTarget) {
  return { x: target.box.x + target.box.width + 24, y: target.box.y - 24 };
}
