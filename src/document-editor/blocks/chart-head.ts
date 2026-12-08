/**
 * DG-176: a chart block's design head as the editor holds it, read from and written to the
 * YAML above the block's `---` line (`server/managed/chart-head.mjs` owns the grammar and its
 * diagnostics; this module gives the head defaults, writes it back, and turns a chart model
 * into the brand-ui `ChartSpec` that `AutoChart` draws). Pure: no React, no Atlas state.
 *
 * Only what differs from the defaults is written, so a block an author never styled keeps a
 * CSV-only body (as every block written before DG-176), and a block an LLM writes over MCP
 * reads back exactly as the editor would have written it.
 */
import { stringify } from "yaml";
import type {
  ChartSpec,
  ChartSpecAnnotation,
} from "@elabs-ai/components-charts";
import { stackShares } from "../../chart/chart-shares.mjs";
import {
  stackDomain,
  withoutValueAxis,
} from "../../chart/chart-value-scale.mjs";
import {
  csvNumber,
  type BlockChartType,
} from "../../../server/managed/document-references.mjs";
import {
  CHART_DIRECTIONS,
  CHART_HEAD_KEYS,
  CHART_KINDS,
  CHART_LEGEND_LAYOUTS,
  CHART_LEGEND_POSITIONS,
  CHART_LINE_STYLES,
  CHART_SERIES_LABELS,
  SCALE_TONES,
  chartColorToken,
} from "../../../server/managed/chart-head.mjs";

export type ChartOrientation = (typeof CHART_DIRECTIONS.orientation)[number];
export type ChartStacking = (typeof CHART_DIRECTIONS.stacking)[number];
export type ChartLayout = (typeof CHART_DIRECTIONS.layout)[number];
export type ChartSeriesLabels = (typeof CHART_SERIES_LABELS)[number];
export type ChartLegendPosition = (typeof CHART_LEGEND_POSITIONS)[number];
export type ChartLegendLayout = (typeof CHART_LEGEND_LAYOUTS)[number];
export type ChartLineStyle = (typeof CHART_LINE_STYLES)[number];
export type ChartKind = (typeof CHART_KINDS)[number];

export interface ChartSeriesStyle {
  /** The data column. */
  key: string;
  label?: string;
  /** A chart token number 1-12; unset: the palette's own order. */
  color?: number;
  labels?: ChartSeriesLabels;
}
export interface ChartReferenceLine {
  value: number;
  label?: string;
  style?: ChartLineStyle;
}
export interface ChartNote {
  at: { series?: string; category: string };
  text: string;
  /** Where the note sits relative to its point. */
  anchor?: "nw" | "ne" | "sw" | "se";
  arrow?: boolean;
}
export interface ChartHead {
  recipe?: string;
  direction: {
    orientation: ChartOrientation;
    stacking: ChartStacking;
    layout: ChartLayout;
  };
  series: ChartSeriesStyle[];
  /** `layout`: `row` is one line that wraps, at every width; `list` is one entry per line. */
  legend: {
    show: boolean;
    position: ChartLegendPosition;
    layout: ChartLegendLayout;
  };
  axes: { x: { title?: string }; y: { title?: string; ticks?: number } };
  reference: ChartReferenceLine[];
  notes: ChartNote[];
  patterns: boolean;
  /** A bar chart's one highlighted bar, by category. */
  hero?: string;
  dek?: string;
  source?: string;
  method?: string;
  description?: string;
  kind?: ChartKind;
  /** Passed to the spec as written (brand-ui's own keys). */
  variant?: string;
  curve?: string;
  nulls?: string;
  donut?: boolean;
  half?: boolean;
  emphasis?: string;
  sort?: string;
  group?: string;
  y2?: string;
  facet?: { by: string; columns?: number };
  annotations?: unknown[];
  analytics?: unknown[];
  /** `scale` only: thresholds on the axis. */
  markers?: ScaleMarker[];
  bracket?: { from: number; to: number; label?: string };
  stop?: { at: number; label?: string };
  break?: { after: number };
  ticks?: ScaleTick[];
  unit?: string;
  /** Settings the head grammar does not know, kept as written so a save does not drop them. */
  extra?: Record<string, unknown>;
}
export interface ScaleMarker {
  at: number;
  label?: string;
  callout?: string;
}
export interface ScaleTick {
  at: number;
  label?: string;
}
export type ScaleTone = (typeof SCALE_TONES)[number];

