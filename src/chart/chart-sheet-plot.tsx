/**
 * DG-555: the drawing of a chart sheet's chart part. The one module of the sheet that imports
 * the chart library, so `chart-sheet.tsx` loads it lazily and the library stays out of the main
 * bundle (as `document-editor/blocks/chart-block.tsx` does).
 *
 * It draws the model (`chart-sheet-model.mjs`) and decides nothing about the chart:
 * - form `line`: one library `LineChart` per panel in a grid (or one chart with every series),
 *   the axis pinned to the model's scale. The marks (reference line, its shade and label,
 *   ranges, notes) are drawn here inside the chart's plot, because the library's own reference
 *   line cannot put its label under the line.
 * - a form the library's general drawing takes: `AutoChart`.
 * - any other form: a quiet "not drawn yet" state.
 *
 * Hover (form `line`): the pointer snaps to the nearest point on x; a hairline and a dot mark
 * that x in every panel at once, each panel writes its own value there in place of its last
 * value, and the panel under the pointer shows a tooltip (the x value, each series' value, and
 * how far it is from a reference line). A focused panel moves the point with the arrow keys
 * (Home, End, Escape); a touch sets it by tap or drag. The tooltip is said once, in a polite
 * live region. The hovered x index is held here and the marker is drawn here: the library's
 * own tooltip follows one chart's pointer and cannot be moved by keys, write a panel's value
 * in its header or stand still while a reference line is dragged. Nothing hovers on paper.
 *
 * Editing: with `onMarkValue`, a reference line is dragged up and down and reports whole
 * units; the drag is followed on the window, because a changed axis draws a new chart.
 */
import {
  Component,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  AutoChart,
  ChartConfigProvider,
  Grid,
  HaloText,
  Line,
  LineChart,
  StaticChartPreviewProvider,
  useChart,
  XAxis,
  YAxis,
  type ChartSpec,
  type ChartSpecAnnotation,
  type ChartType,
} from "@elabs-ai/components-charts";
import {
  heightScale,
  nearestPointIndex,
  sheetHover,
  type ChartSheetModel,
  type SheetHover,
  type SheetPanel,
  type SheetSeries,
} from "./chart-sheet-model.mjs";
import {
  isSheetSelected as isSelected,
  SHEET_INK,
  SHEET_SELECTED_RING,
  type ChartSheetSelection,
} from "./chart-sheet-shared";

/** The height of the chart's box, in pixels: a panel, and one chart at each width. */
const PANEL_HEIGHT = 144;
const SINGLE_HEIGHT = { full: 360, column: 320, phone: 260 } as const;
/** A small chart (DG-562: a quarter- or third-wide chart part) is as low as a panel. */
const singleHeight = (model: ChartSheetModel) =>
  model.plot.small ? PANEL_HEIGHT : SINGLE_HEIGHT[model.width];
/** The height of one drawing, at the height of its row (DG-562). */
const drawnHeight = (model: ChartSheetModel) =>
  Math.round(
    (model.plot.split ? PANEL_HEIGHT : singleHeight(model)) *
      heightScale(model.rowHeight),
  );

/**
 * The line form's curve: straight unless the chart's `design` picks another
 * (chart-design-options.mjs, "Line shape"). The sheet draws the line form itself, and a
 * straight line between the samples claims nothing the data does not hold.
 */
const lineCurve = (model: ChartSheetModel) => {
  const curve = model.form.design.curve;
  return curve === "monotone" || curve === "step" ? curve : "linear";
};

export interface ChartSheetPlotProps {
  model: ChartSheetModel;
  /** Drawn for paper, or for a reader who asked for less motion: nothing animates. */
  still: boolean;
  selected?: ChartSheetSelection | null;
  onSelect?: (selection: ChartSheetSelection) => void;
  /** False on paper: nothing follows a pointer or a key. */
  interactive?: boolean;
  /** Given, a reference line is dragged up and down; called with whole units while it moves. */
  onMarkValue?: (id: string, value: number) => void;
  /** The drag of a reference line ended. */
  onMarkDragEnd?: (id: string) => void;
}

/** The hovered point: the x value's number, the panel it is told about, and what set it. */
interface HoverState {
  index: number;
  panelKey: string;
  by: "pointer" | "touch" | "key";
}
/** Where the tooltip stands, in pixels from its panel's corner. */
interface TooltipAnchor {
  panelKey: string;
  left: number;
  top: number;
  side: "left" | "right";
}
interface PlotState {
  /** Hover is on: not on paper, and no reference line is being dragged. */
  hovers: boolean;
  hover: HoverState | null;
  setHover: (next: HoverState | null) => void;
  setAnchor: (next: TooltipAnchor) => void;
  /** Starts the drag of a reference line; absent when the sheet is not edited. */
  beginDrag?: (drag: {
    id: string;
    value: number;
    clientY: number;
    unitsPerPixel: number;
    domain: readonly [number, number];
  }) => void;
}
const PlotContext = createContext<PlotState>({
  hovers: false,
  hover: null,
  setHover: () => {},
  setAnchor: () => {},
});

