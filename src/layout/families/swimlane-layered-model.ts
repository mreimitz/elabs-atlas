/**
 * DG-94 P2 — constants, text measurement and shape sizing of the `swimlane-layered` family
 * (src/layout/families/swimlane-layered.ts). Pure, React-free and deterministic. Every number is
 * a CSS pixel at zoom 1; every size is a whole, even number of pixels so a shape's centre (where
 * a diamond's vertices and a side's midpoint sit) is a whole pixel too.
 *
 * Text is measured and wrapped here, once: in the browser through the shared offscreen probe
 * (`probeProcMeasure`), in Node and wherever there is no DOM through a per-character estimate
 * (`estimateProcMeasure`). Renderers draw the resulting `ProcTextBlock` lines exactly as given, at
 * the role's font (`PROC_TEXT`); they never re-wrap.
 */
import type {
  ProcLayoutDirection,
  ProcPoint,
  ProcRect,
  ProcTextBlock,
  ProcessLayout,
} from "../../spec/flow-spec/process-layout";
import type { ProcStepData } from "../../spec/flow-spec/process";
import { measureProbe } from "../measure-probe";
import {
  estimateTextWidth,
  greedyWrap,
  probeTextMeasure,
} from "../text-measure";

// Re-exported so the family's modules import one place; the contract file owns the types.
export type { ProcLayoutDirection, ProcRect, ProcTextBlock };

// ── Fonts ────────────────────────────────────────────────────────────────────────────

/** What a piece of process text is set in. */
export type ProcTextRole = "step" | "header" | "label" | "note";

/**
 * The font of each text role, at the default density (components-tokens: `text-body` 14/20 px,
 * `text-caption` 13/18 px). A renderer sets the same role utility (`PROC_TEXT_CLASS`) so what is
 * drawn is what the probe measured, whatever the density; `fontSize` / `lineHeight` on a block
 * are these default-density values (the estimate and the geometry use them):
 * - `step`: the title inside (or beside) a shape, body size, medium weight so it reads on any fill.
 * - `header`: lane and phase titles, body size, semibold so a band reads as a heading.
 * - `label`: a branch label at its origin (Yes / No, `[condition]`), caption size, medium.
 * - `note`: annotation text, caption size, regular weight.
 */
export const PROC_TEXT = {
  step: { fontSize: 14, lineHeight: 20, fontWeight: 500 },
  header: { fontSize: 14, lineHeight: 20, fontWeight: 600 },
  label: { fontSize: 13, lineHeight: 18, fontWeight: 500 },
  note: { fontSize: 13, lineHeight: 18, fontWeight: 400 },
} as const satisfies Record<
  ProcTextRole,
  { fontSize: number; lineHeight: number; fontWeight: number }
>;

// ── Metrics ──────────────────────────────────────────────────────────────────────────