export const DEFAULT_CHART_HEAD: ChartHead = Object.freeze({
  direction: { orientation: "vertical", stacking: "none", layout: "single" },
  series: [],
  legend: { show: true, position: "top", layout: "row" },
  axes: { x: {}, y: {} },
  reference: [],
  notes: [],
  patterns: false,
}) as ChartHead;

const isMapping = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() !== "" ? v : undefined;
/** A category as written: text, or a number (`hero: 2025`) read as its text. */
const categoryOf = (v: unknown): string | undefined =>
  typeof v === "number" && Number.isFinite(v) ? String(v) : str(v);
const oneOf = <T extends string>(
  v: unknown,
  allowed: readonly T[],
): T | undefined =>
  typeof v === "string" && (allowed as readonly string[]).includes(v)
    ? (v as T)
    : undefined;

/** The head as the editor holds it: the raw mapping with defaults filled and bad values dropped. */
export function readChartHead(raw: Record<string, unknown> | null): ChartHead {
  const head: ChartHead = {
    ...DEFAULT_CHART_HEAD,
    direction: { ...DEFAULT_CHART_HEAD.direction },
    legend: { ...DEFAULT_CHART_HEAD.legend },
    axes: { x: {}, y: {} },
    series: [],
    reference: [],
    notes: [],
  };
  if (!raw) return head;
  head.recipe = str(raw.recipe);
  if (isMapping(raw.direction)) {
    head.direction.orientation =
      oneOf(raw.direction.orientation, CHART_DIRECTIONS.orientation) ??
      head.direction.orientation;
    head.direction.stacking =
      oneOf(raw.direction.stacking, CHART_DIRECTIONS.stacking) ??
      head.direction.stacking;
    head.direction.layout =
      oneOf(raw.direction.layout, CHART_DIRECTIONS.layout) ??
      head.direction.layout;
  }
  if (Array.isArray(raw.series))
    for (const entry of raw.series) {
      if (!isMapping(entry) || typeof entry.key !== "string") continue;
      const token = chartColorToken(entry.color);
      const style: ChartSeriesStyle = { key: entry.key };
      if (str(entry.label)) style.label = entry.label as string;
      if (token) style.color = Number(/--chart-(\d+)/.exec(token)![1]);
      const labels = oneOf(entry.labels, CHART_SERIES_LABELS);
      if (labels) style.labels = labels;
      head.series.push(style);
    }
  if (isMapping(raw.legend)) {
    if (typeof raw.legend.show === "boolean")
      head.legend.show = raw.legend.show;
    head.legend.position =
      oneOf(raw.legend.position, CHART_LEGEND_POSITIONS) ??
      head.legend.position;
    head.legend.layout =
      oneOf(raw.legend.layout, CHART_LEGEND_LAYOUTS) ?? head.legend.layout;
  }
  if (isMapping(raw.axes)) {
    if (isMapping(raw.axes.x) && str(raw.axes.x.title))
      head.axes.x.title = raw.axes.x.title as string;
    if (isMapping(raw.axes.y)) {
      if (str(raw.axes.y.title)) head.axes.y.title = raw.axes.y.title as string;
      if (
        typeof raw.axes.y.ticks === "number" &&
        Number.isInteger(raw.axes.y.ticks) &&
        raw.axes.y.ticks >= 2 &&
        raw.axes.y.ticks <= 12
      )
        head.axes.y.ticks = raw.axes.y.ticks;
    }
  }
  const references = Array.isArray(raw.reference)
    ? raw.reference
    : raw.reference !== undefined
      ? [raw.reference]
      : [];
  for (const line of references) {
    if (!isMapping(line) || typeof line.value !== "number") continue;
    const ref: ChartReferenceLine = { value: line.value };
    if (str(line.label)) ref.label = line.label as string;
    const style = oneOf(line.style, CHART_LINE_STYLES);
    if (style) ref.style = style;
    head.reference.push(ref);
  }
  if (Array.isArray(raw.notes))
    for (const note of raw.notes) {
      if (
        !isMapping(note) ||
        typeof note.text !== "string" ||
        !isMapping(note.at) ||
        categoryOf(note.at.category) === undefined
      )
        continue;
      const n: ChartNote = {
        at: { category: categoryOf(note.at.category)! },
        text: note.text,
      };
      if (str(note.at.series)) n.at.series = note.at.series as string;
      const anchor = oneOf(note.anchor, ["nw", "ne", "sw", "se"] as const);
      if (anchor) n.anchor = anchor;
      if (typeof note.arrow === "boolean") n.arrow = note.arrow;
      head.notes.push(n);
    }
  if (raw.patterns === true) head.patterns = true;
  head.hero = categoryOf(raw.hero);
  head.dek = str(raw.dek);
  head.source = str(raw.source);
  head.method = str(raw.method);
  head.description = str(raw.description);
  head.kind = oneOf(raw.kind, CHART_KINDS);
  head.variant = str(raw.variant);
  head.curve = str(raw.curve);
  head.nulls = str(raw.nulls);
  if (typeof raw.donut === "boolean") head.donut = raw.donut;
  if (typeof raw.half === "boolean") head.half = raw.half;
  head.emphasis = str(raw.emphasis);
  head.sort = str(raw.sort);
  head.group = str(raw.group);
  head.y2 = str(raw.y2);
  if (isMapping(raw.facet) && typeof raw.facet.by === "string") {
    head.facet = { by: raw.facet.by };
    if (typeof raw.facet.columns === "number")
      head.facet.columns = raw.facet.columns;
  }
  if (Array.isArray(raw.annotations)) head.annotations = raw.annotations;
  if (Array.isArray(raw.analytics)) head.analytics = raw.analytics;
  const atList = (value: unknown) =>
    Array.isArray(value)
      ? value
          .filter(
            (e): e is Record<string, unknown> =>
              isMapping(e) && typeof e.at === "number" && Number.isFinite(e.at),
          )
          .map((e) => {
            const out: ScaleMarker = { at: e.at as number };
            if (str(e.label)) out.label = e.label as string;
            if (str(e.callout)) out.callout = e.callout as string;
            return out;
          })
      : undefined;
  const markers = atList(raw.markers);
  if (markers?.length) head.markers = markers;
  const ticks = atList(raw.ticks);
  if (ticks?.length)
    head.ticks = ticks.map(({ at, label }) => (label ? { at, label } : { at }));
  if (
    isMapping(raw.bracket) &&
    typeof raw.bracket.from === "number" &&
    typeof raw.bracket.to === "number"
  ) {
    head.bracket = { from: raw.bracket.from, to: raw.bracket.to };
    if (str(raw.bracket.label))
      head.bracket.label = raw.bracket.label as string;
  }
  if (isMapping(raw.stop) && typeof raw.stop.at === "number") {
    head.stop = { at: raw.stop.at };
    if (str(raw.stop.label)) head.stop.label = raw.stop.label as string;
  }
  if (isMapping(raw.break) && typeof raw.break.after === "number")
    head.break = { after: raw.break.after };
  head.unit = str(raw.unit);
  const extra = Object.entries(raw).filter(
    ([key]) => !(CHART_HEAD_KEYS as readonly string[]).includes(key),
  );
  if (extra.length) head.extra = Object.fromEntries(extra);
  return head;
}

