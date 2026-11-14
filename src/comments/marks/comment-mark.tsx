/**
 * DG-207-b — one thread's hand-drawn mark on the canvas: an arrow, a sketched frame or a circle
 * in the author's ink, plus the arrow or leader that ties it to its chip. Drawn into the mark
 * layer's SVG in screen pixels of the canvas, from the target's current geometry and the
 * thread's seeded random source, so it is identical on every render and follows every layout
 * change, pan and zoom. The paths are always generated in the same order (mark, second pass,
 * connector), so focusing a thread adds its second pass without moving any other stroke.
 */
import {
  arrowPath,
  bracketPath,
  catmull,
  circlePath,
  jitter,
  line,
  rectPath,
  strike,
  threadRng,
  type Rng,
} from "./rough";
import { circleRadii, connectorEnd, frameBox } from "./chip-layout";
import { threadInk } from "./ink";
import type { MarkTarget, Point } from "./types";

/** Rest, hovered or focused, or dimmed while another thread is. */
export type MarkState = "rest" | "focused" | "dimmed";

/** Pen at rest 90 %, focused 100 %, dimmed 30 %; resolved pencil 35 % (design update). */
export function markOpacity(state: MarkState, resolved: boolean): number {
  if (state === "dimmed") return 0.3;
  if (resolved) return state === "focused" ? 0.6 : 0.35;
  return state === "focused" ? 1 : 0.9;
}

export interface MarkPaths {
  /** The mark itself (the frame is two passes by design). */
  mark: string[];
  /** The extra pass drawn while the thread is focused. */
  second: string;
  /** From the chip to the target: the arrow itself, or a leader to the frame or circle. */
  connector: string;
  /** DG-208: the mark is a highlighter (wide, translucent strokes under the text's ink). */
  highlighter?: boolean;
  /** DG-209: a suggestion's new words, hand-written above its struck old ones (the baseline). */
  insert?: { x: number; y: number; size: number; text: string };
}

/**
 * DG-208 — a document's marks (the marker prototype's scene 1 and 3): a highlighter stroke
 * along every line of a text range, a pen underline under a short passage, a bracket in the right margin beside a block, a bracket
 * under a chart category's bars. DG-209: an open suggestion's strike through its old words. The leader runs from the text block's right edge (`edge`) to
 * the chip in the margin column.
 */
function documentPaths(
  target: MarkTarget,
  start: Point,
  r: Rng,
): MarkPaths | null {
  const { box } = target;
  const right = box.x + box.width;
  const bottom = box.y + box.height;
  const leader = (x: number, y: number) =>
    line(x, y, start.x, start.y, 3, 1.1, r);
  if (target.kind === "highlight") {
    const lines = target.lines?.length ? target.lines : [box];
    const stroke = (l: (typeof lines)[number], dy = 0) => {
      const y = l.y + l.height * 0.58 + dy;
      return line(
        l.x - 6,
        y,
        l.x + l.width + 8,
        y + (r() - 0.5) * 2,
        6,
        2.5,
        r,
      );
    };
    const mark = lines.map((l) => stroke(l));
    const second = stroke(lines[0]!, 1.5);
    const first = lines[0]!;
    const edge = target.edge ?? first.x + first.width;
    return {
      mark,
      second,
      connector: leader(edge + 10, first.y + first.height * 0.5),
      highlighter: true,
    };
  }
  if (target.kind === "underline") {
    // The prototype's pen under a short sentence: one thin stroke just under each line.
    const lines = target.lines?.length ? target.lines : [box];
    const stroke = (l: (typeof lines)[number], dy = 0) => {
      const y = l.y + l.height + 1 + dy;
      return line(l.x - 2, y, l.x + l.width + 4, y + 1, 5, 1.6, r);
    };
    const first = lines[0]!;
    const edge = target.edge ?? first.x + first.width;
    return {
      mark: lines.map((l) => stroke(l)),
      second: stroke(first, 1.5),
      connector: leader(edge + 10, first.y + first.height),
    };
  }
  if (target.kind === "strike") {
    // The prototype's suggestion: the pen strikes the old words, the new ones written above.
    const lines = target.lines?.length ? target.lines : [box];
    const stroke = (l: (typeof lines)[number], dy = 0) =>
      strike(l.x - 2, l.x + l.width + 2, l.y + l.height * 0.55 + dy, r, 1.2);
    const first = lines[0]!;
    const edge = target.edge ?? first.x + first.width;
    const text = target.thread.replacement ?? "";
    return {
      mark: lines.map((l) => stroke(l)),
      second: stroke(first, 1.5),
      connector: leader(edge + 10, first.y + first.height * 0.5),
      ...(text
        ? {
            insert: {
              x: first.x + 2,
              y: first.y - 1,
              size: Math.max(12, Math.round(first.height * 0.8)),
              text,
            },
          }
        : {}),
    };
  }
  if (target.kind === "bracket") {
    const bx = (target.edge ?? right) + 14;
    const mid = (box.y + bottom) / 2;
    const points = (dx: number): [number, number][] => [
      [bx - 8 + dx, box.y + 4],
      [bx + 2 + dx, box.y + 8],
      [bx + 3 + dx, mid],
      [bx + 2 + dx, bottom - 8],
      [bx - 8 + dx, bottom - 4],
    ];
    return {
      mark: [catmull(jitter(points(0), 1.5, r))],
      second: catmull(jitter(points(2), 1.5, r)),
      connector: leader(bx + 8, mid),
    };
  }
  if (target.kind === "under") {
    return {
      mark: [bracketPath(box.x - 4, right + 4, bottom + 4, r, 1.5)],
      second: bracketPath(box.x - 6, right + 6, bottom + 7, r, 1.5),
      connector: leader(right + 4, bottom - 6),
    };
  }
  return null;
}

