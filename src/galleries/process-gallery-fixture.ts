import type { Edge, Node } from "../compat/flow";
import type { StepType } from "../spec/dialect/types";
import {
  PROC_ASSOCIATION_TYPE,
  PROC_LANE_TYPE,
  PROC_NEXT_TYPE,
  PROC_PHASE_TYPE,
  PROC_STEP_TYPE,
} from "../spec/flow-spec/process";
import type {
  ProcPoint,
  ProcRect,
  ProcSide,
  ProcTextBlock,
} from "../spec/flow-spec/process-layout";
import {
  PROC_TEXT,
  estimateProcMeasure,
  type ProcTextRole,
} from "../layout/families/swimlane-layered-model";
import { decorateProcessGraph } from "../nodes/process/process-data";

/**
 * DG-94 P3 — the `#dev/process` gallery's hand-built drawings, in the shape the
 * `swimlane-layered` family attaches (src/spec/flow-spec/process-layout.ts): node positions and
 * sizes from `geometry.rect`, `data.geometry`, `data.route`, all absolute drawing pixels. It is
 * not a layout algorithm: the helpers below only do the arithmetic that keeps these two fixtures
 * consistent (bands, text boxes). Nodes and edges then go through the same
 * `decorateProcessGraph` the real scene will (accessible names, inert bands, stacking). The
 * third gallery option (`real`, process-gallery-real.ts) lays out a real file instead.
 *
 * `tb` shows three lanes (columns), two phases (rows), every step type, a decision with Yes /
 * No, a merge (the end has two incoming flows), a default flow, an exclusive and a parallel
 * gateway, a `[condition]` label, a label with a guard, an annotation with its association and a
 * subprocess. `lr` is a small left-to-right process: lanes are rows, phases columns.
 */

const LANE_HEADER = 44;
const PHASE_HEADER = 112;

const rect = (
  x: number,
  y: number,
  width: number,
  height: number,
): ProcRect => ({ x, y, width, height });

/** A text block in `role`'s default-density font (the family's `PROC_TEXT`). */
const block = (
  lines: string[],
  box: ProcRect,
  role: ProcTextRole = "step",
): ProcTextBlock => ({
  lines,
  box,
  fontSize: PROC_TEXT[role].fontSize,
  lineHeight: PROC_TEXT[role].lineHeight,
});

/** A text box centred in `r` (less `pad`), one line height per line, nudged by `dy`. */
function inside(
  r: ProcRect,
  lines: string[],
  pad = 10,
  dy = 0,
  dx = 0,
  role: ProcTextRole = "step",
) {
  const height = lines.length * PROC_TEXT[role].lineHeight;
  return block(
    lines,
    rect(
      r.x + pad + dx,
      r.y + (r.height - height) / 2 + dy,
      r.width - pad * 2 - Math.abs(dx),
      height,
    ),
    role,
  );
}

/** The widest line of `lines` in `role`, estimated as the family does without a DOM. */
const widest = (role: ProcTextRole, lines: string[]) =>
  Math.max(...lines.map((l) => estimateProcMeasure(role, l)));

/** A caption under (or right of) a small shape, which draws no text inside. */
function outside(r: ProcRect, lines: string[], where: "below" | "right") {
  const height = lines.length * PROC_TEXT.step.lineHeight;
  const width = widest("step", lines);
  return where === "below"
    ? block(
        lines,
        rect(r.x + r.width / 2 - width / 2, r.y + r.height + 6, width, height),
      )
    : block(
        lines,
        rect(r.x + r.width + 6, r.y + (r.height - height) / 2, width, height),
      );
}

/** A branch label's box: exactly its text, centred on `at`. */
function labelBox(text: string, at: ProcPoint): ProcRect {
  const width = widest("label", [text]);
  const height = PROC_TEXT.label.lineHeight;
  return rect(at.x - width / 2, at.y - height / 2, width, height);
}

interface StepSpec {
  id: string;
  type: StepType;
  title?: string;
  lane: string;
  phase: string;
  /** Centre of the shape. */
  at: ProcPoint;
  size: { width: number; height: number };
  icon?: string;
  gateway?: "exclusive" | "parallel";
  description?: string;
  /** Text lines when they are not just `[title]`. */
  lines?: string[];
  /** Where an outside caption goes (gateways, events). */
  caption?: "below" | "right";
}