/** A date cell (`2026`, `2026-01`, `2026-01-31`) as a local date. */
function dateOf(text: string): Date {
  const [year, month = "1", day = "1"] = text.split("-");
  return new Date(Number(year), Number(month) - 1, Number(day));
}

/** An x value as the library's scale reads it. */
function xOf(
  type: ChartSheetModel["plot"]["x"]["type"],
  value: unknown,
): unknown {
  return type === "date" && typeof value === "string" ? dateOf(value) : value;
}

/** A text broken into lines of at most `chars` characters, `max` lines at most. */
function wrap(text: string, chars: number, max: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (line && `${line} ${word}`.length > chars) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  if (lines.length <= max) return lines;
  return [...lines.slice(0, max - 1), `${lines[max - 1]}…`];
}

interface MarksProps {
  panel: SheetPanel;
  xType: ChartSheetModel["plot"]["x"]["type"];
  selected?: ChartSheetSelection | null;
  onSelect?: (selection: ChartSheetSelection) => void;
}

/** A pixel position on the x axis of the chart this is drawn in. */
function useX(xType: MarksProps["xType"]) {
  const { xScale, xValueToPosition } = useChart();
  // The library types every x scale as a time scale; a band scale also has a band's width.
  const scale = xScale as unknown as {
    (value: unknown): number | undefined;
    bandwidth?: () => number;
  };
  const band = scale.bandwidth?.() ?? 0;
  const at = (raw: unknown): number | null => {
    const value = xOf(xType, raw);
    const position = scale(xValueToPosition ? xValueToPosition(value) : value);
    return typeof position === "number" && Number.isFinite(position)
      ? position
      : null;
  };
  return { at, band };
}

/** A click on a mark selects it, and not the panel under it. */
function markHandlers(
  id: string,
  onSelect: MarksProps["onSelect"],
): { onClick?: (event: MouseEvent) => void; style?: { cursor: string } } {
  if (!onSelect) return {};
  return {
    onClick: (event) => {
      event.stopPropagation();
      onSelect({ kind: "mark", id });
    },
    style: { cursor: "pointer" },
  };
}

/** Under the data lines: the shade of a reference line, and the ranges. */
function MarksUnder({ panel, xType, selected, onSelect }: MarksProps) {
  const { yScale, innerWidth, innerHeight } = useChart();
  const { at, band } = useX(xType);
  return (
    <g data-part="chart-marks-under" style={{ fontFamily: "inherit" }}>
      {panel.marks.referenceLines.map((line) => {
        if (line.shade === "off") return null;
        const y = yScale(line.value) ?? 0;
        const top = line.shade === "below" ? y : 0;
        const height = line.shade === "below" ? innerHeight - y : y;
        if (height <= 0) return null;
        return (
          <rect
            key={line.id}
            data-part="chart-shade"
            data-shade={line.shade}
            x={0}
            y={top}
            width={innerWidth}
            height={height}
            fill={SHEET_INK.mark}
            opacity={0.05}
          />
        );
      })}
      {panel.marks.ranges.map((range) => {
        const on = isSelected(selected, "mark", range.id);
        let box: { x: number; y: number; width: number; height: number };
        if (range.axis === "y") {
          const from = yScale(Number(range.from)) ?? 0;
          const to = yScale(Number(range.to)) ?? 0;
          box = {
            x: 0,
            y: Math.min(from, to),
            width: innerWidth,
            height: Math.abs(from - to),
          };
        } else {
          const from = at(range.from);
          const to = at(range.to);
          if (from === null || to === null) return null;
          box = {
            x: Math.min(from, to),
            y: 0,
            width: Math.abs(to - from) + band,
            height: innerHeight,
          };
        }
        return (
          <g
            key={range.id}
            data-part="chart-range"
            data-mark={range.id}
            {...markHandlers(range.id, onSelect)}
          >
            <rect
              {...box}
              fill={SHEET_INK.mark}
              opacity={0.07}
              stroke={on ? SHEET_INK.mark : "none"}
              strokeWidth={on ? 2 : 0}
            />
            {range.showLabel && range.label ? (
              <HaloText
                x={box.x + 4}
                y={box.y + 12}
                fontSize={11}
                fill={SHEET_INK.muted}
              >
                {range.label}
              </HaloText>
            ) : null}
          </g>
        );
      })}
    </g>
  );
}