/** The head as YAML, only what differs from the defaults; "" for an unstyled chart. */
export function writeChartHead(head: ChartHead): string {
  const out: Record<string, unknown> = {};
  if (head.recipe) out.recipe = head.recipe;
  const d = head.direction;
  const direction: Record<string, string> = {};
  if (d.orientation !== "vertical") direction.orientation = d.orientation;
  if (d.stacking !== "none") direction.stacking = d.stacking;
  if (d.layout !== "single") direction.layout = d.layout;
  if (Object.keys(direction).length) out.direction = direction;
  const series = head.series
    .map((s) => {
      const entry: Record<string, unknown> = { key: s.key };
      if (s.label) entry.label = s.label;
      if (s.color) entry.color = s.color;
      if (s.labels && s.labels !== "none") entry.labels = s.labels;
      return entry;
    })
    .filter((entry) => Object.keys(entry).length > 1);
  if (series.length) out.series = series;
  if (
    !head.legend.show ||
    head.legend.position !== "top" ||
    head.legend.layout !== "row"
  )
    out.legend = {
      ...(head.legend.show ? {} : { show: false }),
      ...(head.legend.position !== "top"
        ? { position: head.legend.position }
        : {}),
      ...(head.legend.layout !== "row" ? { layout: head.legend.layout } : {}),
    };
  const axes: Record<string, unknown> = {};
  if (head.axes.x.title) axes.x = { title: head.axes.x.title };
  if (head.axes.y.title || head.axes.y.ticks)
    axes.y = {
      ...(head.axes.y.title ? { title: head.axes.y.title } : {}),
      ...(head.axes.y.ticks ? { ticks: head.axes.y.ticks } : {}),
    };
  if (Object.keys(axes).length) out.axes = axes;
  if (head.reference.length) out.reference = head.reference;
  if (head.notes.length) out.notes = head.notes;
  if (head.patterns) out.patterns = true;
  for (const key of [
    "hero",
    "dek",
    "source",
    "method",
    "description",
    "kind",
    "variant",
    "curve",
    "nulls",
    "donut",
    "half",
    "emphasis",
    "sort",
    "group",
    "y2",
    "facet",
    "annotations",
    "analytics",
    "markers",
    "bracket",
    "stop",
    "break",
    "ticks",
    "unit",
  ] as const) {
    const value = head[key];
    if (value !== undefined && value !== false && value !== "")
      out[key] = value;
  }
  Object.assign(out, head.extra);
  if (!Object.keys(out).length) return "";
  return stringify(out, { lineWidth: 0 });
}