interface NextSpec {
  from: string;
  to: string;
  points: ProcPoint[];
  sourceSide: ProcSide;
  targetSide: ProcSide;
  /** The label text and where its box is centred; with a `condition` and no `label` the text is `[condition]`. */
  label?: { text: string; at: ProcPoint };
  /** The authored label (data), when the drawn text is one. */
  authoredLabel?: boolean;
  condition?: string;
  default?: true;
  step?: number;
}

interface FixtureSpec {
  direction: "TB" | "LR";
  size: { width: number; height: number };
  lanes: Array<{ id: string; title: string; icon?: string; rect: ProcRect }>;
  phases: Array<{ id: string; title: string; rect: ProcRect }>;
  steps: StepSpec[];
  next: NextSpec[];
  associations: Array<{ from: string; to: string; points: ProcPoint[] }>;
}

export interface ProcessGalleryFixture {
  nodes: Node[];
  edges: Edge[];
  size: { width: number; height: number };
  direction: "TB" | "LR";
}

function build(spec: FixtureSpec): ProcessGalleryFixture {
  const column = spec.direction === "TB";
  const hdr = PROC_TEXT.header.lineHeight;
  const phases: Node[] = spec.phases.map((p, order) => {
    const header = column
      ? rect(p.rect.x, p.rect.y, PHASE_HEADER, p.rect.height)
      : rect(p.rect.x, p.rect.y, p.rect.width, LANE_HEADER - 8);
    const content = column
      ? rect(
          p.rect.x + PHASE_HEADER,
          p.rect.y,
          p.rect.width - PHASE_HEADER,
          p.rect.height,
        )
      : rect(
          p.rect.x,
          p.rect.y + header.height,
          p.rect.width,
          p.rect.height - header.height,
        );
    const title = column
      ? block(
          [p.title],
          rect(p.rect.x + 12, p.rect.y + p.rect.height / 2 - hdr / 2, 90, hdr),
          "header",
        )
      : block(
          [p.title],
          rect(p.rect.x + 14, p.rect.y + (header.height - hdr) / 2, 200, hdr),
          "header",
        );
    return {
      id: p.id,
      type: PROC_PHASE_TYPE,
      position: { x: p.rect.x, y: p.rect.y },
      width: p.rect.width,
      height: p.rect.height,
      data: {
        title: p.title,
        order,
        geometry: {
          rect: p.rect,
          header,
          content,
          title,
          orientation: column ? "row" : "column",
        },
      },
    };
  });
  const lanes: Node[] = spec.lanes.map((l, order) => {
    const header = column
      ? rect(l.rect.x, l.rect.y, l.rect.width, LANE_HEADER)
      : rect(l.rect.x, l.rect.y, PHASE_HEADER, l.rect.height);
    const content = column
      ? rect(
          l.rect.x,
          l.rect.y + LANE_HEADER,
          l.rect.width,
          l.rect.height - LANE_HEADER,
        )
      : rect(
          l.rect.x + PHASE_HEADER,
          l.rect.y,
          l.rect.width - PHASE_HEADER,
          l.rect.height,
        );
    const midY = header.y + header.height / 2;
    const icon = l.icon ? rect(header.x + 14, midY - 8, 16, 16) : undefined;
    const titleX = icon ? icon.x + icon.width + 8 : header.x + 14;
    const title = block(
      [l.title],
      rect(titleX, midY - hdr / 2, header.x + header.width - titleX - 8, hdr),
      "header",
    );
    return {
      id: l.id,
      type: PROC_LANE_TYPE,
      position: { x: l.rect.x, y: l.rect.y },
      width: l.rect.width,
      height: l.rect.height,
      data: {
        title: l.title,
        ...(l.icon ? { icon: l.icon } : null),
        order,
        geometry: {
          rect: l.rect,
          header,
          content,
          title,
          ...(icon ? { icon } : null),
          orientation: column ? "column" : "row",
        },
      },
    };
  });
  const cellOf = (s: StepSpec): ProcRect => {
    const lc = lanes.find((n) => n.id === s.lane)!.data.geometry as {
      content: ProcRect;
    };
    const pc = phases.find((n) => n.id === s.phase)!.data.geometry as {
      content: ProcRect;
    };
    const x = Math.max(lc.content.x, pc.content.x);
    const y = Math.max(lc.content.y, pc.content.y);
    const right = Math.min(
      lc.content.x + lc.content.width,
      pc.content.x + pc.content.width,
    );
    const bottom = Math.min(
      lc.content.y + lc.content.height,
      pc.content.y + pc.content.height,
    );
    return rect(x, y, right - x, bottom - y);
  };
  const steps: Node[] = spec.steps.map((s, order) => {
    const r = rect(
      s.at.x - s.size.width / 2,
      s.at.y - s.size.height / 2,
      s.size.width,
      s.size.height,
    );
    const lines = s.lines ?? (s.title ? [s.title] : []);
    const role: ProcTextRole = s.type === "annotation" ? "note" : "step";
    let label: ProcTextBlock | undefined;
    let iconRect: ProcRect | undefined;
    if (s.icon && (s.type === "task" || s.type === "subprocess")) {
      iconRect = rect(
        r.x + 12,
        r.y + r.height / 2 - 8 - (s.type === "subprocess" ? 6 : 0),
        16,
        16,
      );
    }
    if (lines.length > 0) {
      if (s.caption) label = outside(r, lines, s.caption);
      else if (s.type === "annotation") label = inside(r, lines, 8, 0, 8, role);
      else if (s.type === "subprocess")
        label = inside(r, lines, 10, -8, iconRect ? 28 : 0);
      else if (s.type === "document") label = inside(r, lines, 10, -4);
      else if (s.type === "data") label = inside(r, lines, 20);
      else label = inside(r, lines, 10, 0, iconRect ? 28 : 0);
    }
    if (iconRect && label) {
      // Text sits right of the icon.
      label = {
        ...label,
        box: {
          ...label.box,
          x: iconRect.x + iconRect.width + 6,
          width: r.x + r.width - 10 - (iconRect.x + iconRect.width + 6),
        },
      };
    }
    return {
      id: s.id,
      type: PROC_STEP_TYPE,
      position: { x: r.x, y: r.y },
      width: r.width,
      height: r.height,
      data: {
        stepType: s.type,
        ...(s.title ? { title: s.title } : null),
        ...(s.description ? { description: s.description } : null),
        ...(s.icon ? { icon: s.icon } : null),
        lane: s.lane,
        phase: s.phase,
        order,
        ...(s.gateway ? { gateway: s.gateway } : null),
        geometry: {
          rect: r,
          ...(label ? { label } : null),
          ...(iconRect ? { icon: iconRect } : null),
          cell: cellOf(s),
          layer: 0,
        },
      },
    };
  });
  const next: Edge[] = spec.next.map((n, order) => {
    const label = n.label
      ? block([n.label.text], labelBox(n.label.text, n.label.at), "label")
      : undefined;
    const first = n.points[0]!;
    const second = n.points[1]!;
    // The slash sits 24 px down the first segment, clear of the shape and of the label.
    const dist = Math.hypot(second.x - first.x, second.y - first.y);
    const t = Math.min(0.5, 24 / dist);
    const defaultMark = n.default
      ? {
          at: {
            x: first.x + (second.x - first.x) * t,
            y: first.y + (second.y - first.y) * t,
          },
          // Degrees, clockwise from +x (the contract): 0 right, 90 down.
          angle:
            (Math.atan2(second.y - first.y, second.x - first.x) * 180) /
            Math.PI,
        }
      : undefined;
    return {
      id: `${n.from}->${n.to}`,
      type: PROC_NEXT_TYPE,
      source: n.from,
      target: n.to,
      sourceHandle: "out:out",
      targetHandle: "in:in",
      data: {
        ...(n.authoredLabel && n.label ? { label: n.label.text } : null),
        ...(n.condition ? { condition: n.condition } : null),
        ...(n.default ? { default: true as const } : null),
        ...(n.step !== undefined ? { step: n.step } : null),
        order,
        route: {
          points: n.points,
          sourceSide: n.sourceSide,
          targetSide: n.targetSide,
          ...(label ? { label } : null),
          ...(defaultMark ? { defaultMark } : null),
        },
      },
    };
  });
  const associations: Edge[] = spec.associations.map((a, order) => ({
    id: `assoc:${a.from}->${a.to}`,
    type: PROC_ASSOCIATION_TYPE,
    source: a.from,
    target: a.to,
    sourceHandle: "out:out",
    targetHandle: "in:in",
    data: { order, route: { points: a.points } },
  }));
  return {
    // Parents first, as a layout emits them: phases, lanes, steps.
    ...decorateProcessGraph(
      [...phases, ...lanes, ...steps],
      [...next, ...associations],
    ),
    size: spec.size,
    direction: spec.direction,
  };
}

