/**
 * The hosted `diagram_render` sketch: a plain SVG of the layout the layout report computes
 * (`architectureLayout`, `marketectureLayout` in `layout-report.ts`), with no browser.
 *
 * - `architecture`: every visible zone (and any node with visible children) is a framed box
 *   with its title in the top-left corner; every other node is a box with its title and
 *   subtitle (a note: dashed, with its text); every flow is its routed polyline with the
 *   arrowheads its `direction` asks for, dashed or dotted as its `style`, and its label (cut as
 *   `labelMode` cuts it; a numbered label is its circled index, listed under the drawing) at
 *   the label box the layout placed. A flow without a route is a straight dotted line between
 *   the two boxes' centres and is listed in `unrouted`.
 * - `marketecture`: the lane grid's regions (a `row`, `stack` or `hub` without a frame, as
 *   `region-node.tsx` draws them), tiles, captions, badges, chevrons and arrows, each at its
 *   computed box, with the wrapped text lines the layout computed.
 *
 * A sketch of the layout, not the app's picture: sizes are the report's estimates (the browser
 * measures real text), and it has no icons, theme, colours, fonts or style profile. Every drawn
 * element carries `data-id`, the id it draws. Safe to open: every text and attribute value is
 * escaped, and the SVG has no script, link, stylesheet or external reference.
 *
 * Deterministic and pure at runtime (no DOM, no React rendering); must never import
 * `state/diagram-store.ts` or `interaction/component-preview.tsx`.
 */
import { labelBudget, type BudgetLabelMode } from "../edges/label-budget";
import { diagramKind } from "../spec/dialect/types";
import {
  withDetailLevel,
  type DetailLevel,
} from "../spec/compile/detail-level"; // DG-234
import type {
  LaneGridPoint,
  LaneGridRect,
  LaneGridRegionType,
  LaneGridTextLine,
} from "./families/lane-grid-model";
import type { LayoutDirection } from "./layout-advisories";
import {
  layoutGeometry,
  type MetricBox,
  type MetricNode,
} from "./layout-metrics";
import {
  architectureLayout,
  LAYOUT_REPORT_KINDS,
  MARKETECTURE_ROOTS,
  marketectureLayout,
  type LayoutReportInput,
  type LayoutReportKind,
} from "./layout-report";
import { visualTextWidth } from "./text-width";
import { chevronPoints, stageBand, stageLabelLines } from "./stage-band";

export interface LayoutSketchOptions {
  /** Lay out in this direction instead of the authored one (architecture only). */
  direction?: LayoutDirection;
  /** DG-234: draw at this detail level (architecture only; default `faithful`). */
  detail?: DetailLevel;
}

export interface LayoutSketch {
  kind: LayoutReportKind;
  /** The flow the layout ran in; null for marketecture (each region has its own). */
  direction: LayoutDirection | null;
  /** Node and label sizes are estimates, as in the layout report. */
  sizing: "estimate";
  format: "svg";
  /** The SVG's size in px. */
  width: number;
  height: number;
  /** What the SVG draws: zones (regions), boxes (nodes, tiles), flows (arrows) and labels. */
  drawn: {
    zones: number;
    boxes: number;
    flows: number;
    labels: number;
    /** Architecture with root `stages` (DG-233): the band's chevrons. */
    stages?: number;
  };
  /** Flows (arrows) the layout could not route, by id, in document order. */
  unrouted: string[];
  svg: string;
}

const PAD = 24;
const LINE = 16;
const LABEL_CAP = 192;
const INK = "#1f2937";
const MUTED = "#6b7280";
const EDGE = "#4b5563";
/** The region types `region-node.tsx` draws without a frame. */
const FRAMELESS = new Set<LaneGridRegionType>(["row", "stack", "hub"]);

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
/** Control characters other than tab and line breaks are not allowed in XML: dropped. */
const allowed = (c: string) =>
  c >= " " || c === "\t" || c === "\n" || c === "\r";