/** A chart body from its head and its CSV: the YAML, a `---` line, the CSV; or the CSV alone. */
export function writeChartBody(head: ChartHead, csv: string): string {
  const yaml = writeChartHead(head);
  const data = csv.replace(/\s+$/, "");
  if (yaml === "") return data;
  return `${yaml.replace(/\s+$/, "")}\n---\n${data}`;
}

/** The CSV text of a header and rows (fields with commas or quotes are quoted). */
export function writeChartCsv(header: string[], rows: string[][]): string {
  const field = (v: string) =>
    /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  return [header, ...rows].map((r) => r.map(field).join(",")).join("\n");
}

/** What a chart model gives the spec builder. */
export interface ChartSpecInput {
  type: BlockChartType | null;
  title: string;
  header: string[];
  rows: string[][];
  head: ChartHead;
}

/** The brand-ui spec types a block type maps to; null for the kpi drawing. */
export function specTypeOf(type: BlockChartType): ChartSpec["type"] | null {
  if (type === "kpi") return null;
  if (type === "donut") return "pie";
  if (type === "scale") return "bar";
  return type;
}

/** One segment of a `scale` chart, as its `Segment,From,To,Tone` row reads. */
export interface ScaleSegment {
  /** The CSV row the segment comes from (the series key is `s<index>`). */
  index: number;
  label: string;
  from: number;
  to: number;
  /** A tone name or a chart token number as text ("3"). */
  tone: ScaleTone | string;
  /** The optional fifth column: `hatch` for a striped segment. */
  fill: "solid" | "hatch";
}

/** The colour a scale tone draws with (a series colour token number also works). */
export function scaleToneColor(tone: string): string {
  const token = chartColorToken(tone);
  if (token) return token;
  switch (tone) {
    case "positive":
      return "var(--success)";
    case "warning":
      return "var(--warning)";
    case "negative":
      return "var(--destructive)";
    default:
      return "var(--chart-mono-4)";
  }
}

/** The segments of a scale chart from its CSV rows; a row without numbers is left out. */
export function scaleSegmentsOf(
  header: string[],
  rows: string[][],
): ScaleSegment[] {
  if (header.length < 3) return [];
  const out: ScaleSegment[] = [];
  rows.forEach((row, index) => {
    const from = csvNumber(row[1] ?? "");
    const to = csvNumber(row[2] ?? "");
    if (from === null || to === null || to <= from) return;
    const tone = row[3]?.trim() ?? "";
    out.push({
      index,
      label: row[0] ?? "",
      from,
      to,
      tone:
        (SCALE_TONES as readonly string[]).includes(tone) ||
        chartColorToken(tone)
          ? tone
          : "neutral",
      fill: row[4]?.trim() === "hatch" ? "hatch" : "solid",
    });
  });
  return out.sort((a, b) => a.from - b.from);
}