/** Over the data lines: the reference lines with their labels, and the notes. */
function MarksOver({ panel, xType, selected, onSelect }: MarksProps) {
  const { yScale, innerWidth } = useChart();
  const { at, band } = useX(xType);
  const { beginDrag } = useContext(PlotContext);
  /** Pressing a reference line selects it and starts its drag. */
  const press = (id: string, value: number) =>
    beginDrag
      ? (event: ReactPointerEvent<SVGGElement>) => {
          if (event.button !== 0) return;
          const [low, high] = panel.y.domain;
          const from = yScale(low) ?? 0;
          const to = yScale(high) ?? 0;
          const box = event.currentTarget.ownerSVGElement;
          // The drawing may be scaled to its box: a pixel of the screen in units of the axis.
          const drawn = box?.viewBox.baseVal.height || 0;
          const shown = box?.getBoundingClientRect().height || 0;
          const scale = drawn > 0 && shown > 0 ? drawn / shown : 1;
          if (from === to) return;
          event.preventDefault();
          // The press is the line's: it does not also set the hovered point.
          event.stopPropagation();
          onSelect?.({ kind: "mark", id });
          beginDrag({
            id,
            value,
            clientY: event.clientY,
            unitsPerPixel: (Math.abs(high - low) / Math.abs(from - to)) * scale,
            domain: [low, high],
          });
        }
      : undefined;
  return (
    <g data-part="chart-marks-over" style={{ fontFamily: "inherit" }}>
      {panel.marks.referenceLines.map((line) => {
        const y = yScale(line.value) ?? 0;
        const on = isSelected(selected, "mark", line.id);
        return (
          <g
            key={line.id}
            data-part="chart-reference-line"
            data-mark={line.id}
            data-label-side={line.labelSide}
            data-value={line.value}
            {...markHandlers(line.id, onSelect)}
            onPointerDown={press(line.id, line.value)}
            style={
              onSelect
                ? { cursor: beginDrag ? "ns-resize" : "pointer" }
                : undefined
            }
          >
            {/* A wide, unseen line: the pointer's target. */}
            {onSelect ? (
              <line
                x1={0}
                x2={innerWidth}
                y1={y}
                y2={y}
                stroke="transparent"
                strokeWidth={12}
              />
            ) : null}
            <line
              x1={0}
              x2={innerWidth}
              y1={y}
              y2={y}
              stroke={SHEET_INK.mark}
              strokeWidth={on ? 2 : 1}
              strokeDasharray={on ? undefined : "4 3"}
            />
            {line.showLabel && line.text ? (
              <HaloText
                data-part="chart-reference-label"
                x={innerWidth}
                y={line.labelSide === "below" ? y + 14 : y - 5}
                textAnchor="end"
                fontSize={11}
                fontWeight={600}
                fill={SHEET_INK.mark}
              >
                {line.text}
              </HaloText>
            ) : null}
          </g>
        );
      })}
      {panel.marks.notes.map((note) => {
        const start = at(note.x);
        if (start === null) return null;
        const x = start + band / 2;
        const y = yScale(note.y) ?? 0;
        const right = x > innerWidth * 0.55;
        const room = Math.max(60, right ? x : innerWidth - x);
        const lines = wrap(note.text, Math.floor(room / 5.8), 3);
        // Over the point where there is room, else under it.
        const over = y - 10 - lines.length * 13 > 0;
        const first = over ? y - 10 - (lines.length - 1) * 13 : y + 20;
        return (
          <g
            key={note.id}
            data-part="chart-note"
            data-mark={note.id}
            {...markHandlers(note.id, onSelect)}
          >
            <circle
              cx={x}
              cy={y}
              r={5}
              fill="none"
              stroke={SHEET_INK.mark}
              strokeWidth={isSelected(selected, "mark", note.id) ? 2 : 1}
            />
            {lines.map((text, index) => (
              <HaloText
                key={index}
                x={right ? x + 4 : x - 4}
                y={first + index * 13}
                textAnchor={right ? "end" : "start"}
                fontSize={11}
                fill={SHEET_INK.mark}
              >
                {text}
              </HaloText>
            ))}
          </g>
        );
      })}
    </g>
  );
}

const strokeOf = (series: SheetSeries) =>
  series.tone === "context" ? SHEET_INK.context : SHEET_INK.emphasis;

/** The dot on each series' last value; the emphasised one is the larger. */
function EndDots({ panel, xType }: Pick<MarksProps, "panel" | "xType">) {
  const { yScale } = useChart();
  const { at, band } = useX(xType);
  return (
    <g data-part="chart-end-dots">
      {panel.series.map((item) => {
        const x = item.last ? at(item.last.x) : null;
        if (!item.last || x === null) return null;
        return (
          <circle
            key={item.key}
            cx={x + band / 2}
            cy={yScale(item.last.y) ?? 0}
            r={item.emphasised ? 4 : 3}
            fill={strokeOf(item)}
          />
        );
      })}
    </g>
  );
}