const esc = (value: unknown) =>
  [...String(value)].map((c) => ESCAPES[c] ?? (allowed(c) ? c : "")).join("");
const n = (value: number) => String(Math.round(value * 10) / 10);
const text = (value: unknown) =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

/** Greedy wrap at `cap` px (`visualTextWidth`); a word wider than `cap` breaks by character. */
export function wrapLines(value: string, cap: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of value.split(/\s+/).filter(Boolean)) {
    const joined = line ? `${line} ${word}` : word;
    if (visualTextWidth(joined) <= cap) {
      line = joined;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const char of word) {
      if (line && visualTextWidth(line + char) > cap) {
        lines.push(line);
        line = "";
      }
      line += char;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** At most `max` lines; a cut last line ends in "…". */
function fit(lines: string[], max: number): string[] {
  if (lines.length <= max) return lines;
  if (max <= 0) return [];
  const kept = lines.slice(0, max);
  kept[max - 1] = `${kept[max - 1]!.replace(/.$/u, "")}…`;
  return kept;
}

/** The smallest box around everything drawn. */
function bounds() {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  return {
    add(x: number, y: number, w = 0, h = 0) {
      if (![x, y, w, h].every(Number.isFinite)) return;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + w);
      maxY = Math.max(maxY, y + h);
    },
    box(): LaneGridRect {
      return Number.isFinite(minX)
        ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
        : { x: 0, y: 0, width: 0, height: 0 };
    },
  };
}

/** Centred lines of text around (`cx`, `cy`). */
function centred(
  lines: readonly string[],
  cx: number,
  cy: number,
  attrs = "",
): string {
  const top = cy - (lines.length * LINE) / 2 + 12;
  return lines
    .map(
      (line, i) =>
        `<text x="${n(cx)}" y="${n(top + i * LINE)}" text-anchor="middle"${attrs}>${esc(line)}</text>`,
    )
    .join("");
}

/** The wrapped lines the lane grid computed, each at its own box. */
function placedLines(lines: readonly LaneGridTextLine[], attrs = ""): string {
  return lines
    .map(
      (line) =>
        `<text x="${n(line.rect.x)}" y="${n(line.rect.y + line.rect.height * 0.75)}"${attrs}>${esc(line.text)}</text>`,
    )
    .join("");
}

const rect = (
  r: { x: number; y: number; w: number; h: number },
  attrs: string,
) =>
  `<rect x="${n(r.x)}" y="${n(r.y)}" width="${n(r.w)}" height="${n(r.h)}"${attrs}/>`;
const laneRect = (r: LaneGridRect, attrs: string) =>
  rect({ x: r.x, y: r.y, w: r.width, h: r.height }, attrs);
const polyline = (points: readonly LaneGridPoint[]) =>
  points.map((p) => `${n(p.x)},${n(p.y)}`).join(" ");

function svgDocument(
  area: LaneGridRect,
  body: readonly string[],
): { svg: string; width: number; height: number } {
  const x = Math.floor(area.x) - PAD;
  const y = Math.floor(area.y) - PAD;
  const width = Math.ceil(area.x + area.width) + PAD - x;
  const height = Math.ceil(area.y + area.height) + PAD - y;
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}" font-family="sans-serif" font-size="12" fill="${INK}">`,
    `<defs><marker id="head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="${EDGE}"/></marker></defs>`,
    `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="#ffffff"/>`,
    ...body,
    "</svg>",
  ].join("\n");
  return { svg, width, height };
}

interface SketchFlowData {
  label?: string;
  labelMode?: BudgetLabelMode;
  labelIndex?: number;
  direction?: string;
  style?: string;
  protocol?: string;
  schedule?: string;
  step?: number;
  walkthrough?: readonly unknown[];
  route?: {
    points?: readonly LaneGridPoint[];
    /** DG-232: drawn by another flow's crosscut route (`crosscut.ts`). */
    crosscut?: { drawnBy?: string };
    label?: { x: number; y: number; width: number; height: number };
  };
}