export const PROC_METRICS = {
  // Shapes — task, subprocess, document, data: text wraps at TASK_TEXT_MAX (about 24
  // characters, two or three words a line), padded so the text never touches the outline.
  TASK_TEXT_MAX: 168,
  TASK_PAD_X: 14,
  TASK_PAD_Y: 10,
  /** Smallest task: one short word still gives a box that reads as a step, not a chip. */
  TASK_MIN_W: 128,
  TASK_MIN_H: 44,
  /** Room below a subprocess's text for the collapsed-subprocess marker (a 12 px square). */
  SUBPROCESS_MARKER_H: 16,
  /** Height of a document's wavy bottom edge, kept clear of text. */
  DOC_WAVE_H: 10,
  /** Extra horizontal room on each side of a data shape (the parallelogram skew or cylinder curve). */
  DATA_SKEW: 14,
  /** Extra vertical room at the top and bottom of a data shape (a cylinder's caps). */
  DATA_CAP: 6,
  // Terminal pill (start, end): the ends are half circles, so the side padding is larger.
  TERMINAL_TEXT_MAX: 160,
  TERMINAL_PAD_X: 20,
  TERMINAL_PAD_Y: 9,
  TERMINAL_MIN_W: 104,
  TERMINAL_MIN_H: 36,
  /** A terminal without text (an untitled start or end): a small pill. */
  TERMINAL_BARE_W: 64,
  TERMINAL_BARE_H: 32,
  // Decision diamond: the wrapped text (plus DECISION_PAD around it) must fit INSIDE the diamond,
  // i.e. textW / W + textH / H <= 1 (a centred box in a rhombus). Narrow wrap keeps it compact.
  DECISION_TEXT_MAX: 112,
  DECISION_PAD: 6,
  DECISION_MIN_W: 112,
  DECISION_MIN_H: 64,
  /**
   * A diamond is as short along the flow as its text allows while its extent across the flow
   * stays within this (or within twice the text's extent across, the smallest diamond, when that
   * is larger): flow down (TB), up to DECISION_FLAT_W wide; flow right (LR), up to
   * DECISION_TALL_H tall.
   */
  DECISION_FLAT_W: 220,
  DECISION_TALL_H: 96,
  /** Gateway: the small diamond; its text, if any, sits beside it (placed by the family). */
  GATEWAY_SIZE: 40,
  /** Event circle diameter; its text sits beside it. */
  EVENT_SIZE: 36,
  /** Text beside a small shape (gateway, event) wraps here. */
  OUTSIDE_TEXT_MAX: 128,
  /**
   * When the flow runs right (LR) a step's width is its extent along the flow, so task, terminal,
   * annotation and beside texts wrap here instead (at most): narrower, taller steps keep the
   * drawing short along the flow.
   */
  FLOW_RIGHT_TEXT_MAX: 112,
  /** Gap between a small shape and its text. */
  OUTSIDE_GAP: 6,
  // Annotation: a bracket on its left side and free text; it sits beside its target.
  ANNOTATION_TEXT_MAX: 160,
  ANNOTATION_PAD_X: 10,
  ANNOTATION_PAD_Y: 6,
  ANNOTATION_MIN_W: 80,
  ANNOTATION_MIN_H: 32,
  /** Icon box inside a task-like shape or a lane header, and its gap to the text. */
  ICON_SIZE: 16,
  ICON_GAP: 6,
  // Branch labels at the edge origin.
  /** A branch label wraps here (a condition is usually short). */
  EDGE_LABEL_MAX: 132,
  /** Clear space between a branch label and the line it labels. */
  LABEL_GAP: 4,
  /**
   * Routing clearance: a route keeps this far from every shape it is not attached to, and its
   * first segment is at least ESCAPE long (a side stub reads as one).
   */
  CLEAR: 8,
  ESCAPE: 14,
  /**
   * The last segment, where the arrowhead sits, is at least this long wherever there is room: an
   * arrowhead (10) plus a renderer's corner radius (8) plus a margin. ESCAPE is the floor when an
   * obstacle leaves less room.
   */
  END_ESCAPE: 24,
  /**
   * What arriving by an end's shorter escape (`RouteEnd.minEscape`, a final segment under
   * END_ESCAPE) costs over arriving by its full one: more than any detour or the penalties for
   * running along drawn routes (at 48, the cost of a bend, overlap penalties alone made routes
   * hug the shape), so a route takes it only where the full escape cannot be reached. A search
   * that runs out of budget never returns a route by it (a `route` call falls back on one only
   * when an earlier attempt of the call finished with it). Never part of a route's reported cost.
   */
  SHORT_END_COST: 1000,
  /** Routes and labels keep at least this far from a band rule (lane, phase, header edge). */
  RULE_GAP: 16,
  // Grid.
  /** Clear space between two footprints (shape plus reserved label room) in one lane and layer. */
  ITEM_GAP: 32,
  /**
   * Smallest gap between two layers (ESCAPE + END_ESCAPE); it holds the horizontal (TB) routing
   * tracks. Its routing line sits END_ESCAPE above the lower layer, so a final segment coming down
   * from it is a full one, and ESCAPE below the upper layer; more tracks widen the gap upwards.
   */
  CHANNEL_MIN: 38,
  /** Distance between two parallel routing tracks in one channel or gutter. */
  TRACK: 10,
  /**
   * Gutter inside each side of a lane: routes run here past whole layers, on a line RULE_GAP from
   * the lane rule and CLEAR plus 8 from the footprints.
   */
  LANE_PAD: 32,
  /** Smallest lane content width across the flow (an empty lane still reads as a lane). */
  LANE_MIN: 140,
  /**
   * Clear space along the flow inside the first band before its first layer: a routing line
   * RULE_GAP from the band rule, then END_ESCAPE to the layer, so a route can come off that line
   * into a step with a full-length final segment. After its last layer a band keeps RULE_GAP plus
   * ESCAPE (`BAND_TRAIL`); a later band has no line of its own before its first layer and uses
   * the previous band's last line across the rule (`BAND_LEAD`).
   */
  BAND_PAD: 40,
  /**
   * Clear space after a band's last layer: ESCAPE to its routing line (nothing comes up into a
   * step from it), then RULE_GAP to the band rule.
   */
  BAND_TRAIL: 30,
  /**
   * Clear space before the first layer of a band that follows another: routes come off the
   * previous band's last line, RULE_GAP beyond the rule, so a final segment is RULE_GAP + BAND_LEAD
   * long (more than END_ESCAPE), and a shape keeps RULE_GAP from the rule.
   */
  BAND_LEAD: 16,
  // Headers.
  HEADER_PAD_X: 12,
  HEADER_PAD_Y: 10,
  /** A header strip across a band (TB lane, LR phase) is at least this thick. */
  HEADER_MIN_H: 40,
  /** A title across a band wraps at most here, however wide the band. */
  HEADER_TITLE_MAX: 200,
  /** A header strip beside a band (LR lane, TB phase): its title wraps here. */
  SIDE_TITLE_MAX: 120,
  /** A header strip beside a band is at least this wide. */
  SIDE_HEADER_MIN_W: 72,
  /**
   * Smallest flow-axis extent of a phase without steps: its routing line RULE_GAP from each rule
   * (more tracks widen it), or its header's need when that is larger.
   */
  EMPTY_PHASE: 56,
  /**
   * A self loop leaves its shape and comes back this far out (its last segment, where the
   * arrowhead sits, is END_ESCAPE long); nested loops add TRACK each.
   */
  LOOP_OUT: 24,
  // Router costs (dimensionless, px-equivalent).
  /** One bend costs as much as this many pixels of length. */
  BEND_COST: 48,
  /**
   * A forward edge never runs against the flow when it can avoid it (a hard rule in the search);
   * only when a manual position leaves no other way does it pay this factor per pixel instead.
   */
  AGAINST_FLOW: 6,
  /**
   * Crossing a route already drawn (not of the same merge or fork) costs about three bends: a
   * detour of up to ~160 px is preferred to a crossing.
   */
  CROSS_COST: 160,
  /**
   * Running on the same line as a route already drawn costs this per pixel (on top of the
   * length); nudging then spreads the two a track apart.
   */
  OVERLAP: 2,
  /**
   * Running closer than a track beside a route already drawn costs this per pixel: nothing can
   * spread those apart afterwards, and two lines that close read as one.
   */
  NEAR_PARALLEL: 6,
  /** Length on a line hugging a shape costs this factor (prefers channel and gutter lines). */
  TIGHT_LINE: 1.25,
  /** Length on a line closer than RULE_GAP to a band rule costs this factor. */
  NEAR_RULE: 2,
  /**
   * The most grid states one route search may expand before it gives up and the edge takes its
   * deterministic fallback route: a work budget, never a wall-clock one, so a pathological
   * drawing costs bounded time and lays out identically every time.
   */
  WORK_BUDGET: 40000,
  /**
   * The share of that budget the first search spends with the crossing and overlap costs on.
   * Those costs make the distance estimate loose, so a long edge could explore wide plateaus;
   * past this share the search continues on geometry alone (length and bends), where the
   * estimate is tight and a route is found almost directly.
   */
  PENALTY_BUDGET: 2000,
  /**
   * The process family's penalised attempt is a weighted A* once routes are drawn
   * (`RouterOptions.greed`; the shared router's default stays 1): its estimate counts this many
   * times, so it reaches a route at most this factor costlier than the cheapest, with far fewer
   * expansions.
   */
  PENALTY_GREED: 1.2,
} as const;
const K = PROC_METRICS;

