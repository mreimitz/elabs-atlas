import type { MessageKind } from "../spec/dialect/types";
import type { SeqPoint } from "../spec/flow-spec/sequence";
import { SECURE_WORDS } from "./edge-style";
import type { FlowSecure } from "./data-flow-edge-data";

/**
 * DG-92 S3 — pure kind → look maps for `MessageEdge`, React-free so a unit test can pin them.
 * UML's own channels carry the kind (never colour): the head is `filled` or `open`, the line
 * `solid` or `dashed`.
 *
 * - `sync`    solid line, filled head
 * - `async`   solid line, open head
 * - `return`  dashed line, open head
 * - `create`  dashed line, open head, and a «create» cue under the line
 * - `destroy` solid line, filled head
 * - `self`    solid loop, filled head
 */
export type MessageHead = "filled" | "open";

export interface MessageLook {
  head: MessageHead;
  /** SVG dash pattern; `undefined` is a solid line. Same pattern as an architecture `dashed` flow. */
  dash: string | undefined;
  /** A small word drawn under the line (`create`). */
  cue?: string;
}

export const MESSAGE_LOOK: Record<MessageKind, MessageLook> = {
  sync: { head: "filled", dash: undefined },
  async: { head: "open", dash: undefined },
  return: { head: "open", dash: "6 4" },
  create: { head: "open", dash: "6 4", cue: "«create»" },
  destroy: { head: "filled", dash: undefined },
  self: { head: "filled", dash: undefined },
};

/** Arrowhead length and half-width, in flow px (the architecture marker is 8 px tall). */
export const HEAD_LENGTH = 10;
export const HEAD_HALF_WIDTH = 4.5;

/**
 * The arrowhead's three vertices: the tip on the last point, the two barbs back along the
 * last segment. `undefined` for a degenerate (zero-length) last segment.
 */
export function arrowHead(
  points: readonly SeqPoint[],
  length = HEAD_LENGTH,
  halfWidth = HEAD_HALF_WIDTH,
): [SeqPoint, SeqPoint, SeqPoint] | undefined {
  if (points.length < 2) return undefined;
  const tip = points[points.length - 1]!;
  const prev = points[points.length - 2]!;
  const dx = tip.x - prev.x;
  const dy = tip.y - prev.y;
  const size = Math.hypot(dx, dy);
  if (size === 0) return undefined;
  const ux = dx / size;
  const uy = dy / size;
  const baseX = tip.x - ux * length;
  const baseY = tip.y - uy * length;
  return [
    { x: baseX - uy * halfWidth, y: baseY + ux * halfWidth },
    tip,
    { x: baseX + uy * halfWidth, y: baseY - ux * halfWidth },
  ];
}

/** A polyline as an SVG path with sharp corners (UML lines are not rounded). */
export function polylinePath(points: readonly SeqPoint[]): string {
  return points
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x} ${point.y}`)
    .join(" ");
}

/**
 * The message edge's accessible name, for the edge object's `ariaLabel`:
 * "client to server: ClientHello, sync" — endpoints, text, kind, then the chips as words.
 */
export function messageAriaLabel(
  source: string,
  target: string,
  data: {
    kind: MessageKind;
    label?: string;
    protocol?: string;
    security?: FlowSecure;
    step?: number;
    index?: number;
  },
): string {
  const detail = [
    data.label,
    data.kind,
    data.protocol,
    data.security && data.security !== "none"
      ? `secured by ${SECURE_WORDS[data.security]}`
      : undefined,
    data.step !== undefined ? `walkthrough step ${data.step}` : undefined,
  ];
  return `${source} to ${target}: ${detail.filter(Boolean).join(", ")}`;
}