// ── TB: three lanes (columns), two phases (rows) ─────────────────────────────────────
const LW = 270;
const X0 = PHASE_HEADER;
const lx = (i: number) => X0 + i * LW;
const cx = (i: number) => lx(i) + LW / 2;
const TB_HEIGHT = 790;
const PHASE_SPLIT = 384;

const tbSpec: FixtureSpec = {
  direction: "TB",
  size: { width: X0 + 3 * LW, height: TB_HEIGHT },
  lanes: [
    {
      id: "sales",
      title: "Sales",
      icon: "lucide/users",
      rect: rect(lx(0), 0, LW, TB_HEIGHT),
    },
    {
      id: "legal",
      title: "Legal",
      icon: "lucide/scale",
      rect: rect(lx(1), 0, LW, TB_HEIGHT),
    },
    {
      id: "finance",
      title: "Finance",
      icon: "lucide/landmark",
      rect: rect(lx(2), 0, LW, TB_HEIGHT),
    },
  ],
  phases: [
    {
      id: "intake",
      title: "Intake",
      rect: rect(0, LANE_HEADER, X0 + 3 * LW, PHASE_SPLIT - LANE_HEADER),
    },
    {
      id: "fulfil",
      title: "Fulfilment",
      rect: rect(0, PHASE_SPLIT, X0 + 3 * LW, TB_HEIGHT - PHASE_SPLIT),
    },
  ],
  steps: [
    {
      id: "begin",
      type: "start",
      title: "Request in",
      lane: "sales",
      phase: "intake",
      at: { x: cx(0), y: 90 },
      size: { width: 130, height: 40 },
    },
    {
      id: "qualify",
      type: "task",
      title: "Qualify lead",
      lane: "sales",
      phase: "intake",
      at: { x: cx(0), y: 176 },
      size: { width: 190, height: 56 },
      icon: "lucide/user",
      description: "Check budget, need and timeline.",
    },
    {
      id: "fit",
      type: "decision",
      title: "Good fit?",
      lane: "sales",
      phase: "intake",
      at: { x: cx(0), y: 292 },
      size: { width: 160, height: 96 },
    },
    {
      id: "draft",
      type: "document",
      title: "Draft contract",
      lane: "legal",
      phase: "intake",
      at: { x: cx(1), y: 292 },
      size: { width: 170, height: 72 },
    },
    {
      id: "lost",
      type: "event",
      title: "Lead lost",
      lane: "sales",
      phase: "fulfil",
      at: { x: cx(0), y: 438 },
      size: { width: 40, height: 40 },
      caption: "below",
    },
    {
      id: "review",
      type: "subprocess",
      title: "Contract review",
      lane: "legal",
      phase: "fulfil",
      at: { x: cx(1), y: 446 },
      size: { width: 190, height: 68 },
      icon: "lucide/scale",
    },
    {
      id: "sla",
      type: "annotation",
      title: "Review takes 5 days",
      lane: "finance",
      phase: "fulfil",
      at: { x: cx(2), y: 446 },
      size: { width: 170, height: 52 },
      lines: ["Review takes", "up to 5 days"],
    },
    {
      id: "fork",
      type: "gateway",
      gateway: "parallel",
      title: "In parallel",
      lane: "legal",
      phase: "fulfil",
      at: { x: cx(1), y: 548 },
      size: { width: 48, height: 48 },
      caption: "below",
    },
    {
      id: "notify",
      type: "task",
      title: "Notify customer",
      lane: "sales",
      phase: "fulfil",
      at: { x: cx(0), y: 548 },
      size: { width: 190, height: 56 },
    },
    {
      id: "bill",
      type: "data",
      title: "Billing record",
      lane: "finance",
      phase: "fulfil",
      at: { x: cx(2), y: 548 },
      size: { width: 190, height: 56 },
    },
    {
      id: "paid",
      type: "gateway",
      gateway: "exclusive",
      title: "Paid?",
      lane: "finance",
      phase: "fulfil",
      at: { x: cx(2), y: 640 },
      size: { width: 48, height: 48 },
      caption: "right",
    },
    {
      id: "done",
      type: "end",
      title: "Done",
      lane: "legal",
      phase: "fulfil",
      at: { x: cx(1), y: 726 },
      size: { width: 130, height: 40 },
    },
  ],
  next: [
    {
      from: "begin",
      to: "qualify",
      points: [
        { x: cx(0), y: 110 },
        { x: cx(0), y: 148 },
      ],
      sourceSide: "bottom",
      targetSide: "top",
    },
    {
      from: "qualify",
      to: "fit",
      points: [
        { x: cx(0), y: 204 },
        { x: cx(0), y: 244 },
      ],
      sourceSide: "bottom",
      targetSide: "top",
      step: 1,
    },
    // A label with a guard: drawn "Yes", tooltip and name carry "when score >= 7".
    {
      from: "fit",
      to: "draft",
      points: [
        { x: cx(0) + 80, y: 292 },
        { x: cx(1) - 85, y: 292 },
      ],
      sourceSide: "right",
      targetSide: "left",
      label: { text: "Yes", at: { x: cx(0) + 112, y: 279 } },
      authoredLabel: true,
      condition: "score >= 7",
    },
    {
      from: "fit",
      to: "lost",
      points: [
        { x: cx(0), y: 340 },
        { x: cx(0), y: 418 },
      ],
      sourceSide: "bottom",
      targetSide: "top",
      label: { text: "No", at: { x: cx(0) + 24, y: 362 } },
      authoredLabel: true,
      default: true,
    },
    {
      from: "draft",
      to: "review",
      points: [
        { x: cx(1), y: 328 },
        { x: cx(1), y: 412 },
      ],
      sourceSide: "bottom",
      targetSide: "top",
    },
    {
      from: "review",
      to: "fork",
      points: [
        { x: cx(1), y: 480 },
        { x: cx(1), y: 524 },
      ],
      sourceSide: "bottom",
      targetSide: "top",
    },
    {
      from: "fork",
      to: "notify",
      points: [
        { x: cx(1) - 24, y: 548 },
        { x: cx(0) + 95, y: 548 },
      ],
      sourceSide: "left",
      targetSide: "right",
    },
    {
      from: "fork",
      to: "bill",
      points: [
        { x: cx(1) + 24, y: 548 },
        { x: cx(2) - 95, y: 548 },
      ],
      sourceSide: "right",
      targetSide: "left",
    },
    {
      from: "notify",
      to: "done",
      points: [
        { x: cx(0), y: 576 },
        { x: cx(0), y: 726 },
        { x: cx(1) - 65, y: 726 },
      ],
      sourceSide: "bottom",
      targetSide: "left",
    },
    {
      from: "bill",
      to: "paid",
      points: [
        { x: cx(2), y: 576 },
        { x: cx(2), y: 616 },
      ],
      sourceSide: "bottom",
      targetSide: "top",
    },
    // A guard with no label: the drawn text is `[settled]`.
    {
      from: "paid",
      to: "done",
      points: [
        { x: cx(2) - 24, y: 640 },
        { x: cx(1), y: 640 },
        { x: cx(1), y: 706 },
      ],
      sourceSide: "left",
      targetSide: "top",
      label: { text: "[settled]", at: { x: cx(2) - 78, y: 628 } },
      condition: "settled",
    },
  ],
  associations: [
    {
      from: "sla",
      to: "review",
      points: [
        { x: cx(2) - 85, y: 446 },
        { x: cx(1) + 95, y: 446 },
      ],
    },
  ],
};