// ── Text measurement ─────────────────────────────────────────────────────────────────

/** Width in px of `text` on one line, set in `role`. */
export type ProcTextMeasure = (role: ProcTextRole, text: string) => number;

/**
 * Deterministic per-character estimate (src/layout/text-measure.ts): about 0.53 em per average
 * glyph at medium weight (0.5 em regular), scaled to each role's font size.
 */
export const estimateProcMeasure: ProcTextMeasure = (role, text) => {
  const font = PROC_TEXT[role];
  return estimateTextWidth(
    text,
    font.fontSize * (font.fontWeight >= 500 ? 0.53 : 0.5),
  );
};

/** The type-role utilities of each text role; renderers draw text with the same classes. */
export const PROC_TEXT_CLASS: Record<ProcTextRole, string> = {
  step: "text-body font-medium",
  header: "text-body font-semibold",
  label: "text-caption font-medium",
  note: "text-caption",
};

/** The browser's own metrics through the shared probe; the estimate where there is no DOM. */
export function probeProcMeasure(
  probe: typeof measureProbe = measureProbe,
): ProcTextMeasure {
  return probeTextMeasure<ProcTextRole>(
    probe,
    "proc",
    (role) => `whitespace-pre ${PROC_TEXT_CLASS[role]}`,
    estimateProcMeasure,
  );
}