/** The point halfway along a polyline. */
function midpoint(points: readonly LaneGridPoint[]): LaneGridPoint {
  const lengths = points
    .slice(1)
    .map((p, i) => Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y));
  let rest = lengths.reduce((a, b) => a + b, 0) / 2;
  for (let i = 0; i < lengths.length; i++) {
    const length = lengths[i]!;
    if (rest <= length && length > 0) {
      const a = points[i]!,
        b = points[i + 1]!,
        t = rest / length;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    rest -= length;
  }
  return points[0] ?? { x: 0, y: 0 };
}

async function architectureSketch(
  input: LayoutReportInput,
  direction: LayoutDirection,
): Promise<LayoutSketch> {
  const { result } = await architectureLayout(input, direction);
  const geo = layoutGeometry(result.nodes as unknown as MetricNode[]);
  const area = bounds();
  const hasChild = new Set(geo.visible.map((node) => node.parentId));
  const depth = (id: string) => {
    let d = 0;
    for (
      let node = geo.byId.get(id);
      node?.parentId;
      node = geo.byId.get(node.parentId)
    )
      d++;
    return d;
  };
  const isFrame = (node: MetricNode) =>
    node.type === "arch/zone" || hasChild.has(node.id);
  const frames = geo.visible
    .filter(isFrame)
    .map((node, index) => ({ node, index, depth: depth(node.id) }))
    .sort((a, b) => a.depth - b.depth || a.index - b.index)
    .map((f) => f.node);
  const boxes = geo.visible.filter((node) => !isFrame(node));

  // DG-233: the root stages band, the canvas's geometry (`stage-band.ts`).
  const band = stageBand(result.nodes, direction);
  const stageLayer = band
    ? band.columns.map((column, index) => {
        const { x, y, width, height } = band.box;
        area.add(x, y, width, height);
        const points = chevronPoints(band, index)
          .map(([px, py]) => `${n(px + x)},${n(py + y)}`)
          .join(" ");
        const mid = (column.start + column.end) / 2;
        const [tx, ty] =
          band.direction === "LR"
            ? [mid, y + height / 2]
            : [x + width / 2, mid];
        // The canvas's lines: TB wraps a long name, LR ends it in "…".
        const lines = stageLabelLines(band, index);
        const top = ty + 4 - ((lines.length - 1) * 14) / 2;
        const text = lines
          .map(
            (line, i) =>
              `<tspan x="${n(tx)}" y="${n(top + i * 14)}">${esc(line)}</tspan>`,
          )
          .join("");
        return `<g data-stage="${esc(column.label)}"><title>${esc(column.label)}</title><polygon points="${points}" fill="${MUTED}" fill-opacity="0.12" stroke="#9ca3af"/><text text-anchor="middle" font-weight="600">${text}</text></g>`;
      })
    : [];

  const zoneLayer = frames.map((node) => {
    const b = geo.box(node.id);
    area.add(b.x, b.y, b.w, b.h);
    const title = fit(
      wrapLines(text(node.data?.title) ?? node.id, Math.max(0, b.w - 24)),
      1,
    );
    return `<g data-id="${esc(node.id)}">${rect(b, ` rx="8" fill="${MUTED}" fill-opacity="0.07" stroke="#9ca3af"`)}${title.map((t) => `<text x="${n(b.x + 12)}" y="${n(b.y + 20)}" font-weight="600">${esc(t)}</text>`).join("")}</g>`;
  });

  const boxLayer = boxes.map((node) => {
    const b = geo.box(node.id);
    area.add(b.x, b.y, b.w, b.h);
    const note = node.type === "arch/note";
    const body = note
      ? (text(node.data?.text) ?? text(node.data?.title) ?? "")
      : (text(node.data?.title) ?? node.id);
    const room = Math.max(1, Math.floor((b.h - 8) / LINE));
    const subtitle = note ? undefined : text(node.data?.subtitle);
    const title = fit(
      wrapLines(body, Math.max(0, b.w - 16)),
      subtitle ? Math.max(1, room - 1) : room,
    );
    const sub =
      subtitle && title.length < room
        ? fit(wrapLines(subtitle, Math.max(0, b.w - 16)), room - title.length)
        : [];
    const lines = [...title, ...sub];
    const top = b.y + b.h / 2 - (lines.length * LINE) / 2 + 12;
    const words = lines
      .map((line, i) => {
        const muted = i >= title.length;
        return `<text x="${n(b.x + b.w / 2)}" y="${n(top + i * LINE)}" text-anchor="middle"${muted ? ` fill="${MUTED}"` : note ? "" : ' font-weight="600"'}>${esc(line)}</text>`;
      })
      .join("");
    return `<g data-id="${esc(node.id)}">${rect(b, ` rx="6" fill="#ffffff" stroke="#374151"${note ? ' stroke-dasharray="4 3"' : ""}`)}${words}</g>`;
  });

  const unrouted: string[] = [];
  const flowLayer: string[] = [];
  const labelLayer: string[] = [];
  const numbered = new Map<number, string>();
  const centre = (b: MetricBox) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
  for (const edge of result.edges) {
    if (edge.hidden) continue;
    const data = (edge.data ?? {}) as SketchFlowData;
    // DG-232: one crosscut route draws this flow too; as on the canvas, it draws nothing.
    if (data.route?.crosscut?.drawnBy) continue;
    const routed = data.route?.points;
    const points =
      routed && routed.length >= 2
        ? routed
        : [centre(geo.box(edge.source)), centre(geo.box(edge.target))];
    if (points !== routed) unrouted.push(edge.id);
    for (const p of points) area.add(p.x, p.y);
    const dash =
      points !== routed
        ? ' stroke-dasharray="2 4"'
        : data.style === "dashed"
          ? ' stroke-dasharray="6 4"'
          : data.style === "dotted"
            ? ' stroke-dasharray="2 3"'
            : "";
    const heads =
      (data.direction === "back" || data.direction === "both"
        ? ' marker-start="url(#head)"'
        : "") + (data.direction === "back" ? "" : ' marker-end="url(#head)"');
    flowLayer.push(
      `<polyline data-id="${esc(edge.id)}" points="${polyline(points)}" fill="none" stroke="${EDGE}" stroke-width="1.5"${dash}${heads}/>`,
    );

    // What the label cluster shows (`estimateLabelCluster`): no label beside a story step.
    const story = data.walkthrough
      ? data.walkthrough.length > 0
      : data.step !== undefined;
    // DG-234: an `overview` flow shows one caps token (its protocol or label) and nothing else.
    const overview = data.labelMode === "overview";
    const label = overview
      ? (text(data.protocol) ?? text(data.label))
      : story
        ? undefined
        : text(data.label);
    const budget = label ? labelBudget({ ...data, label }) : undefined;
    const lines =
      budget?.mode === "numbered"
        ? []
        : budget?.mode === "short"
          ? [...budget.lines]
          : label
            ? wrapLines(label, LABEL_CAP)
            : [];
    const extra = overview
      ? []
      : [
          ...(text(data.protocol) ? [`[${text(data.protocol)}]`] : []),
          ...(text(data.schedule) ? [text(data.schedule)!] : []),
        ];
    if (budget?.mode !== "numbered" && !lines.length && !extra.length) continue;
    const placed = data.route?.label;
    const all = [...lines, ...extra];
    const width =
      budget?.mode === "numbered"
        ? 16
        : Math.max(...all.map(visualTextWidth)) + 8;
    const height = budget?.mode === "numbered" ? 16 : all.length * LINE;
    const at = placed
      ? {
          x: placed.x + placed.width / 2,
          y: placed.y + placed.height / 2,
        }
      : midpoint(points);
    area.add(at.x - width / 2, at.y - height / 2, width, height);
    if (budget?.mode === "numbered") {
      numbered.set(budget.index, budget.full);
      labelLayer.push(
        `<g data-id="${esc(edge.id)}"><circle cx="${n(at.x)}" cy="${n(at.y)}" r="9" fill="#ffffff" stroke="${EDGE}"/><text x="${n(at.x)}" y="${n(at.y + 4)}" text-anchor="middle" font-size="11">${budget.index}</text></g>`,
      );
      continue;
    }
    labelLayer.push(
      `<g data-id="${esc(edge.id)}">${rect({ x: at.x - width / 2, y: at.y - height / 2, w: width, h: height }, ' rx="3" fill="#ffffff" fill-opacity="0.9"')}${centred(lines, at.x, at.y - (extra.length * LINE) / 2)}${centred(extra, at.x, at.y + (lines.length * LINE) / 2, ` fill="${MUTED}"`)}</g>`,
    );
  }

  // A numbered label's full text, under the drawing, as the canvas legend lists it.
  const legend: string[] = [];
  if (numbered.size) {
    const box = area.box();
    let y = box.y + box.height + 28;
    for (const [index, full] of [...numbered].sort((a, b) => a[0] - b[0])) {
      const line = `${index}  ${full}`;
      legend.push(
        `<text x="${n(box.x)}" y="${n(y)}" fill="${MUTED}">${esc(line)}</text>`,
      );
      area.add(box.x, y - 12, visualTextWidth(line), LINE);
      y += LINE + 2;
    }
  }

  const { svg, width, height } = svgDocument(area.box(), [
    ...stageLayer,
    ...zoneLayer,
    ...flowLayer,
    ...boxLayer,
    ...labelLayer,
    ...legend,
  ]);
  return {
    kind: "architecture",
    direction,
    sizing: "estimate",
    format: "svg",
    width,
    height,
    drawn: {
      zones: frames.length,
      boxes: boxes.length,
      flows: flowLayer.length,
      labels: labelLayer.length,
      ...(stageLayer.length ? { stages: stageLayer.length } : {}),
    },
    unrouted,
    svg,
  };
}

