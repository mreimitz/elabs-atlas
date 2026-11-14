import type { StepType } from "../../spec/dialect/types";

/**
 * DG-94 P3 — pure outline geometry of a process step, in node-local px, so a unit test can pin
 * it and the node, the focus ring and the gallery all draw the same line. Every outline is
 * inset by half its own stroke (`insetOf`) so the painted border stays inside `geometry.rect`.
 *
 * Shape per type (never colour alone):
 *   start        pill, normal border        end       pill, heavy border
 *   task         rounded rectangle          subprocess rounded rectangle + ⊞ marker
 *   decision     diamond                    gateway   small diamond + × or + marker
 *   document     sheet with a wavy bottom   data      parallelogram (flowchart input/output;
 *                chosen over a cylinder: it keeps the text box rectangular and reads at 56 px)
 *   event        two concentric circles     annotation open left bracket
 */

/** Stroke width of each step's border; the heavier end border is a second channel. */
export const STEP_STROKE: Record<StepType, number> = {
  start: 1.5,
  end: 4,
  task: 1.5,
  subprocess: 1.5,
  decision: 1.75,
  gateway: 1.75,
  document: 1.5,
  data: 1.5,
  event: 2,
  annotation: 1.75,
};

/** Half the widest stroke, at least 1.5: the path sits this far inside the box edge. */
export const insetOf = (type: StepType): number =>
  Math.max(1.5, STEP_STROKE[type] / 2);

/** Horizontal slant of the `data` parallelogram. */
export const DATA_SLANT = 14;
/** Amplitude of the document's wave: the bottom edge ripples by ±DOC_WAVE around its midline. */
export const DOC_WAVE = 5; // the family reserves a 10 px band (DOC_WAVE_H) at the bottom
export const TASK_RADIUS = 10;
export const BRACKET_DEPTH = 12;
/** Gap between an event's outer and inner circle. */
export const EVENT_RING_GAP = 4;

export interface StepOutline {
  kind: "path" | "ellipse";
  /** SVG path `d` (kind "path"). */
  d?: string;
  /** Ellipse box (kind "ellipse"). */
  cx?: number;
  cy?: number;
  rx?: number;
  ry?: number;
}

const round = (n: number) => Math.round(n * 100) / 100;

function roundedRect(w: number, h: number, r: number, inset: number): string {
  const x0 = inset;
  const y0 = inset;
  const x1 = w - inset;
  const y1 = h - inset;
  const rr = Math.max(0, Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2));
  return (
    `M${round(x0 + rr)} ${y0}H${round(x1 - rr)}A${rr} ${rr} 0 0 1 ${x1} ${round(y0 + rr)}` +
    `V${round(y1 - rr)}A${rr} ${rr} 0 0 1 ${round(x1 - rr)} ${y1}H${round(x0 + rr)}` +
    `A${rr} ${rr} 0 0 1 ${x0} ${round(y1 - rr)}V${round(y0 + rr)}A${rr} ${rr} 0 0 1 ${round(x0 + rr)} ${y0}Z`
  );
}

/** The outline a step's `rect` is filled with. */
export function stepOutline(
  type: StepType,
  width: number,
  height: number,
): StepOutline {
  const inset = insetOf(type);
  const x0 = inset;
  const y0 = inset;
  const x1 = width - inset;
  const y1 = height - inset;
  const cx = width / 2;
  const cy = height / 2;
  switch (type) {
    case "start":
    case "end":
      return {
        kind: "path",
        d: roundedRect(width, height, height / 2, inset),
      };
    case "decision":
    case "gateway":
      return {
        kind: "path",
        d: `M${cx} ${y0}L${x1} ${cy}L${cx} ${y1}L${x0} ${cy}Z`,
      };
    case "document": {
      const base = y1 - DOC_WAVE;
      const w = x1 - x0;
      return {
        kind: "path",
        d:
          `M${x0} ${y0}H${x1}V${round(base)}` +
          `Q${round(x0 + w * 0.75)} ${round(base + DOC_WAVE * 2)} ${round(cx)} ${round(base)}` +
          `T${x0} ${round(base)}Z`,
      };
    }
    case "data": {
      const s = Math.min(DATA_SLANT, width / 3);
      return {
        kind: "path",
        d: `M${x0 + s} ${y0}H${x1}L${x1 - s} ${y1}H${x0}Z`,
      };
    }
    case "event":
      return {
        kind: "ellipse",
        cx,
        cy,
        rx: Math.max(0, (width - inset * 2) / 2),
        ry: Math.max(0, (height - inset * 2) / 2),
      };
    case "annotation":
      return {
        kind: "path",
        d: `M${x0 + BRACKET_DEPTH} ${y0}H${x0}V${y1}H${x0 + BRACKET_DEPTH}`,
      };
    case "task":
    case "subprocess":
      return {
        kind: "path",
        d: roundedRect(width, height, TASK_RADIUS, inset),
      };
  }
}

/** The path of a gateway's marker, centred in the shape: `×` (exclusive) or `+` (parallel). */
export function gatewayMarker(
  kind: "exclusive" | "parallel",
  width: number,
  height: number,
): string {
  const cx = width / 2;
  const cy = height / 2;
  const r = Math.min(width, height) * 0.16;
  return kind === "parallel"
    ? `M${round(cx - r)} ${cy}H${round(cx + r)}M${cx} ${round(cy - r)}V${round(cy + r)}`
    : `M${round(cx - r)} ${round(cy - r)}L${round(cx + r)} ${round(cy + r)}` +
        `M${round(cx + r)} ${round(cy - r)}L${round(cx - r)} ${round(cy + r)}`;
}

/**
 * How a step's text lines align in their box. Inside the shape they centre; an annotation's note
 * starts at its bracket; text placed beside a small shape (right of it, as in a TB flow) starts at
 * the shape, so wrapped lines stay against it instead of drifting; text placed below it (an LR
 * flow) centres under it. `rect` and `box` are in the same coordinates.
 */
export function labelAlign(
  type: StepType,
  rect: { x: number; y: number; width: number; height: number },
  box: { x: number; y: number; width: number; height: number },
): "center" | "start" {
  if (type === "annotation") return "start";
  const besideRight = box.x >= rect.x + rect.width - 1;
  const below = box.y >= rect.y + rect.height - 1;
  return besideRight && !below ? "start" : "center";
}

/** The subprocess ⊞ marker: a 12 px box with a plus, bottom centre (the family reserves 16 px). */
export const SUBPROCESS_MARK = 12;
export function subprocessMarker(width: number, height: number) {
  const size = SUBPROCESS_MARK;
  const x = round((width - size) / 2);
  const y = round(height - size - 5);
  const mid = size / 2;
  return {
    box: { x, y, size },
    d: `M${x + 3} ${y + mid}H${x + size - 3}M${x + mid} ${y + 3}V${y + size - 3}`,
  };
}