/** Wrapped text before it is placed: its lines and their extent. */
export interface WrappedText {
  lines: string[];
  width: number;
  height: number;
  role: ProcTextRole;
}

/** Greedy word wrap at `max`; a word longer than `max` keeps a line of its own; no empty lines. */
export function wrapProcText(
  text: string,
  max: number,
  role: ProcTextRole,
  measure: ProcTextMeasure,
): WrappedText {
  const wrapped = greedyWrap(text, max, (line) => measure(role, line));
  const lines: string[] = [];
  let width = 0;
  wrapped.lines.forEach((line, k) => {
    if (!line) return;
    lines.push(line);
    width = Math.max(width, wrapped.widths[k]!);
  });
  return {
    lines,
    width: Math.ceil(width),
    height: lines.length * PROC_TEXT[role].lineHeight,
    role,
  };
}

/** A wrapped text placed with its top-left at (x, y). */
export function textBlock(
  text: WrappedText,
  x: number,
  y: number,
): ProcTextBlock {
  const font = PROC_TEXT[text.role];
  return {
    lines: [...text.lines],
    box: { x, y, width: text.width, height: text.height },
    fontSize: font.fontSize,
    lineHeight: font.lineHeight,
  };
}

/** Round up to an even whole number, so a centre is a whole pixel. */
export const even = (value: number) => {
  const up = Math.ceil(value - 1e-9);
  return up % 2 === 0 ? up : up + 1;
};

// ── Shapes ───────────────────────────────────────────────────────────────────────────

/** Where a step's text sits relative to its shape. */
export type TextPlacement = "inside" | "beside" | "none";

/**
 * A step's shape in screen terms (width, height), its wrapped text and where that text sits.
 * `textOffset` places the text block inside the shape (from the shape's top-left); `icon` the
 * icon box. A text `beside` is placed by the family (swimlane-layered-place.ts), never inside.
 */
export interface StepShape {
  width: number;
  height: number;
  text?: WrappedText;
  placement: TextPlacement;
  textOffset?: { x: number; y: number };
  icon?: { x: number; y: number };
  /** DG-116: a subprocess's frame (another kind's diagram), from the shape's top-left. */
  frame?: { x: number; y: number; width: number; height: number };
}

/** Shapes that show a step icon inside, left of the text. */
const ICON_SHAPES = new Set(["task", "subprocess", "document", "data"]);

/**
 * The shape of a step from its `stepType` and title (see PROC_METRICS for every constant):
 * terminal pill (start, end), rounded task, subprocess frame, document, data, decision diamond
 * sized so the wrapped title fits inside it, small gateway diamond and event circle with their
 * text beside, annotation bracket. `direction` (TB unless given) is the flow's: with LR, texts
 * wrap at most at FLOW_RIGHT_TEXT_MAX and a diamond is as narrow as its text allows; with TB, a
 * diamond is as short as its text allows.
 */