/**
 * The display mapping of a scale with an axis break: values up to `after` keep their length,
 * the rest is compressed so the part beyond the break takes 60 % of the part before it.
 */
export function scaleDisplay(
  head: ChartHead,
  max: number,
): (value: number) => number {
  const after = head.break?.after;
  if (after === undefined || after <= 0 || after >= max) return (v) => v;
  const k = (after * 0.6) / (max - after);
  return (v) => (v <= after ? v : after + (v - after) * k);
}

/** A scale's spec: one stacked horizontal row, one series per segment, display lengths. */
function scaleSpecOf(input: ChartSpecInput): ChartSpec | null {
  const segments = scaleSegmentsOf(input.header, input.rows);
  if (segments.length === 0) return null;
  const max = Math.max(...segments.map((s) => s.to), input.head.stop?.at ?? 0);
  const display = scaleDisplay(input.head, max);
  // The row's series are the segments in axis order, with a transparent spacer for every gap
  // (before a first segment that starts above 0, between two that do not touch), so the stack
  // and the overlay share one basis: the display length from 0.
  const row: Record<string, unknown> = { scale: "" };
  const series: { key: string; label?: string; color?: string }[] = [];
  let at = 0;
  for (const s of segments) {
    const from = Math.max(s.from, at);
    if (display(from) > display(at)) {
      row[`g${s.index}`] = display(from) - display(at);
      series.push({ key: `g${s.index}`, color: "transparent" });
    }
    if (s.to <= from) continue;
    row[`s${s.index}`] = display(s.to) - display(from);
    series.push({
      key: `s${s.index}`,
      label: s.label,
      color: scaleToneColor(s.tone),
    });
    at = s.to;
  }
  // A stop beyond the last segment: a trailing spacer to it, so the percent stack ends where
  // the overlay's axis does.
  if (display(max) > display(at)) {
    row.gEnd = display(max) - display(at);
    series.push({ key: "gEnd", color: "transparent" });
  }
  return {
    type: "bar",
    data: [row],
    x: "scale",
    series,
    orientation: "horizontal",
    stacked: "percent",
    legend: false,
    description: input.head.description || input.title || undefined,
  };
}

/**
 * The brand-ui legend of a head, for the spec and for the composed bar chart alike. brand-ui's
 * own default is a row on a wide chart and a list on one narrower than 480 px (a Half or Card
 * width, a grid column), so the arrangement is always passed, as one value for every width:
 * `row` is brand-ui's `row`, `list` its `stack`. A dual-axis chart keeps brand-ui's split legend
 * (one row per value axis) for `row`. brand-ui still moves a `right` legend to the top on a
 * narrow chart.
 */
export function chartLegendOf(
  head: ChartHead,
  specType?: ChartSpec["type"],
): ChartSpec["legend"] {
  if (!head.legend.show) return false;
  const { position, layout } = head.legend;
  if (layout === "list") return { position, layout: "stack" };
  if (specType === "dual-axis") return { position };
  return { position, layout: "row" };
}

function amountAt(row: Record<string, unknown>, key: string): number {
  const amount = row[key];
  return typeof amount === "number" ? amount : 0;
}

/** The plotting rows contain shares and their band edges. The source row is kept for readout. */
export function percentAreaOf(spec: ChartSpec) {
  const series = spec.series.map((entry, index) => {
    const { key, label, color } =
      typeof entry === "string" ? { key: entry } : entry;
    return {
      key,
      label,
      color,
      shareKey: `share${index}`,
      lowKey: `edge${index}`,
      highKey: `edge${index + 1}`,
    };
  });
  const data: Record<string, unknown>[] = [];
  for (const source of spec.data) {
    const result = stackShares(series.map(({ key }) => amountAt(source, key)));
    if (result?.kind === "negative") return null;
    const period = source[spec.x];
    const date =
      typeof period === "string" && /^\d{4}-\d{2}-\d{2}/.test(period)
        ? new Date(period)
        : null;
    const row: Record<string, unknown> = {
      period: date && !Number.isNaN(date.getTime()) ? date : period,
      source,
    };
    if (result?.kind === "shares") {
      series.forEach(({ shareKey, lowKey, highKey }, index) => {
        row[shareKey] = result.shares[index];
        row[lowKey] = result.edges[index];
        row[highKey] = result.edges[index + 1];
      });
    }
    data.push(row);
  }
  return { data, series };
}