function marketectureSketch(input: LayoutReportInput): LayoutSketch {
  const layout = marketectureLayout(input).planned?.layout;
  const area = bounds();
  const sheet = layout?.sheet?.rect ?? layout?.bounds;
  if (sheet) area.add(sheet.x, sheet.y, sheet.width, sheet.height);
  const regions = (layout?.regions ?? []).filter(
    (region) => !MARKETECTURE_ROOTS.has(region.id),
  );
  const regionLayer = regions.map((region) => {
    const r = region.rect;
    area.add(r.x, r.y, r.width, r.height);
    const frameless = FRAMELESS.has(region.type);
    const frame = frameless
      ? ""
      : laneRect(
          r,
          ` rx="4" fill="${MUTED}" fill-opacity="0.07" stroke="#9ca3af"`,
        );
    const head = region.header ?? {
      x: r.x,
      y: r.y,
      width: r.width,
      height: 28,
    };
    const title = region.title
      ? fit(wrapLines(region.title, Math.max(0, head.width - 24)), 1)
          .map(
            (t) =>
              `<text x="${n(head.x + 12)}" y="${n(head.y + head.height / 2 + 4)}" font-weight="600"${frameless ? ` fill="${MUTED}"` : ""}>${esc(t)}</text>`,
          )
          .join("")
      : "";
    return `<g data-id="${esc(region.id)}">${frame}${title}</g>`;
  });
  const chevrons = (layout?.connectors ?? []).map(
    (c) => `<polygon points="${polyline(c.points)}" fill="#9ca3af"/>`,
  );
  const tiles = layout?.tiles ?? [];
  const tileLayer = tiles.map((tile) => {
    area.add(tile.rect.x, tile.rect.y, tile.rect.width, tile.rect.height);
    const frame =
      tile.size === "bullet"
        ? `<circle cx="${n(tile.rect.x + 4)}" cy="${n(tile.label.y + 8)}" r="2.5" fill="${INK}"/>`
        : laneRect(tile.rect, ' rx="6" fill="#ffffff" stroke="#374151"');
    const members = tile.members
      .map(
        (m) =>
          `${laneRect(m.rect, ' rx="3" fill="none" stroke="#d1d5db"')}<text x="${n(m.rect.x + 6)}" y="${n(m.rect.y + m.rect.height * 0.7)}" font-size="11">${esc(m.label)}</text>`,
      )
      .join("");
    const badges = tile.badges
      .map(
        (b) =>
          `${laneRect(b.rect, ' rx="8" fill="none" stroke="#9ca3af"')}<text x="${n(b.rect.x + b.rect.width / 2)}" y="${n(b.rect.y + b.rect.height * 0.7)}" text-anchor="middle" font-size="10" fill="${MUTED}">${esc(b.label)}</text>`,
      )
      .join("");
    return `<g data-id="${esc(tile.id)}">${frame}${placedLines(tile.lines, ' font-weight="600"')}${placedLines(tile.captionLines, ` fill="${MUTED}"`)}${members}${badges}</g>`;
  });
  const textLayer = [
    ...(layout?.captions ?? []),
    ...(layout?.badges ?? []),
  ].map((box) => {
    area.add(box.rect.x, box.rect.y, box.rect.width, box.rect.height);
    const frame =
      box.item === "badge"
        ? laneRect(box.rect, ' rx="8" fill="none" stroke="#9ca3af"')
        : "";
    return `<g data-id="${esc(box.id)}">${frame}${placedLines(box.lines, ` fill="${MUTED}"`)}</g>`;
  });
  const arrows = layout?.arrows ?? [];
  const arrowLayer = arrows.map((arrow) => {
    for (const p of arrow.points) area.add(p.x, p.y);
    return `<polyline data-id="${esc(arrow.id)}" points="${polyline(arrow.points)}" fill="none" stroke="${EDGE}" stroke-width="1.5" marker-end="url(#head)"/>`;
  });
  const labelLayer = arrows.flatMap((arrow) => {
    const label = arrow.label;
    if (!label?.text) return [];
    const r = label.rect;
    area.add(r.x, r.y, r.width, r.height);
    return [
      `<g data-id="${esc(arrow.id)}">${laneRect(r, ' rx="3" fill="#ffffff" fill-opacity="0.9"')}<text x="${n(label.x)}" y="${n(label.y + 4)}" text-anchor="middle">${esc(fit(wrapLines(label.text, Math.max(label.maxWidth, 8)), 1)[0] ?? "")}</text></g>`,
    ];
  });
  const { svg, width, height } = svgDocument(area.box(), [
    ...regionLayer,
    ...chevrons,
    ...tileLayer,
    ...textLayer,
    ...arrowLayer,
    ...labelLayer,
  ]);
  return {
    kind: "marketecture",
    direction: null,
    sizing: "estimate",
    format: "svg",
    width,
    height,
    drawn: {
      zones: regions.length,
      boxes: tiles.length,
      flows: arrows.length,
      labels: labelLayer.length,
    },
    unrouted: [...(layout?.unrouted ?? [])],
    svg,
  };
}

/**
 * The layout sketch of one checked diagram (what the layout report reads: `spec` and, for
 * architecture, `view`). Throws for a kind other than architecture and marketecture.
 */
export async function layoutSketch(
  input: LayoutReportInput,
  options: LayoutSketchOptions = {},
): Promise<LayoutSketch> {
  const kind = diagramKind(input.spec);
  if (kind === "architecture")
    return architectureSketch(
      options.detail && options.detail !== "faithful"
        ? withDetailLevel(input, options.detail)
        : input,
      options.direction ?? input.spec.layout.direction,
    );
  if (kind === "marketecture") return marketectureSketch(input);
  throw new Error(
    `The layout sketch covers ${LAYOUT_REPORT_KINDS.join(" and ")} diagrams, not ${kind}.`,
  );
}