export function stepShape(
  data: Pick<ProcStepData, "stepType" | "title" | "icon" | "frame">,
  measure: ProcTextMeasure,
  direction: ProcLayoutDirection = "TB",
): StepShape {
  const shape = bareStepShape(data, measure, direction);
  const frame = data.stepType === "subprocess" ? data.frame : undefined;
  if (!frame) return shape;
  // DG-116: the title row on top, the frame below it, the subprocess marker at the bottom.
  const top = K.TASK_PAD_Y;
  const contentH = Math.max(
    shape.text?.height ?? 0,
    shape.icon ? K.ICON_SIZE : 0,
  );
  const width = even(
    Math.max(shape.width, Math.ceil(frame.width) + 2 * K.TASK_PAD_X),
  );
  const frameY = top + contentH + K.TASK_PAD_Y;
  const height = even(
    frameY + Math.ceil(frame.height) + K.TASK_PAD_Y + K.SUBPROCESS_MARKER_H,
  );
  const shift = Math.floor((width - shape.width) / 2);
  return {
    ...shape,
    width,
    height,
    ...(shape.textOffset
      ? { textOffset: { x: shape.textOffset.x + shift, y: top } }
      : {}),
    ...(shape.icon
      ? {
          icon: {
            x: shape.icon.x + shift,
            y: top + Math.floor((contentH - K.ICON_SIZE) / 2),
          },
        }
      : {}),
    frame: {
      x: Math.floor((width - frame.width) / 2),
      y: frameY,
      width: frame.width,
      height: frame.height,
    },
  };
}