/** The colour of the hairline: the library's crosshair token. */
const HAIRLINE = "var(--chart-crosshair, var(--chart-foreground-muted))";

/**
 * Over the plot: what the pointer reads (its nearest point on x), the hover marker (a hairline
 * and a dot on each series' value there) and, inside it, the marks, so that a pointer on a
 * reference line still moves the point.
 */
function HoverSurface({
  model,
  panel,
  children,
}: {
  model: ChartSheetModel;
  panel: SheetPanel;
  children: ReactNode;
}) {
  const { plot } = model;
  const { hovers, hover, setHover, setAnchor } = useContext(PlotContext);
  const { yScale, innerWidth, innerHeight } = useChart();
  const { at, band } = useX(plot.x.type);
  const surface = useRef<SVGRectElement | null>(null);
  const positions = plot.x.values.map((value) => {
    const position = at(value);
    return position === null ? Number.NaN : position + band / 2;
  });
  const read = (event: ReactPointerEvent<SVGGElement>) => {
    const box = surface.current?.getBoundingClientRect();
    if (!hovers || !box || box.width <= 0) return;
    const index = nearestPointIndex(
      positions,
      ((event.clientX - box.left) * innerWidth) / box.width,
    );
    if (index < 0) return;
    setHover({
      index,
      panelKey: panel.key,
      by: event.pointerType === "touch" ? "touch" : "pointer",
    });
  };
  const index = hovers && hover ? hover.index : -1;
  const x = index >= 0 ? positions[index] : undefined;
  const shown = typeof x === "number" && Number.isFinite(x);
  const told = shown && hover?.panelKey === panel.key;
  // The tooltip is HTML over the panel (the plot clips what is drawn in it): where the
  // hovered point stands, measured from the panel's corner.
  useLayoutEffect(() => {
    const rect = surface.current;
    const section = rect?.closest('[data-part="chart-panel"]');
    if (!told || !rect || !section || typeof x !== "number") return;
    const box = rect.getBoundingClientRect();
    const around = section.getBoundingClientRect();
    const scale = innerWidth > 0 ? box.width / innerWidth : 1;
    setAnchor({
      panelKey: panel.key,
      left: Math.round(box.left - around.left + x * scale),
      top: Math.round(box.top - around.top),
      side: x > innerWidth / 2 ? "left" : "right",
    });
  }, [told, x, innerWidth, panel.key, setAnchor]);
  const row = index >= 0 ? panel.data[index] : undefined;
  return (
    <g
      data-part="chart-hover-surface"
      onPointerMove={read}
      onPointerDown={read}
      onPointerLeave={(event) => {
        if (event.pointerType !== "touch") setHover(null);
      }}
    >
      <rect
        ref={surface}
        x={0}
        y={0}
        width={innerWidth}
        height={innerHeight}
        fill="transparent"
        // A finger moving sideways reads the points; moving up or down still scrolls the page.
        style={{ touchAction: "pan-y" }}
      />
      {shown && row ? (
        <g
          data-part="chart-hover-marker"
          data-x={String(plot.x.values[index])}
          pointerEvents="none"
        >
          <line
            x1={x}
            x2={x}
            y1={0}
            y2={innerHeight}
            stroke={HAIRLINE}
            strokeWidth={1}
          />
          {panel.series.map((item) => {
            const value = row[item.dataKey];
            if (typeof value !== "number") return null;
            return (
              <circle
                key={item.key}
                data-part="chart-hover-dot"
                cx={x}
                cy={yScale(value) ?? 0}
                r={item.emphasised ? 4.5 : 3.5}
                fill={strokeOf(item)}
                stroke="var(--card, var(--background))"
                strokeWidth={1.5}
              />
            );
          })}
        </g>
      ) : null}
      {children}
    </g>
  );
}

/**
 * The library clips the plot at its right edge, where a time axis puts the last value: the
 * axis runs a little past the data so the dot on the last value is whole.
 */
function paddedDates(values: readonly unknown[], share: number) {
  const first = values[0];
  const last = values.at(-1);
  if (typeof first !== "string" || typeof last !== "string") return undefined;
  const from = dateOf(first);
  const to = dateOf(last);
  const span = to.getTime() - from.getTime();
  if (!(span > 0)) return undefined;
  return [from, new Date(to.getTime() + span * share)] as [Date, Date];
}

/** Furniture as on a wide chart: a narrow panel keeps its value axis; nothing follows the pointer. */
const CHART_CONFIG = {
  density: { base: "md", narrow: "md" },
  interactions: { passive: false, active: false, select: false },
} as const;