/**
 * The brand-ui `ChartSpec` of a chart: the CSV as rows keyed by the header, the head as the
 * spec's design. Null when the type has no spec drawing (`kpi`) or there is nothing to draw.
 */
export function chartSpecOf(input: ChartSpecInput): ChartSpec | null {
  const { type, header, rows, head } = input;
  if (!type || header.length < 1) return null;
  const specType = specTypeOf(type);
  if (!specType) return null;
  if (type === "scale") return scaleSpecOf(input);
  const x = header[0]!;
  const numericType = ![
    "heatmap",
    "calendar",
    "choropleth",
    "treemap",
    "bump",
    "candlestick",
  ].includes(specType);
  const data = rows
    .filter((r) => r.length === header.length)
    .map((r) => {
      const row: Record<string, unknown> = {};
      header.forEach((name, k) => {
        const n = csvNumber(r[k]);
        row[name] =
          k === 0 && specType !== "scatter"
            ? r[k]
            : numericType && n !== null
              ? n
              : (n ?? r[k]);
      });
      return row;
    });
  if (data.length === 0) return null;
  const styleOf = new Map(head.series.map((s) => [s.key, s]));
  // A heatmap is long data: a row label, a column label, then the value (the one series).
  const seriesKeys =
    specType === "heatmap" && header.length >= 3
      ? [header[header.length - 1]!]
      : header.slice(1);
  const series = seriesKeys.map((key) => {
    const s = styleOf.get(key);
    const entry: { key: string; label?: string; color?: string } = { key };
    if (s?.label) entry.label = s.label;
    if (s?.color) entry.color = `var(--chart-${s.color})`;
    return entry;
  });
  const spec: ChartSpec = {
    type: specType,
    data,
    x,
    series,
    // The figure draws the title, dek, caption, source and method itself (`ChartBlock`), so
    // the spec carries none of them (AutoChart would draw a second title and source line);
    // the title stays the drawing's accessible description when no alt text is written.
    description: head.description || input.title || undefined,
    legend: chartLegendOf(head, specType),
  };
  if (specType === "scatter")
    spec.xType = data.every((row) => typeof row[x] === "number")
      ? "number"
      : "time";
  if (type === "donut" || head.donut) spec.donut = true;
  if (head.half) spec.half = true;
  if (head.direction.orientation === "horizontal")
    spec.orientation = "horizontal";
  if (head.direction.stacking === "stacked") spec.stacked = true;
  else if (head.direction.stacking === "percent") spec.stacked = "percent";
  else if (head.direction.stacking === "diverging") spec.stacked = "diverging";
  if (head.direction.layout === "multiples" && head.facet)
    spec.facet = {
      by: head.facet.by,
      columns: head.facet.columns,
    } as ChartSpec["facet"];
  // Line and area value labels (brand-ui RM-110); a bar's value labels are the Bar prop the
  // chart view sets from the head itself (`chart-spec-view.tsx`), not a spec field.
  const valueLabels = head.series.some((s) => s.labels && s.labels !== "none");
  if (valueLabels && (specType === "line" || specType === "area"))
    spec.labels = { values: { placement: "last" } };
  if (head.axes.x.title || head.axes.y.title || head.axes.y.ticks)
    spec.axes = {
      ...(head.axes.x.title ? { x: { title: head.axes.x.title } } : {}),
      ...(head.axes.y.title || head.axes.y.ticks
        ? {
            y: {
              ...(head.axes.y.title ? { title: head.axes.y.title } : {}),
              ...(head.axes.y.ticks ? { tickCount: head.axes.y.ticks } : {}),
            },
          }
        : {}),
    } as ChartSpec["axes"];
  if (head.kind) spec.kind = head.kind;
  if (head.emphasis) spec.emphasis = head.emphasis as ChartSpec["emphasis"];
  if (head.curve) spec.curve = head.curve as ChartSpec["curve"];
  if (head.nulls) spec.nulls = head.nulls as ChartSpec["nulls"];
  if (head.variant) spec.variant = head.variant as ChartSpec["variant"];
  if (head.sort) spec.sort = head.sort as ChartSpec["sort"];
  if (head.group) spec.group = head.group;
  if (head.y2) spec.y2 = head.y2;
  if (head.analytics) spec.analytics = head.analytics as ChartSpec["analytics"];
  // Reference lines and notes become brand-ui annotations in data units: the value axis is
  // `y` upright and `x` on a horizontal chart (the drawn axes, as the library reads them).
  const percentArea = specType === "area" && spec.stacked === "percent";
  const horizontal = spec.orientation === "horizontal" && !percentArea;
  const annotations: ChartSpecAnnotation[] = [];
  for (const line of head.reference)
    annotations.push({
      kind: "line",
      ...(horizontal
        ? { x: line.value }
        : { y: percentArea ? line.value / 100 : line.value }),
      label: line.label,
      style: line.style ?? "dashed",
      ink: "foreground",
    } as ChartSpecAnnotation);
  // How far a note on a labelled bar starts past the bar's end, in data units.
  const largest = Math.max(
    0,
    ...data.flatMap((row) =>
      series.map((s) => {
        const v = row[s.key];
        return typeof v === "number" ? Math.abs(v) : 0;
      }),
    ),
  );
  const step = largest * 0.14;
  const labelled = (key: string | undefined) =>
    head.series.some((s) => s.key === key && s.labels === "outside");
  for (const note of head.notes) {
    const seriesKey = note.at.series ?? header[1];
    // A scatter's x is a number in the data and a string in the note.
    const row = data.find((r) => String(r[x]) === note.at.category);
    if (!row || !seriesKey) continue;
    let value = row[seriesKey];
    if (percentArea) {
      const index = seriesKeys.indexOf(seriesKey);
      const result = stackShares(seriesKeys.map((key) => amountAt(row, key)));
      value =
        index >= 0 && result?.kind === "shares"
          ? result.edges[index + 1]
          : undefined;
    }
    if (typeof value !== "number") continue;
    // The point's category as the data holds it (a number on a scatter's x).
    const category = (row![x] as string | number) ?? note.at.category;
    const point = horizontal
      ? { x: value, y: category }
      : { x: category, y: value };
    // A bar's value label sits just past its end: the note starts a step further out, its
    // arrow back at the bar, so the two never print over each other.
    const lift = specType === "bar" && labelled(seriesKey) ? step : 0;
    const out = value < 0 ? value - lift : value + lift;
    const at = horizontal ? { x: out, y: category } : { x: category, y: out };
    annotations.push({
      kind: "text",
      ...at,
      text: note.text,
      anchor: note.anchor ?? (horizontal ? "sw" : "se"),
      color: "muted",
      connector: { to: point, arrow: note.arrow ?? true },
    } as ChartSpecAnnotation);
  }
  if (Array.isArray(head.annotations))
    annotations.push(...(head.annotations as ChartSpecAnnotation[]));
  if (annotations.length) spec.annotations = annotations;
  // A stack of amounts needs to span the sums: the library makes the axis of a stacked area and of
  // standing stacked bars for the single values. The percent view pins its scale to shares.
  const stackedColumns =
    specType === "bar" &&
    spec.stacked === true &&
    !horizontal &&
    spec.y2 === undefined &&
    spec.axes?.y?.domain === undefined;
  if ((specType === "area" && spec.stacked) || stackedColumns)
    spec.axes = {
      ...spec.axes,
      y: {
        ...spec.axes?.y,
        domain: percentArea
          ? [0, 1]
          : stackDomain(
              data.map((row) => seriesKeys.map((key) => row[key])),
              annotations.flatMap((mark) =>
                Object.entries(mark)
                  .filter(([key]) => ["y", "y1", "y2"].includes(key))
                  .map(([, value]) => value),
              ),
            ),
      },
    };
  return withoutValueAxis(spec);
}