function bareStepShape(
  data: Pick<ProcStepData, "stepType" | "title" | "icon">,
  measure: ProcTextMeasure,
  direction: ProcLayoutDirection,
): StepShape {
  const title = data.title?.trim() ? data.title : undefined;
  const LR = direction === "LR";
  const wrapAt = (max: number) =>
    LR ? Math.min(max, K.FLOW_RIGHT_TEXT_MAX) : max;
  switch (data.stepType) {
    case "start":
    case "end": {
      if (!title)
        return {
          width: K.TERMINAL_BARE_W,
          height: K.TERMINAL_BARE_H,
          placement: "none",
        };
      const text = wrapProcText(
        title,
        wrapAt(K.TERMINAL_TEXT_MAX),
        "step",
        measure,
      );
      const width = even(
        Math.max(K.TERMINAL_MIN_W, text.width + 2 * K.TERMINAL_PAD_X),
      );
      const height = even(
        Math.max(K.TERMINAL_MIN_H, text.height + 2 * K.TERMINAL_PAD_Y),
      );
      return centred(width, height, text);
    }
    case "decision": {
      const text = title
        ? wrapProcText(title, K.DECISION_TEXT_MAX, "step", measure)
        : undefined;
      const tw = (text?.width ?? 0) + 2 * K.DECISION_PAD;
      const th = (text?.height ?? 0) + 2 * K.DECISION_PAD;
      // A centred tw × th box fits a W × H rhombus when tw/W + th/H <= 1; the smallest such
      // rhombus is 2tw × 2th. The extent across the flow is fixed first (the larger of its cap
      // and that smallest one's), then the extent along it is the smallest that fits.
      let width: number;
      let height: number;
      if (LR) {
        height = even(Math.max(K.DECISION_MIN_H, K.DECISION_TALL_H, th * 2));
        width = even(Math.max(K.DECISION_MIN_W, tw / (1 - th / height)));
      } else {
        const across = Math.max(K.DECISION_FLAT_W, tw * 2);
        height = even(Math.max(K.DECISION_MIN_H, th / (1 - tw / across)));
        width = even(Math.max(K.DECISION_MIN_W, tw / (1 - th / height)));
      }
      return text
        ? centred(width, height, text)
        : { width, height, placement: "none" };
    }
    case "gateway":
      return {
        width: K.GATEWAY_SIZE,
        height: K.GATEWAY_SIZE,
        placement: title ? "beside" : "none",
        ...(title
          ? {
              text: wrapProcText(
                title,
                wrapAt(K.OUTSIDE_TEXT_MAX),
                "step",
                measure,
              ),
            }
          : {}),
      };
    case "event":
      return {
        width: K.EVENT_SIZE,
        height: K.EVENT_SIZE,
        placement: title ? "beside" : "none",
        ...(title
          ? {
              text: wrapProcText(
                title,
                wrapAt(K.OUTSIDE_TEXT_MAX),
                "step",
                measure,
              ),
            }
          : {}),
      };
    case "annotation": {
      const text = wrapProcText(
        title ?? "",
        wrapAt(K.ANNOTATION_TEXT_MAX),
        "note",
        measure,
      );
      const width = even(
        Math.max(K.ANNOTATION_MIN_W, text.width + 2 * K.ANNOTATION_PAD_X),
      );
      const height = even(
        Math.max(K.ANNOTATION_MIN_H, text.height + 2 * K.ANNOTATION_PAD_Y),
      );
      return {
        width,
        height,
        text,
        placement: text.lines.length ? "inside" : "none",
        textOffset: {
          x: K.ANNOTATION_PAD_X,
          y: Math.floor((height - text.height) / 2),
        },
      };
    }
    default: {
      // task, subprocess, document, data
      const type = data.stepType;
      const icon = data.icon && ICON_SHAPES.has(type);
      const iconW = icon ? K.ICON_SIZE + K.ICON_GAP : 0;
      const text = title
        ? wrapProcText(title, wrapAt(K.TASK_TEXT_MAX), "step", measure)
        : undefined;
      const padX = K.TASK_PAD_X + (type === "data" ? K.DATA_SKEW : 0);
      const top = K.TASK_PAD_Y + (type === "data" ? K.DATA_CAP : 0);
      const bottom =
        K.TASK_PAD_Y +
        (type === "data" ? K.DATA_CAP : 0) +
        (type === "document" ? K.DOC_WAVE_H : 0) +
        (type === "subprocess" ? K.SUBPROCESS_MARKER_H : 0);
      const contentW = (text?.width ?? 0) + iconW;
      const contentH = Math.max(text?.height ?? 0, icon ? K.ICON_SIZE : 0);
      const width = even(Math.max(K.TASK_MIN_W, contentW + 2 * padX));
      const height = even(Math.max(K.TASK_MIN_H, contentH + top + bottom));
      // Content centred horizontally; vertically centred in the band above the markers.
      const left = Math.floor((width - contentW) / 2);
      const band = height - top - bottom;
      const textY = top + Math.floor((band - (text?.height ?? 0)) / 2);
      return {
        width,
        height,
        placement: text ? "inside" : "none",
        ...(text ? { text, textOffset: { x: left + iconW, y: textY } } : {}),
        ...(icon
          ? {
              icon: {
                x: left,
                y: top + Math.floor((band - K.ICON_SIZE) / 2),
              },
            }
          : {}),
      };
    }
  }
}

function centred(width: number, height: number, text: WrappedText): StepShape {
  return {
    width,
    height,
    text,
    placement: "inside",
    textOffset: {
      x: Math.floor((width - text.width) / 2),
      y: Math.floor((height - text.height) / 2),
    },
  };
}

/** The text of a branch: its label, else `[condition]`, else none. */
export function branchText(data: {
  label?: string;
  condition?: string;
}): string | undefined {
  if (data.label?.trim()) return data.label;
  if (data.condition?.trim()) return `[${data.condition}]`;
  return undefined;
}

// ── Geometry helpers ─────────────────────────────────────────────────────────────────

export const rectsOverlap = (a: ProcRect, b: ProcRect, slack = 0) =>
  a.x < b.x + b.width - slack &&
  b.x < a.x + a.width - slack &&
  a.y < b.y + b.height - slack &&
  b.y < a.y + a.height - slack;

export const rectInside = (inner: ProcRect, outer: ProcRect, slack = 0.5) =>
  inner.x >= outer.x - slack &&
  inner.y >= outer.y - slack &&
  inner.x + inner.width <= outer.x + outer.width + slack &&
  inner.y + inner.height <= outer.y + outer.height + slack;