/** One chart: a panel, or the whole chart when it is not split. */
function PanelChart({
  model,
  panel,
  still,
  selected,
  onSelect,
}: ChartSheetPlotProps & { panel: SheetPanel }) {
  const { plot } = model;
  const rows = useMemo(
    () => panel.data.map((row) => ({ ...row, x: xOf(plot.x.type, row.x) })),
    [panel.data, plot.x.type],
  );
  // The emphasised line is drawn last, over the others.
  const series = useMemo(
    () =>
      [...panel.series].sort(
        (a, b) => Number(a.emphasised) - Number(b.emphasised),
      ),
    [panel.series],
  );
  const several = panel.series.length > 1;
  const marks = { panel, xType: plot.x.type, selected, onSelect };
  const xDomain = useMemo(
    () =>
      plot.x.type === "date"
        ? paddedDates(plot.x.values, plot.split ? 0.04 : 0.012)
        : undefined,
    [plot.x.type, plot.x.values, plot.split],
  );
  return (
    <ChartConfigProvider value={CHART_CONFIG}>
      <LineChart
        // A line chart does not follow a changed axis or series: a new state is a new chart.
        key={`${panel.y.domain.join(":")}|${panel.series.map((item) => item.key).join("|")}`}
        data={rows}
        xDataKey="x"
        xDomain={xDomain}
        xScale={
          plot.x.type === "date"
            ? "time"
            : plot.x.type === "number"
              ? "linear"
              : "band"
        }
        margin={{
          top: 12,
          // Room for the series' names at the end of the lines, or for half of the last date.
          right: several ? 76 : 22,
          // The x axis sits under the value axis' lowest label, not on it.
          bottom: 32,
          left: plot.split ? 30 : 48,
        }}
        plotHeight={drawnHeight(model)}
        accessibleLabel={panel.title}
        accessibleDescription={panel.description}
        tooltip={false}
        legend={false}
        animationDuration={still ? 0 : undefined}
      >
        <Grid horizontal rowTickValues={panel.y.ticks} />
        <MarksUnder {...marks} />
        {series.map((item) => (
          <Line
            key={item.key}
            dataKey={item.dataKey}
            name={item.name}
            stroke={strokeOf(item)}
            // Never by colour alone: the emphasised line is also the heavier one.
            strokeWidth={item.emphasised ? 2.5 : 1.75}
            curve={lineCurve(model)}
            animate={!still}
            fadeEdges={false}
            showHighlight={false}
            seriesLabel={several ? "end" : "none"}
          />
        ))}
        <YAxis
          domain={panel.y.domain}
          ticks={panel.y.ticks}
          // A panel names its unit beside its title, with the last value.
          unit={plot.split ? undefined : (plot.unit ?? undefined)}
          unitOn="last"
        />
        <XAxis tickCount={plot.split ? 2 : 6} />
        <EndDots panel={panel} xType={plot.x.type} />
        <HoverSurface model={model} panel={panel}>
          <MarksOver {...marks} />
        </HoverSurface>
      </LineChart>
    </ChartConfigProvider>
  );
}

/** The quiet state of a form that cannot be drawn. */
function NotDrawn({ children }: { children: ReactNode }) {
  return (
    <div
      data-part="chart-not-drawn"
      role="note"
      className="flex min-h-40 items-center justify-center rounded-sm border border-dashed px-6 py-8 text-center text-sm text-muted-foreground"
    >
      {children}
    </div>
  );
}

/** A drawing that fails shows the quiet state, never a broken sheet. */
class DrawingBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** The chart through the library's general drawing: one chart, every series. */
function AutoDrawing({
  model,
  panel,
}: {
  model: ChartSheetModel;
  panel: SheetPanel;
}) {
  const library = useMemo(
    () =>
      panel.library ?? {
        data: panel.data,
        series: panel.series.map((item) => ({
          key: item.dataKey,
          label: item.name,
        })),
        fields: {},
      },
    [panel],
  );
  const spec = useMemo<ChartSpec>(() => {
    const annotations: ChartSpecAnnotation[] = [
      ...panel.marks.referenceLines.map((line): ChartSpecAnnotation => ({
        kind: "line",
        y: line.value,
        label: line.text || undefined,
        style: "dashed",
      })),
      ...panel.marks.ranges.map((range): ChartSpecAnnotation =>
        range.axis === "y"
          ? {
              kind: "range",
              y1: range.from,
              y2: range.to,
              label: range.label || undefined,
            }
          : {
              kind: "range",
              x1: range.from,
              x2: range.to,
              label: range.label || undefined,
            },
      ),
    ];
    return {
      // The drawing options first: what the chart format itself says always wins.
      ...model.form.design,
      // The fields the encoding sets in the library's shape (y2, group, hierarchy, ...).
      ...library.fields,
      type: (model.form.draws ?? undefined) as ChartType | undefined,
      data: library.data,
      x: "x",
      xType:
        model.plot.x.type === "date"
          ? "time"
          : model.plot.x.type === "number"
            ? "number"
            : "category",
      series: library.series,
      stacked: model.form.stacked || undefined,
      description: panel.description,
      annotations: annotations.length > 0 ? annotations : undefined,
    };
  }, [model, panel, library]);
  // The general drawing writes a title it is given above the chart, where the
  // sheet's headline already stands: the name goes on a group around it.
  return (
    <div role="group" aria-label={model.name} data-part="chart-auto">
      <p className="sr-only">{panel.description}</p>
      <AutoChart
        // A new encoding draws a new chart: the library keeps an axis across data changes.
        key={`${model.form.id}|${model.plot.x.key}|${library.series.map((item) => `${item.key}:${item.label}`).join(",")}`}
        spec={spec}
        plotHeight={drawnHeight(model)}
      />
    </div>
  );
}