/** The paths of one thread's mark, from its target and where its chip's connector starts. */
export function markPaths(target: MarkTarget, start: Point): MarkPaths {
  const r = threadRng(target.thread.id);
  const drawn = documentPaths(target, start, r);
  if (drawn) return drawn;
  const end = connectorEnd(start, target);
  if (target.kind === "frame") {
    const outer = frameBox(target.box);
    const mark = [
      rectPath(outer.x, outer.y, outer.width, outer.height, r, 5),
      rectPath(
        outer.x + 5,
        outer.y + 5,
        Math.max(outer.width - 10, 1),
        Math.max(outer.height - 10, 1),
        r,
        4,
      ),
    ];
    const second = rectPath(
      outer.x - 2,
      outer.y - 2,
      outer.width + 4,
      outer.height + 4,
      r,
      4,
    );
    return {
      mark,
      second,
      connector: line(start.x, start.y, end.x, end.y, 4, 1.5, r),
    };
  }
  if (target.kind === "circle") {
    const { rx, ry } = circleRadii(target.box);
    const cx = target.box.x + target.box.width / 2;
    const cy = target.box.y + target.box.height / 2;
    const mark = [circlePath(cx, cy, rx, ry, r, 1.8)];
    const second = circlePath(cx, cy, rx + 2, ry + 2, r, 1.8);
    return {
      mark,
      second,
      connector: line(start.x, start.y, end.x, end.y, 4, 1.5, r),
    };
  }
  // The arrow is both mark and connector: it runs from the chip to just short of the target.
  const mark = [arrowPath(start.x, start.y, end.x, end.y, 0.12, r, 2)];
  const second = arrowPath(start.x + 1, start.y + 1, end.x, end.y, 0.14, r, 2);
  return { mark, second, connector: "" };
}

const PEN = 3.2;
const PEN2 = 2.2;
/** DG-208: the highlighter's width and its opacity over the text (the prototype's `.hl`). */
const HIGHLIGHTER = 22;
const HIGHLIGHTER_OPACITY = 0.55;

/**
 * A mark's strokes, with a wider transparent stroke beneath to click and hover it; `alone`
 * (no chip beside it) leaves out the connector.
 */
export function CommentMark({
  target,
  start,
  alone = false,
  state,
  onOpen,
  onFocus,
}: {
  target: MarkTarget;
  start: Point;
  alone?: boolean;
  state: MarkState;
  onOpen(threadId: string): void;
  onFocus(threadId: string | null): void;
}) {
  const { thread } = target;
  const resolved = thread.status === "resolved";
  const ink = threadInk(thread);
  const drawn = markPaths(target, start);
  const paths = alone ? { ...drawn, connector: "" } : drawn;
  const opacity = markOpacity(state, resolved);
  const all = [...paths.mark, paths.connector].filter(Boolean);
  return (
    <g
      data-thread={thread.id}
      data-comment-mark=""
      data-mark-kind={target.kind}
      data-mark-state={state}
      data-resolved={resolved || undefined}
      stroke={ink}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      opacity={opacity}
      className="motion-safe:transition-opacity motion-safe:duration-150"
    >
      {all.map((d, index) => (
        <path
          key={`hit-${index}`}
          d={d}
          strokeWidth={14}
          strokeOpacity={0}
          pointerEvents="stroke"
          className="cursor-pointer"
          onClick={() => onOpen(thread.id)}
          onPointerEnter={() => onFocus(thread.id)}
          onPointerLeave={() => onFocus(null)}
        />
      ))}
      {paths.mark.map((d, index) =>
        paths.highlighter ? (
          // Multiplied over the page in light, screened in dark: the text stays crisp.
          <path
            key={`mark-${index}`}
            d={d}
            strokeWidth={HIGHLIGHTER}
            strokeOpacity={HIGHLIGHTER_OPACITY}
            pointerEvents="none"
            className="mix-blend-multiply dark:mix-blend-screen"
          />
        ) : (
          <path
            key={`mark-${index}`}
            d={d}
            strokeWidth={index === 0 ? PEN : PEN2}
            strokeOpacity={index === 0 ? 1 : 0.7}
            pointerEvents="none"
          />
        ),
      )}
      {paths.insert ? (
        <text
          data-mark-insert=""
          x={paths.insert.x}
          y={paths.insert.y}
          fontSize={paths.insert.size}
          fill={ink}
          stroke="none"
          pointerEvents="all"
          className="cursor-pointer font-display italic"
          onClick={() => onOpen(thread.id)}
          onPointerEnter={() => onFocus(thread.id)}
          onPointerLeave={() => onFocus(null)}
        >
          {paths.insert.text}
        </text>
      ) : null}
      {paths.connector ? (
        <path
          d={paths.connector}
          strokeWidth={PEN2}
          strokeOpacity={0.7}
          pointerEvents="none"
        />
      ) : null}
      {state === "focused" ? (
        <path
          data-mark-pass="second"
          d={paths.second}
          strokeWidth={paths.highlighter ? HIGHLIGHTER : PEN2}
          strokeOpacity={paths.highlighter ? HIGHLIGHTER_OPACITY : undefined}
          pointerEvents="none"
          className={
            paths.highlighter
              ? "mix-blend-multiply dark:mix-blend-screen"
              : undefined
          }
        />
      ) : null}
    </g>
  );
}