/** Room a step keeps around its shape box (its beside text, loops, branch labels), in px. */
export interface StepReserve {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const NO_RESERVE: StepReserve = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * Where a box dragged to top-left `position` lands: clamped so its footprint (the `size` box
 * plus `reserve` around it) lies inside `cell` (a step's lane content intersected with its phase
 * content). Pure and idempotent. P4c calls `dragClamp` (swimlane-layered-place.ts), which feeds
 * this the step's drag footprint. A coordinate that is not a finite number lands at the low edge
 * of the cell; a footprint larger than the cell is pinned to that edge too.
 */
export function clampStepPosition(
  position: { x: number; y: number },
  size: { width: number; height: number },
  cell: ProcRect,
  reserve: StepReserve = NO_RESERVE,
): { x: number; y: number } {
  const clamp = (value: number, lo: number, hi: number) =>
    !Number.isFinite(value) || hi < lo ? lo : Math.min(Math.max(value, lo), hi);
  return {
    x: Math.round(
      clamp(
        position.x,
        cell.x + reserve.left,
        cell.x + cell.width - reserve.right - size.width,
      ),
    ),
    y: Math.round(
      clamp(
        position.y,
        cell.y + reserve.top,
        cell.y + cell.height - reserve.bottom - size.height,
      ),
    ),
  };
}

const onRect = (p: ProcPoint, r: ProcRect) =>
  (Math.abs(p.x - r.x) <= 0.5 || Math.abs(p.x - r.x - r.width) <= 0.5
    ? p.y >= r.y - 0.5 && p.y <= r.y + r.height + 0.5
    : false) ||
  (Math.abs(p.y - r.y) <= 0.5 || Math.abs(p.y - r.y - r.height) <= 0.5
    ? p.x >= r.x - 0.5 && p.x <= r.x + r.width + 0.5
    : false);

/**
 * The room step `id` occupies around its shape as drawn in `layout`: its text beside the shape,
 * its self loops and the branch labels at its outgoing edges, as distances past each side of its
 * rect. It measures one drawing only (labels that would change side, side stubs and escapes are
 * not in it). Drag previews must use `dragClamp` (swimlane-layered-place.ts), never this: only
 * `dragClamp` gives the footprint the layout itself applies on drop.
 */
export function footprintReserve(
  layout: ProcessLayout,
  id: string,
): StepReserve {
  const step = layout.steps.find((s) => s.id === id);
  if (!step) return { ...NO_RESERVE };
  const r = step.rect;
  let x0 = r.x;
  let y0 = r.y;
  let x1 = r.x + r.width;
  let y1 = r.y + r.height;
  const add = (b: ProcRect) => {
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.width);
    y1 = Math.max(y1, b.y + b.height);
  };
  if (step.label) add(step.label.box);
  for (const route of layout.next) {
    const first = route.points[0];
    if (!first || !onRect(first, r)) continue;
    if (route.label) add(route.label.box);
    if (onRect(route.points[route.points.length - 1]!, r))
      for (const p of route.points)
        add({ x: p.x, y: p.y, width: 0, height: 0 });
  }
  return {
    top: r.y - y0,
    right: x1 - r.x - r.width,
    bottom: y1 - r.y - r.height,
    left: r.x - x0,
  };
}

/** Whether a horizontal or vertical segment touches the interior of `r` (shrunk by `inset`). */
export function segmentHitsRect(
  a: ProcPoint,
  b: ProcPoint,
  r: ProcRect,
  inset = 0,
): boolean {
  const x0 = r.x + inset;
  const x1 = r.x + r.width - inset;
  const y0 = r.y + inset;
  const y1 = r.y + r.height - inset;
  if (x1 <= x0 || y1 <= y0) return false;
  if (a.y === b.y) {
    const lo = Math.min(a.x, b.x);
    const hi = Math.max(a.x, b.x);
    return a.y > y0 && a.y < y1 && hi > x0 && lo < x1;
  }
  if (a.x === b.x) {
    const lo = Math.min(a.y, b.y);
    const hi = Math.max(a.y, b.y);
    return a.x > x0 && a.x < x1 && hi > y0 && lo < y1;
  }
  // Diagonal (never produced by the family): test its bounding box.
  return (
    Math.max(a.x, b.x) > x0 &&
    Math.min(a.x, b.x) < x1 &&
    Math.max(a.y, b.y) > y0 &&
    Math.min(a.y, b.y) < y1
  );
}