/**
 * The series of a drawing as buttons that select one, for the keyboard and a screen reader:
 * hidden until one has the focus, like the marks' buttons.
 */
function SeriesButtons({
  panel,
  selected,
  onSelect,
}: Pick<ChartSheetPlotProps, "selected" | "onSelect"> & {
  panel: SheetPanel;
}) {
  if (!onSelect || panel.series.length === 0) return null;
  return (
    <div className="sr-only focus-within:not-sr-only focus-within:flex focus-within:flex-wrap focus-within:gap-2 focus-within:text-xs">
      {panel.series.map((series) => (
        <button
          key={series.key}
          type="button"
          data-part="chart-series-button"
          data-series={series.key}
          aria-pressed={isSelected(selected, "series", series.key)}
          className="rounded-sm underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onClick={(event) => {
            event.stopPropagation();
            onSelect({ kind: "series", id: series.key });
          }}
        >
          {`Select series: ${series.name}`}
        </button>
      ))}
    </div>
  );
}

/** The axes of a library drawing as buttons that select one, like the series' buttons. */
function AxisButtons({
  model,
  selected,
  onSelect,
}: Pick<ChartSheetPlotProps, "selected" | "onSelect"> & {
  model: ChartSheetModel;
}) {
  if (!onSelect || model.form.axes.length === 0) return null;
  return (
    <div className="sr-only focus-within:not-sr-only focus-within:flex focus-within:flex-wrap focus-within:gap-2 focus-within:text-xs">
      {model.form.axes.map((axis) => (
        <button
          key={axis}
          type="button"
          data-part="chart-axis-button"
          data-axis={axis}
          aria-pressed={isSelected(selected, "axis", axis)}
          className="rounded-sm underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onClick={(event) => {
            event.stopPropagation();
            onSelect({ kind: "axis", id: axis });
          }}
        >
          {`Select the ${axis} axis`}
        </button>
      ))}
    </div>
  );
}