// ── LR: two lanes (rows), two phases (columns) ───────────────────────────────────────
const LR_HEAD = LANE_HEADER - 8; // phase header height (top strip)
const LR_LANE_H = [150, 180] as const;
const LR_W = 860;
const LR_SPLIT = 430;
const LR_H = LR_HEAD + LR_LANE_H[0] + LR_LANE_H[1];
const lrY0 = LR_HEAD;
const lrY1 = LR_HEAD + LR_LANE_H[0];
const midY0 = lrY0 + LR_LANE_H[0] / 2;
const midY1 = lrY1 + LR_LANE_H[1] / 2;

const lrSpec: FixtureSpec = {
  direction: "LR",
  size: { width: LR_W, height: LR_H },
  lanes: [
    {
      id: "triage",
      title: "Triage",
      icon: "lucide/user",
      rect: rect(0, lrY0, LR_W, LR_LANE_H[0]),
    },
    {
      id: "support",
      title: "Support",
      icon: "lucide/users",
      rect: rect(0, lrY1, LR_W, LR_LANE_H[1]),
    },
  ],
  phases: [
    {
      id: "report",
      title: "Report",
      rect: rect(PHASE_HEADER, 0, LR_SPLIT - PHASE_HEADER, LR_H),
    },
    {
      id: "resolve",
      title: "Resolve",
      rect: rect(LR_SPLIT, 0, LR_W - LR_SPLIT, LR_H),
    },
  ],
  steps: [
    {
      id: "issue",
      type: "start",
      title: "Issue",
      lane: "triage",
      phase: "report",
      at: { x: 190, y: midY0 },
      size: { width: 90, height: 40 },
    },
    {
      id: "known",
      type: "decision",
      title: "Known issue?",
      lane: "triage",
      phase: "report",
      at: { x: 340, y: midY0 },
      size: { width: 150, height: 90 },
    },
    {
      id: "kb",
      type: "document",
      title: "KB article",
      lane: "support",
      phase: "report",
      at: { x: 340, y: midY1 },
      size: { width: 140, height: 68 },
    },
    {
      id: "escalate",
      type: "task",
      title: "Escalate",
      lane: "triage",
      phase: "resolve",
      at: { x: 560, y: midY0 },
      size: { width: 140, height: 56 },
    },
    {
      id: "ticket",
      type: "task",
      title: "Open ticket",
      lane: "support",
      phase: "resolve",
      at: { x: 560, y: midY1 },
      size: { width: 140, height: 56 },
    },
    {
      id: "closed",
      type: "end",
      title: "Closed",
      lane: "support",
      phase: "resolve",
      at: { x: 760, y: midY1 },
      size: { width: 100, height: 40 },
    },
  ],
  next: [
    {
      from: "issue",
      to: "known",
      points: [
        { x: 235, y: midY0 },
        { x: 265, y: midY0 },
      ],
      sourceSide: "right",
      targetSide: "left",
    },
    {
      from: "known",
      to: "kb",
      points: [
        { x: 340, y: midY0 + 45 },
        { x: 340, y: midY1 - 34 },
      ],
      sourceSide: "bottom",
      targetSide: "top",
      label: { text: "Yes", at: { x: 366, y: midY0 + 66 } },
      authoredLabel: true,
    },
    {
      from: "known",
      to: "escalate",
      points: [
        { x: 415, y: midY0 },
        { x: 490, y: midY0 },
      ],
      sourceSide: "right",
      targetSide: "left",
      label: { text: "No", at: { x: 442, y: midY0 - 14 } },
      authoredLabel: true,
      default: true,
    },
    {
      from: "escalate",
      to: "ticket",
      points: [
        { x: 560, y: midY0 + 28 },
        { x: 560, y: midY1 - 28 },
      ],
      sourceSide: "bottom",
      targetSide: "top",
    },
    {
      from: "ticket",
      to: "closed",
      points: [
        { x: 630, y: midY1 },
        { x: 710, y: midY1 },
      ],
      sourceSide: "right",
      targetSide: "left",
    },
    {
      from: "kb",
      to: "closed",
      points: [
        { x: 340, y: midY1 + 34 },
        { x: 340, y: midY1 + 70 },
        { x: 760, y: midY1 + 70 },
        { x: 760, y: midY1 + 20 },
      ],
      sourceSide: "bottom",
      targetSide: "bottom",
    },
  ],
  associations: [],
};

export const processGalleryFixtures = {
  tb: build(tbSpec),
  lr: build(lrSpec),
} as const;

export type ProcessGalleryKey = keyof typeof processGalleryFixtures;
