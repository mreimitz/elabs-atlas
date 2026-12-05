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
 */
import {
  Component,
  useId,
  useMemo,
  type MouseEvent,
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
import type {
  ChartSheetModel,
  SheetPanel,
  SheetSeries,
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

export interface ChartSheetPlotProps {
  model: ChartSheetModel;
  /** Drawn for paper, or for a reader who asked for less motion: nothing animates. */
  still: boolean;
  selected?: ChartSheetSelection | null;
  onSelect?: (selection: ChartSheetSelection) => void;
}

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
            {...markHandlers(line.id, onSelect)}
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
        plotHeight={plot.split ? PANEL_HEIGHT : SINGLE_HEIGHT[model.width]}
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
            curve="linear"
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
        <MarksOver {...marks} />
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
      type: (model.form.draws ?? undefined) as ChartType | undefined,
      data: panel.data,
      x: "x",
      xType:
        model.plot.x.type === "date"
          ? "time"
          : model.plot.x.type === "number"
            ? "number"
            : "category",
      series: panel.series.map((item) => ({
        key: item.dataKey,
        label: item.name,
      })),
      stacked: model.form.stacked || undefined,
      description: panel.description,
      annotations: annotations.length > 0 ? annotations : undefined,
    };
  }, [model, panel]);
  // The general drawing writes a title it is given above the chart, where the
  // sheet's headline already stands: the name goes on a group around it.
  return (
    <div role="group" aria-label={model.name} data-part="chart-auto">
      <p className="sr-only">{panel.description}</p>
      <AutoChart
        key={`${model.form.id}|${panel.series.length}`}
        spec={spec}
        plotHeight={SINGLE_HEIGHT[model.width]}
      />
    </div>
  );
}

/** A panel: its title, its last value, its chart and the marks a keyboard can select. */
function Panel(props: ChartSheetPlotProps & { panel: SheetPanel }) {
  const { model, panel, selected, onSelect } = props;
  const titleId = useId();
  const { split } = model.plot;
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
      className="min-w-0 rounded-sm"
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
              className="shrink-0 tabular-nums"
              style={{
                color: panel.emphasised ? SHEET_INK.emphasis : SHEET_INK.muted,
                fontWeight: panel.emphasised ? 600 : 400,
              }}
            >
              {panel.lastText}
            </span>
          ) : null}
        </div>
      ) : null}
      <PanelChart {...props} />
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
  const { model, still } = props;
  const { plot, form } = model;
  const [only] = plot.panels;
  const notDrawn = (
    <NotDrawn>{`The form “${form.label}” is not drawn yet.`}</NotDrawn>
  );
  if (form.mode === "none" || !only) return notDrawn;
  const drawing =
    form.mode === "auto" ? (
      <DrawingBoundary key={form.id} fallback={notDrawn}>
        <AutoDrawing model={model} panel={only} />
      </DrawingBoundary>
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
          <Panel key={panel.key} {...props} panel={panel} />
        ))}
      </div>
    ) : (
      <Panel {...props} panel={only} />
    );
  return still ? (
    <StaticChartPreviewProvider>{drawing}</StaticChartPreviewProvider>
  ) : (
    drawing
  );
}