/** A panel: its title, its last value, its chart and the marks a keyboard can select. */
function Panel(
  props: ChartSheetPlotProps & {
    panel: SheetPanel;
    /** What the hover shows, when one is on. */
    told: SheetHover | null;
    anchor: TooltipAnchor | null;
  },
) {
  const { model, panel, selected, onSelect, told, anchor } = props;
  const titleId = useId();
  const { split } = model.plot;
  const { hovers, hover, setHover } = useContext(PlotContext);
  const here = told?.panels.find((item) => item.key === panel.key) ?? null;
  const count = model.plot.x.values.length;
  /** A focused panel moves the point with the arrow keys. */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const at = hover ? hover.index : null;
    let next: number | null = null;
    if (event.key === "ArrowRight")
      next = at === null ? 0 : Math.min(count - 1, at + 1);
    else if (event.key === "ArrowLeft")
      next = at === null ? count - 1 : Math.max(0, at - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = count - 1;
    else if (event.key === "Escape" && hover) {
      // The key cleared the point; it is not also the editor's "clear the selection".
      event.preventDefault();
      event.stopPropagation();
      setHover(null);
      return;
    }
    if (next === null || next < 0) return;
    event.preventDefault();
    event.stopPropagation();
    setHover({ index: next, panelKey: panel.key, by: "key" });
  };
  const on = split && isSelected(selected, "panel", panel.key);
  const selectPanel =
    split && onSelect
      ? () => onSelect({ kind: "panel", id: panel.key })
      : undefined;
  const emphasis = model.plot.emphasis.key !== null;
  const marks = [
    ...panel.marks.referenceLines.map((mark) => ({
      id: mark.id,
      name: mark.text || "Reference line",
    })),
    ...panel.marks.ranges.map((mark) => ({
      id: mark.id,
      name: mark.label || "Range",
    })),
    ...panel.marks.notes.map((mark) => ({ id: mark.id, name: mark.text })),
  ];
  return (
    <section
      data-part="chart-panel"
      data-panel={panel.key}
      data-emphasised={panel.emphasised ? "" : undefined}
      data-selected={on ? "" : undefined}
      aria-labelledby={split ? titleId : undefined}
      aria-label={split ? undefined : panel.title}
      className="relative min-w-0 rounded-sm"
      style={{
        boxShadow: on ? SHEET_SELECTED_RING : undefined,
        cursor: selectPanel ? "pointer" : undefined,
      }}
      onClick={selectPanel}
    >
      {split ? (
        <div className="flex items-baseline justify-between gap-2 text-[13px] leading-[18px]">
          <h3
            id={titleId}
            data-part="chart-panel-title"
            className="min-w-0 truncate"
            style={{
              // Never by colour alone: the emphasised panel's title is also the heavier one.
              fontWeight: panel.emphasised ? 700 : emphasis ? 500 : 600,
              color: panel.emphasised ? SHEET_INK.emphasis : undefined,
            }}
          >
            {selectPanel ? (
              <button
                type="button"
                aria-pressed={on}
                className="rounded-sm font-[inherit] text-inherit focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                onClick={(event) => {
                  event.stopPropagation();
                  selectPanel();
                }}
              >
                {panel.title}
              </button>
            ) : (
              panel.title
            )}
          </h3>
          {panel.lastText ? (
            <span
              data-part="chart-panel-last"
              // While a point is hovered, the panel's value there stands in for its last value.
              data-hover={here?.valueText ? "" : undefined}
              className="shrink-0 tabular-nums"
              style={{
                color: panel.emphasised ? SHEET_INK.emphasis : SHEET_INK.muted,
                fontWeight: panel.emphasised ? 600 : 400,
              }}
            >
              {here?.valueText ?? panel.lastText}
            </span>
          ) : null}
        </div>
      ) : null}
      {hovers ? (
        <div
          data-part="chart-panel-values"
          role="group"
          tabIndex={0}
          aria-label={`${panel.title}: values. Left and right arrow keys move along the points.`}
          className="rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onKeyDown={onKeyDown}
          onBlur={() => {
            if (hover?.by === "key" && hover.panelKey === panel.key)
              setHover(null);
          }}
        >
          <PanelChart {...props} />
        </div>
      ) : (
        <PanelChart {...props} />
      )}
      {told && here && anchor?.panelKey === panel.key ? (
        <div
          data-part="chart-tooltip"
          // Said once by the sheet's live region.
          aria-hidden="true"
          className="pointer-events-none absolute z-10 rounded-lg px-2.5 py-1.5 text-xs leading-4 whitespace-nowrap"
          style={{
            left: anchor.left,
            top: anchor.top,
            transform:
              anchor.side === "left"
                ? "translateX(calc(-100% - 10px))"
                : "translateX(10px)",
            background: "var(--chart-tooltip-background, var(--popover))",
            color: "var(--chart-tooltip-foreground, var(--popover-foreground))",
            boxShadow: "var(--shadow-ring-lg)",
          }}
        >
          <div
            data-part="chart-tooltip-x"
            style={{
              color: "var(--chart-tooltip-muted, var(--muted-foreground))",
            }}
          >
            {told.xText}
          </div>
          {here.rows.map((row) => (
            <div key={row.key} data-part="chart-tooltip-row">
              <span className="font-semibold">{row.name}</span>{" "}
              <span className="tabular-nums">{row.text ?? "no value"}</span>
              {row.differences.map((difference) => (
                <span
                  key={difference.id}
                  data-part="chart-tooltip-difference"
                  style={{
                    color:
                      "var(--chart-tooltip-muted, var(--muted-foreground))",
                  }}
                >
                  {` · ${difference.text}`}
                </span>
              ))}
            </div>
          ))}
        </div>
      ) : null}
      <SeriesButtons panel={panel} selected={selected} onSelect={onSelect} />
      {onSelect && marks.length > 0 ? (
        <div className="sr-only focus-within:not-sr-only focus-within:flex focus-within:flex-wrap focus-within:gap-2 focus-within:text-xs">
          {marks.map((mark) => (
            <button
              key={mark.id}
              type="button"
              data-part="chart-mark-button"
              aria-pressed={isSelected(selected, "mark", mark.id)}
              className="rounded-sm underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onClick={(event) => {
                event.stopPropagation();
                onSelect({ kind: "mark", id: mark.id });
              }}
            >
              {`Select mark: ${mark.name}`}
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

/** The chart part of a sheet. The default export is what `chart-sheet.tsx` loads lazily. */
export default function ChartSheetPlot(props: ChartSheetPlotProps) {
  const {
    model,
    still,
    interactive = true,
    onMarkValue,
    onMarkDragEnd,
  } = props;
  const { plot, form } = model;
  const [only] = plot.panels;

  const [hoverState, setHoverState] = useState<HoverState | null>(null);
  const [anchor, setAnchorState] = useState<TooltipAnchor | null>(null);
  const [dragging, setDragging] = useState(false);
  const setHover = useCallback((next: HoverState | null) => {
    setHoverState((now) =>
      now?.index === next?.index &&
      now?.panelKey === next?.panelKey &&
      now?.by === next?.by
        ? now
        : next,
    );
  }, []);
  const setAnchor = useCallback((next: TooltipAnchor) => {
    setAnchorState((now) =>
      now &&
      now.panelKey === next.panelKey &&
      now.left === next.left &&
      now.top === next.top &&
      now.side === next.side
        ? now
        : next,
    );
  }, []);
  const hovers = interactive && form.mode === "line" && !dragging;
  // A point the data no longer has is no hover.
  const hover =
    hovers && hoverState && hoverState.index < plot.x.values.length
      ? hoverState
      : null;
  const told = useMemo(
    () => (hover ? sheetHover(model, hover.index, hover.panelKey) : null),
    [model, hover],
  );

  // A touch has no "leave": a tap outside the plot ends the hover.
  const byTouch = hover?.by === "touch";
  useEffect(() => {
    if (!byTouch) return;
    const end = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest('[data-part="chart-hover-surface"]')
      )
        return;
      setHoverState(null);
    };
    document.addEventListener("pointerdown", end);
    return () => document.removeEventListener("pointerdown", end);
  }, [byTouch]);

  // The drag of a reference line, followed on the window: a changed axis draws a new chart,
  // and the line that was pressed is gone with the old one.
  const report = useRef({ onMarkValue, onMarkDragEnd });
  useEffect(() => {
    report.current = { onMarkValue, onMarkDragEnd };
  });
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  const canDrag = interactive && onMarkValue !== undefined;
  const beginDrag = useCallback<NonNullable<PlotState["beginDrag"]>>((drag) => {
    stopDrag.current?.();
    let last = drag.value;
    const [low, high] = drag.domain;
    const move = (event: PointerEvent) => {
      const raw =
        drag.value - (event.clientY - drag.clientY) * drag.unitsPerPixel;
      // Whole units, inside the axis the drag started on.
      const value = Math.round(
        Math.max(Math.min(low, high), Math.min(Math.max(low, high), raw)),
      );
      if (value === last) return;
      last = value;
      report.current.onMarkValue?.(drag.id, value);
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      stopDrag.current = null;
      setDragging(false);
    };
    const end = () => {
      stop();
      report.current.onMarkDragEnd?.(drag.id);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    stopDrag.current = stop;
    setHoverState(null);
    setDragging(true);
  }, []);
  const state = useMemo<PlotState>(
    () => ({
      hovers,
      hover,
      setHover,
      setAnchor,
      beginDrag: canDrag ? beginDrag : undefined,
    }),
    [hovers, hover, setHover, setAnchor, canDrag, beginDrag],
  );
  const panelProps = { ...props, told, anchor };

  const notDrawn = (
    <NotDrawn>{`The form “${form.label}” is not drawn yet.`}</NotDrawn>
  );
  if (form.mode === "none" || !only) return notDrawn;
  const drawing =
    form.mode === "auto" ? (
      <>
        <DrawingBoundary key={form.id} fallback={notDrawn}>
          <AutoDrawing model={model} panel={only} />
        </DrawingBoundary>
        <SeriesButtons
          panel={only}
          selected={props.selected}
          onSelect={props.onSelect}
        />
        <AxisButtons
          model={model}
          selected={props.selected}
          onSelect={props.onSelect}
        />
      </>
    ) : plot.split ? (
      <div
        data-part="chart-panels"
        className="grid"
        style={{
          gridTemplateColumns: `repeat(${plot.columns}, minmax(0, 1fr))`,
          gap: "20px 24px",
        }}
      >
        {plot.panels.map((panel) => (
          <Panel key={panel.key} {...panelProps} panel={panel} />
        ))}
      </div>
    ) : (
      <Panel {...panelProps} panel={only} />
    );
  return (
    <PlotContext.Provider value={state}>
      {still ? (
        <StaticChartPreviewProvider>{drawing}</StaticChartPreviewProvider>
      ) : (
        drawing
      )}
      {hovers ? (
        <div
          data-part="chart-hover-status"
          role="status"
          aria-live="polite"
          className="sr-only"
        >
          {told?.sentence ?? ""}
        </div>
      ) : null}
    </PlotContext.Provider>
  );
}
