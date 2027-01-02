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
 * - a form the library's general drawing takes: `AutoChart`; bars are put together here from
 *   the library's bar parts, because its general drawing gives lying bars no value axis, writes no
 *   values in a stack and draws no bars at all where many x values leave them little room.
 * - a stacked form whose stacks are shares of 100 % (DG-557): put together from the library's
 *   parts too, bars here and areas in chart-shares-area.tsx, with the amount behind each share.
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
 * Shared hover (DG-562): with `onHoverX` the part reports the x value pointed at in it, and
 * `linkedX` is the one pointed at in another part: marked here as a hover of its own is, but
 * without the tooltip and the spoken sentence, which belong to the part pointed at. A library
 * drawing over an x axis takes and reports it through the library's hover link. Bars have none:
 * the bars of the other x values fade, and the pointer is read against the bars' own columns.
 * Any other library drawing only writes its value there beside its title.
 *
 * Editing: with `onMarkValue`, a reference line of the line form is dragged up and down; the drag
 * is followed on the window, because a changed axis draws a new chart. Everything else that is
 * clicked or dragged on the chart (DG-556) goes through `PlotStage` (chart-plot-overlay.tsx),
 * which stands around a drawing only while the chart is edited.
 *
 * On a phone, a note whose text would cover a data line is a number at its point, and its text
 * stands in a key under the chart (DG-556).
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
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  AreaBand,
  AutoChart,
  Bar,
  BarChart,
  BarValueAxis,
  BarXAxis,
  BarYAxis,
  CHART_HAIRLINE_WIDTH,
  ChartAnnotations,
  ChartConfigProvider,
  chartCssVars,
  ChartTooltip,
  Grid,
  HaloText,
  Line,
  LineChart,
  resolvePalette,
  StaticChartPreviewProvider,
  useChart,
  useChartStable,
  useChartValueSetFormatter,
  withAnnotationDescription,
  XAxis,
  YAxis,
  type ChartSpec,
  type ChartHoverCategory,
  type ChartAnnotation,
  type ChartSelectionStatesResolver,
  type ChartSeriesSpec,
  type ChartSpecAnnotation,
  type ChartType,
} from "@elabs-ai/components-charts";
import { LocaleProvider } from "@elabs-ai/components-ui";
import { chartLocale, chartWords, sayChart } from "../spec/chart-language.mjs";
import { VALUE_DRAWS } from "../spec/chart-schema.mjs";
import { decimalsOf, markKinds, plainName } from "../spec/chart-values.mjs";
import { designColumnField } from "./chart-design-options.mjs";
import {
  LIBRARY_CONTEXT_VARIABLE,
  LIBRARY_EMPHASIS_VARIABLE,
} from "./chart-encoding.mjs";
import { CHART_PARTS, writeChartParts } from "./chart-parts";
import {
  notePlace,
  pixelOfValue,
  roundToSpan,
  type PlotGeometry,
} from "./chart-plot-geometry.mjs";
import {
  planProbes,
  PlotReportContext,
  PlotStage,
  type PickedDatum,
  type PlotEditing,
} from "./chart-plot-overlay";
import {
  figureTiles,
  formatSheetX,
  heightScale,
  nearestPointIndex,
  referenceLabelPlace,
  runsThrough,
  shareText,
  sheetHover,
  sheetValueText,
  sheetMarkState,
  sheetXIndex,
  sheetXTexts,
  sheetXTicks,
  spacedDates,
  valueLabelRoom,
  writesApart,
  xLabelCount,
  type ChartSheetModel,
  type SheetHover,
  type SheetHoverPanel,
  type SheetPanel,
} from "./chart-sheet-model.mjs";
import {
  FADE_IN,
  isSheetSelected as isSelected,
  LINES_MOVE,
  seriesInk,
  SHEET_INK,
  SHEET_SELECTED_RING,
  type ChartSheetSelection,
} from "./chart-sheet-shared";
import { FigureTiles } from "./chart-figure-tiles";
import { ScaleBar } from "./chart-scale-bar";
import { TableView } from "./chart-table-view";
import { MapView } from "./chart-map-view";
import { TreeView } from "./chart-tree-view";
import { LinksView } from "./chart-links-view";
import { SHARE_TICKS, SharesArea } from "./chart-shares-area";
import {
  niceScale,
  NO_VALUE_AXIS,
  withoutValueAxis,
} from "./chart-value-scale.mjs";

/** The height of the chart's box, in pixels: a panel, and one chart at each width. */
const PANEL_HEIGHT = 144;
const SINGLE_HEIGHT = { full: 360, column: 320, phone: 260 } as const;
/** DG-557: the library's hole is 160 pixels wide at every size: a lower donut is a plain pie. */
const DONUT_LEAST_HEIGHT = 240;
/** A small chart (DG-562) with no large chart beside it is as low as a panel. */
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
  /** Given, a reference line is dragged up and down; called with its value while it moves. */
  onMarkValue?: (id: string, value: number) => void;
  /** The drag of a mark ended. */
  onMarkDragEnd?: (id: string) => void;
  /** DG-556: the other gestures on the chart (chart-plot-overlay.tsx). */
  onMarkPatch?: PlotEditing["onMarkPatch"];
  onAddMark?: PlotEditing["onAddMark"];
  onEditMark?: PlotEditing["onEditMark"];
  /** DG-565 part C: given while a step is edited, hears the tree's items left open. */
  onTreeOpen?: (names: string[] | null) => void;
  /** DG-562: the chart part this draws, named in `onHoverX`. */
  partId?: string;
  /** DG-562: the x value pointed at in another part of the sheet. */
  linkedX?: string | number | null;
  /** DG-562: the x value pointed at in this part; null when none is. A stable function. */
  onHoverX?: (partId: string, x: string | number | null) => void;
}

/**
 * The hovered point: the x value's number, the panel it is told about, and what set it. A point
 * hovered in another part (`link`) is told about there, not in a panel here.
 */
interface HoverState {
  index: number;
  panelKey: string | null;
  by: "pointer" | "touch" | "key" | "link";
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
  /** A mark is being dragged: nothing is hovered meanwhile. */
  setDragging: (dragging: boolean) => void;
  /**
   * The drawing stands there without its entry: on paper, for less motion, and while it is
   * edited, where every change of the period or the axis is a new drawing (DG-556).
   */
  atOnce: boolean;
}
const PlotContext = createContext<PlotState>({
  hovers: false,
  hover: null,
  setHover: () => {},
  setAnchor: () => {},
  setDragging: () => {},
  atOnce: false,
});

/** What `PlotStage` needs of the sheet's props; null while the chart is only read. */
function editingOf(props: ChartSheetPlotProps): PlotEditing | null {
  const { onSelect, interactive = true } = props;
  if (!onSelect || !interactive) return null;
  const { selected, onMarkPatch, onMarkDragEnd, onAddMark, onEditMark } = props;
  return {
    selected,
    onSelect,
    onMarkPatch,
    onMarkDragEnd,
    onAddMark,
    onEditMark,
  };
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

interface MarksProps {
  panel: SheetPanel;
  xType: ChartSheetModel["plot"]["x"]["type"];
  /** Drawn for paper, or for less motion: a mark stands there at once. */
  still: boolean;
  /** DG-556: a note that would cover a data line is a number (a phone). */
  phone: boolean;
  /** The notes drawn as numbers, in their order. A stable function. */
  onKeyed: (ids: readonly string[]) => void;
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

/** DG-563: the field of a bar row that holds a target's value. */
const targetKey = (id: string) => `__target:${id}`;

/** DG-563: how wide a target's tick is drawn on a line, in pixels. */
const TARGET_TICK = 14;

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
function MarksUnder({
  panel,
  xType,
  still,
  selected,
  onSelect,
}: Omit<MarksProps, "phone" | "onKeyed">) {
  const { atOnce } = useContext(PlotContext);
  const fade = still || atOnce ? undefined : FADE_IN;
  const { yScale, innerWidth, innerHeight } = useChart();
  const { at, band } = useX(xType);
  return (
    <g data-part="chart-marks-under" style={{ fontFamily: "inherit" }}>
      {panel.marks.referenceLines.map((line) => {
        // DG-563: two colours are drawn by `ThresholdFill`, under the lines.
        if (line.shade !== "above" && line.shade !== "below") return null;
        const y = yScale(line.value) ?? 0;
        const top = line.shade === "below" ? y : 0;
        const height = line.shade === "below" ? innerHeight - y : y;
        if (height <= 0) return null;
        return (
          <rect
            key={line.id}
            data-part="chart-shade"
            className={fade}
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
            className={fade}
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

/** The data key of a reference line's value in the rows a line chart is given. */
const thresholdKey = (id: string) => `__threshold:${id}`;

/**
 * DG-563: the two colours of a `good-above` or `good-below` shade. The area between the followed
 * line and the reference line is drawn once, then shown twice through the two halves of the plot
 * the reference line makes: the good half in the story colour, the other in red. Both are cut to
 * the runs of values the line has, so a gap stays empty, and the place, not the colour alone,
 * says which side is which.
 */
function ThresholdFill({
  panel,
  xType,
  zeros,
  curve,
  still,
}: Pick<MarksProps, "panel" | "xType" | "still"> & {
  zeros: boolean;
  curve: ReturnType<typeof lineCurve>;
}) {
  const { atOnce } = useContext(PlotContext);
  const { yScale, innerWidth, innerHeight } = useChart();
  const { at, band } = useX(xType);
  const base = `threshold${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const lines = panel.marks.referenceLines.filter(
    (line) => line.follows !== null,
  );
  if (lines.length === 0) return null;
  return (
    <g data-part="chart-threshold-fills" aria-hidden="true">
      {lines.map((line, index) => {
        const key = line.follows as string;
        // The runs of x positions the followed line has a value at.
        const runs: [number, number][] = [];
        let open: [number, number] | null = null;
        for (const row of panel.data) {
          const value = row[key];
          const x = at(row.x as string | number);
          if (x !== null && (zeros || typeof value === "number")) {
            const centre = x + band / 2;
            if (open) open[1] = centre;
            else open = [centre, centre];
          } else if (open) {
            runs.push(open);
            open = null;
          }
        }
        if (open) runs.push(open);
        const y = Math.min(Math.max(yScale(line.value) ?? 0, 0), innerHeight);
        const id = `${base}-${index}`;
        const goodAbove = line.shade === "good-above";
        const half = (above: boolean) => (
          <g
            clipPath={`url(#${id}-${above ? "above" : "below"})`}
            data-side={above ? "above" : "below"}
            data-good={above === goodAbove ? "true" : "false"}
          >
            <AreaBand
              highKey={key}
              lowKey={thresholdKey(line.id)}
              curve={curve}
              fill={
                above === goodAbove ? SHEET_INK.emphasis : "var(--destructive)"
              }
              fillOpacity={0.16}
            />
          </g>
        );
        return (
          <g
            key={line.id}
            data-part="chart-threshold-fill"
            data-mark={line.id}
            className={still || atOnce ? undefined : FADE_IN}
          >
            <defs>
              <clipPath id={`${id}-runs`}>
                {runs.map(([from, to]) => (
                  <rect
                    key={from}
                    x={from}
                    y={0}
                    width={to - from}
                    height={innerHeight}
                  />
                ))}
              </clipPath>
              <clipPath id={`${id}-above`}>
                <rect x={0} y={0} width={innerWidth} height={y} />
              </clipPath>
              <clipPath id={`${id}-below`}>
                <rect x={0} y={y} width={innerWidth} height={innerHeight - y} />
              </clipPath>
            </defs>
            <g clipPath={`url(#${id}-runs)`}>
              {half(true)}
              {half(false)}
            </g>
          </g>
        );
      })}
    </g>
  );
}

/** The x axis: as many labels as stand beside each other; a panel names the two ends. */
function XLabels({
  plot,
  title,
}: {
  plot: ChartSheetModel["plot"];
  title?: string;
}) {
  const { innerWidth, xScale } = useChart();
  const count = plot.split ? 2 : xLabelCount(innerWidth);
  // DG-559: a date column with a format writes its own dates, each text once.
  const ticks = sheetXTicks(plot, count);
  if (!ticks) {
    // The library counts dates, not their distance: two dates close together would write over
    // each other.
    const spaced =
      plot.x.type === "date"
        ? spacedDates(
            plot.x.values.map(String),
            (date) => Number(xScale(dateOf(date))),
            count,
          )
        : null;
    return (
      <XAxis title={title} tickCount={count} tickValues={spaced?.map(dateOf)} />
    );
  }
  const texts = new Map(
    plot.x.values.map((value) => [
      dateOf(String(value)).getTime(),
      formatSheetX(value, plot.x.type, plot.x.writing),
    ]),
  );
  return (
    <XAxis
      title={title}
      tickValues={ticks.map(dateOf)}
      tickFormat={(date) => texts.get(date.getTime()) ?? ""}
    />
  );
}

/** Over the data lines: the reference lines with their labels, and the notes. */
function MarksOver({
  panel,
  xType,
  still,
  phone,
  onKeyed,
  selected,
  onSelect,
}: MarksProps) {
  const { atOnce } = useContext(PlotContext);
  const fade = still || atOnce ? undefined : FADE_IN;
  const { yScale, innerWidth, innerHeight } = useChart();
  const { at, band } = useX(xType);
  const { beginDrag } = useContext(PlotContext);
  // The data lines in pixels: a reference line's label keeps clear of them.
  const drawn = panel.series.map((item) =>
    panel.data.map((row) => {
      const x = at(row.x);
      const value = row[item.dataKey];
      const y = typeof value === "number" ? yScale(value) : undefined;
      return x === null || y === undefined
        ? null
        : ([x + band / 2, y] as const);
    }),
  );
  const notes = panel.marks.notes.flatMap((note) => {
    const start = at(note.x);
    if (start === null) return [];
    const point = { x: start + band / 2, y: yScale(note.y) ?? 0 };
    const textX = note.textAt ? at(note.textAt.x) : null;
    const place = notePlace(
      note.text,
      point,
      note.textAt && textX !== null
        ? { x: textX + band / 2, y: yScale(note.textAt.y) ?? 0 }
        : null,
      innerWidth,
      innerHeight,
    );
    const covers = drawn.some((line) => runsThrough(line, place.box));
    return [{ note, point, place, keyed: phone && covers }];
  });
  const keyed = notes
    .filter((item) => item.keyed)
    .map((item) => item.note.id)
    .join("\n");
  useLayoutEffect(() => {
    onKeyed(keyed ? keyed.split("\n") : []);
  }, [onKeyed, keyed]);
  let number = 0;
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
        const { side, ...label } = referenceLabelPlace(
          { side: line.labelSide, y, text: line.text },
          drawn,
          innerWidth,
          innerHeight,
        );
        const on = isSelected(selected, "mark", line.id);
        return (
          <g
            key={line.id}
            data-part="chart-reference-line"
            className={fade}
            data-mark={line.id}
            data-label-side={side}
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
                x={label.x}
                y={side === "below" ? y + 14 : y - 5}
                textAnchor={label.anchor}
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
      {panel.marks.targets.map((target) => {
        const on = isSelected(selected, "mark", target.id);
        const ticks = target.points.flatMap((point, index) => {
          const start = at(point.x);
          const y = yScale(point.value);
          return start === null || y === undefined
            ? []
            : [{ x: start + band / 2, y, point, text: target.texts[index] }];
        });
        const last = ticks.at(-1);
        return (
          <g
            key={target.id}
            data-part="chart-target"
            className={fade}
            data-mark={target.id}
            {...markHandlers(target.id, onSelect)}
          >
            {ticks.map((tick) => (
              <line
                key={String(tick.point.x)}
                data-part="chart-target-tick"
                data-x={String(tick.point.x)}
                data-value={tick.point.value}
                x1={tick.x - TARGET_TICK / 2}
                x2={tick.x + TARGET_TICK / 2}
                y1={tick.y}
                y2={tick.y}
                stroke={SHEET_INK.mark}
                strokeWidth={on ? 3 : 2}
                strokeLinecap="round"
              >
                <title>{`${target.text}: ${tick.text}`}</title>
              </line>
            ))}
            {target.showLabel && target.text && last ? (
              <HaloText
                data-part="chart-target-label"
                x={Math.min(last.x, innerWidth)}
                y={last.y - 7}
                textAnchor="end"
                fontSize={11}
                fontWeight={600}
                fill={SHEET_INK.mark}
              >
                {target.text}
              </HaloText>
            ) : null}
          </g>
        );
      })}
      {notes.map(({ note, point, place, keyed: isKeyed }) => (
        <g
          key={note.id}
          data-part="chart-note"
          className={fade}
          data-mark={note.id}
          data-keyed={isKeyed ? "" : undefined}
          {...markHandlers(note.id, onSelect)}
        >
          <circle
            cx={point.x}
            cy={point.y}
            r={isKeyed ? 8 : 5}
            fill={isKeyed ? SHEET_INK.mark : "none"}
            stroke={isKeyed ? "var(--card, var(--background))" : SHEET_INK.mark}
            strokeWidth={
              isKeyed || isSelected(selected, "mark", note.id) ? 2 : 1
            }
          />
          {isKeyed ? (
            <text
              x={point.x}
              y={point.y + 3.5}
              textAnchor="middle"
              fontSize={10}
              fontWeight={700}
              fill="var(--card, var(--background))"
            >
              {(number += 1)}
            </text>
          ) : (
            <>
              {place.connector ? (
                <line
                  data-part="chart-note-connector"
                  {...place.connector}
                  stroke={SHEET_INK.mark}
                  strokeWidth={1}
                />
              ) : null}
              {place.lines.map((text, index) => (
                <HaloText
                  key={index}
                  x={place.x}
                  y={place.first + index * 13}
                  textAnchor={place.anchor}
                  fontSize={11}
                  fill={SHEET_INK.mark}
                >
                  {text}
                </HaloText>
              ))}
            </>
          )}
        </g>
      ))}
    </g>
  );
}

/** Tells the layer around the chart where its values are (DG-556); drawn only while edited. */
function PlotProbe({
  panel,
  plot,
}: {
  panel: SheetPanel;
  plot: ChartSheetModel["plot"];
}) {
  const report = useContext(PlotReportContext);
  return report ? (
    <PlotProbeRect panel={panel} plot={plot} report={report} />
  ) : null;
}
function PlotProbeRect({
  panel,
  plot,
  report,
}: {
  panel: SheetPanel;
  plot: ChartSheetModel["plot"];
  report: (plot: Element, geometry: PlotGeometry) => void;
}) {
  const { yScale, innerWidth, innerHeight } = useChart();
  const { at, band } = useX(plot.x.type);
  const rect = useRef<SVGRectElement | null>(null);
  useLayoutEffect(() => {
    if (!rect.current) return;
    const [low, high] = panel.y.domain;
    const places = plot.x.values.flatMap((value) => {
      const start = at(value);
      return start === null ? [] : [{ value, px: start + band / 2 }];
    });
    const rows = new Map(panel.data.map((row) => [row.x, row]));
    const geometry: PlotGeometry = {
      width: innerWidth,
      height: innerHeight,
      lying: false,
      type: plot.x.type,
      values: places.map((place) => place.value),
      positions: places.map((place) => place.px),
      band,
      value: {
        low: { value: low, px: yScale(low) ?? innerHeight },
        high: { value: high, px: yScale(high) ?? 0 },
        scale: "linear",
      },
      series: [],
    };
    report(rect.current, {
      ...geometry,
      series: panel.series.map((item) => ({
        key: item.key,
        line: places.map(({ value, px }) => {
          const y = rows.get(value)?.[item.dataKey];
          const top = typeof y === "number" ? pixelOfValue(geometry, y) : null;
          return top === null ? null : ([px, top] as const);
        }),
      })),
    });
  });
  return (
    <rect
      ref={rect}
      data-part="chart-plot-probe"
      width={innerWidth}
      height={innerHeight}
      fill="none"
      pointerEvents="none"
    />
  );
}

/**
 * DG-557: the rows with 0 in place of each missing value of the series `keys`. The library draws
 * a missing value that counts as 0 at the top edge of the plot, so it gets the 0 itself.
 */
const zeroFilled = <T extends Record<string, unknown>>(
  rows: readonly T[],
  keys: readonly string[],
): T[] =>
  rows.map((row) => ({
    ...row,
    ...Object.fromEntries(
      keys.filter((key) => row[key] == null).map((key) => [key, 0]),
    ),
  }));

/** The dot on each series' last value; the emphasised one is the larger. */
function EndDots({
  panel,
  xType,
  zeros,
}: Pick<MarksProps, "panel" | "xType"> & {
  /** DG-557: missing values are drawn as 0, so a line without its last value ends there. */
  zeros: boolean;
}) {
  const { yScale } = useChart();
  const { at, band } = useX(xType);
  const lastRow = panel.data.at(-1);
  return (
    <g data-part="chart-end-dots">
      {panel.series.map((item) => {
        const last =
          zeros && item.last && lastRow && lastRow[item.dataKey] === null
            ? { x: lastRow.x as string | number, y: 0 }
            : item.last;
        const x = last ? at(last.x) : null;
        if (!last || x === null) return null;
        return (
          <circle
            key={item.key}
            cx={x + band / 2}
            cy={yScale(last.y) ?? 0}
            r={item.emphasised ? 4 : 3}
            fill={seriesInk(item)}
          />
        );
      })}
    </g>
  );
}

/**
 * DG-563: a dot on each value set apart on its own; a value at an x value with no series named is
 * set apart on every line. Ringed in the page's colour, so it reads where lines cross.
 */
function PointDots({
  panel,
  xType,
  marks,
}: Pick<MarksProps, "panel" | "xType"> & {
  marks: ChartSheetModel["plot"]["emphasis"]["marks"];
}) {
  const { yScale } = useChart();
  const { at, band } = useX(xType);
  if (marks.length === 0) return null;
  const dots = marks.flatMap((mark) => {
    const row = panel.data.find((one) => String(one.x) === String(mark.x));
    const x = row ? at(row.x as string | number) : null;
    if (!row || x === null) return [];
    return panel.series
      .filter((item) => mark.series === null || item.key === mark.series)
      .flatMap((item) => {
        const value = row[item.dataKey];
        return typeof value === "number" && Number.isFinite(value)
          ? [{ item, x: x + band / 2, y: yScale(value) ?? 0, at: mark.x }]
          : [];
      });
  });
  return (
    <g data-part="chart-point-dots">
      {dots.map(({ item, x, y, at: where }) => (
        <circle
          key={`${item.key}|${where}`}
          data-series={item.key}
          data-x={where}
          cx={x}
          cy={y}
          r={4.5}
          fill={seriesInk(item)}
          stroke="var(--chart-background, var(--background))"
          strokeWidth={1.5}
        />
      ))}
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
                fill={seriesInk(item)}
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

/** Furniture as on a wide chart: the library leaves the value axis out of a narrow one. */
const WIDE_FURNITURE = { density: { base: "md", narrow: "md" } } as const;

/** The line chart's: nothing of the library's follows the pointer. */
const CHART_CONFIG = {
  ...WIDE_FURNITURE,
  interactions: { passive: false, active: false, select: false },
} as const;

/** The first and the last x value: a step can show one period (DG-558). */
const endsOf = (plot: ChartSheetModel["plot"]) =>
  `${plot.x.values[0] ?? ""}:${plot.x.values.at(-1) ?? ""}`;

/** How the drawing writes numbers and dates (DG-559): the library keeps an axis' first format. */
const writingOf = (plot: ChartSheetModel["plot"]) =>
  JSON.stringify([plot.format, plot.x.writing, plot.language]);

/**
 * DG-557: "Values on the chart" of a line, written as the sheet writes that series' values; the
 * library places them, with the series' names, so that none runs into another.
 */
function lineValues(
  model: ChartSheetModel,
  item: SheetPanel["series"][number],
): ComponentProps<typeof Line>["valueLabels"] {
  const labels: Pick<ChartSpec, "labels"> = model.form.design;
  const placement = labels.labels?.values?.placement;
  if (!placement) return undefined;
  const { format, decimals } = { ...model.plot, ...item.writing };
  return {
    placement,
    format: {
      style: "number",
      abbreviate: format?.style === "short",
      grouping: format?.style === "grouped",
      decimals: format?.decimals ?? decimals,
      optionalDecimals: false,
    },
  };
}

/**
 * The grid line at 0 of an axis that starts there. The library cuts its lowest grid line off at
 * the edge of the drawing, so this one is drawn here with the look of the others.
 */
function ZeroLine() {
  const { yScale, innerWidth } = useChart();
  const fade = useId();
  const y = yScale(0) ?? 0;
  const clear = { stopColor: "var(--chart-grid)", stopOpacity: 0 };
  const full = { stopColor: "var(--chart-grid)", stopOpacity: 1 };
  return (
    <g data-part="chart-zero-line">
      {/* A flat line has no box for a gradient to fill, so it runs across the drawing. */}
      <linearGradient
        id={fade}
        gradientUnits="userSpaceOnUse"
        x1={0}
        x2={innerWidth}
        y1={0}
        y2={0}
      >
        <stop offset="0%" style={clear} />
        <stop offset="10%" style={full} />
        <stop offset="90%" style={full} />
        <stop offset="100%" style={clear} />
      </linearGradient>
      <line
        x1={0}
        x2={innerWidth}
        y1={y}
        y2={y}
        stroke={`url(#${fade})`}
        strokeWidth={CHART_HAIRLINE_WIDTH}
        strokeDasharray="4,4"
      />
    </g>
  );
}

/** One chart: a panel, or the whole chart when it is not split. */
function PanelChart({
  model,
  panel,
  still,
  selected,
  onSelect,
  onKeyed,
}: ChartSheetPlotProps & {
  panel: SheetPanel;
  onKeyed: MarksProps["onKeyed"];
}) {
  const { plot } = model;
  const { axes, nulls }: Pick<ChartSpec, "axes" | "nulls"> = model.form.design;
  // A panel is too small for the axes' titles; its own title says what it shows.
  const titles = plot.split ? null : { x: axes?.x?.title, y: axes?.y?.title };
  const rows = useMemo(() => {
    const drawn =
      nulls === "zero"
        ? zeroFilled(
            panel.data,
            panel.series.map((item) => item.dataKey),
          )
        : panel.data;
    // DG-563: a reference line with two colours is given as a value of every row, the lower
    // edge of the area between it and the line it follows.
    const thresholds = Object.fromEntries(
      panel.marks.referenceLines.flatMap((line) =>
        line.follows === null ? [] : [[thresholdKey(line.id), line.value]],
      ),
    );
    return drawn.map((row) => ({
      ...row,
      ...thresholds,
      x: xOf(plot.x.type, row.x),
    }));
  }, [panel.data, panel.series, panel.marks, plot.x.type, nulls]);
  // The emphasised line is drawn last, over the others.
  const series = useMemo(
    () =>
      [...panel.series].sort(
        (a, b) => Number(a.emphasised) - Number(b.emphasised),
      ),
    [panel.series],
  );
  // DG-558: a step that draws one of several series keeps the room and the name at its end.
  // The "Legend" setting shows or hides that name: a line has it at its end, never in a key.
  const several =
    plot.split || plot.linked
      ? panel.named
      : ((model.form.design.legend as boolean | undefined) ?? panel.named);
  const { atOnce } = useContext(PlotContext);
  const under = { panel, xType: plot.x.type, still, selected, onSelect };
  const fromZero = panel.y.ticks[0] === 0;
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
        key={`${JSON.stringify(titles)}|${panel.y.domain.join(":")}|${endsOf(plot)}|${writingOf(plot)}|${nulls ?? ""}|${panel.series.map((item) => item.key).join("|")}`}
        data={rows}
        nulls={nulls}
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
          // The value axis' title stands over its highest label.
          top: titles?.y ? 30 : 12,
          // Room for the series' names at the end of the lines, or for half of the last date.
          // DG-563: every panel keeps room for the baseline's name, so the panels line up.
          right:
            several || panel.series.some((item) => item.baseline) ? 76 : 22,
          // The x axis sits under the value axis' lowest label, not on it: a 0 stands at the very
          // bottom, right above the first label of the x axis.
          bottom: titles?.x ? 56 : fromZero ? 42 : 32,
          left: valueLabelRoom(plot, panel.y.ticks, plot.split ? 30 : 48),
        }}
        plotHeight={drawnHeight(model)}
        accessibleLabel={panel.title}
        accessibleDescription={panel.description}
        tooltip={false}
        legend={false}
        animationDuration={atOnce ? 0 : undefined}
      >
        <Grid
          horizontal
          rowTickValues={panel.y.ticks}
          mode={axes?.y?.gridMode}
        />
        {fromZero && (axes?.y?.gridMode ?? "lines") === "lines" && <ZeroLine />}
        <MarksUnder {...under} />
        <ThresholdFill
          panel={panel}
          xType={plot.x.type}
          zeros={nulls === "zero"}
          curve={lineCurve(model)}
          still={still}
        />
        {series.map((item) => (
          <Line
            key={item.key}
            dataKey={item.dataKey}
            name={item.name}
            stroke={seriesInk(item)}
            // Never by colour alone: the emphasised line is also the heavier one.
            strokeWidth={item.emphasised ? 2.5 : 1.75}
            curve={lineCurve(model)}
            animate={!atOnce}
            fadeEdges={false}
            showHighlight={false}
            seriesLabel={several || item.showName ? "end" : "none"}
            valueLabels={lineValues(model, item)}
          />
        ))}
        <YAxis
          title={titles?.y}
          domain={panel.y.domain}
          // No tick is no number: the library would choose its own for an empty list.
          formatValue={panel.y.ticks.length === 0 ? () => "" : undefined}
          ticks={panel.y.ticks}
          // A panel names its unit beside its title, with the last value.
          // The library writes the unit on its own last tick, also where Atlas has no number.
          unit={
            plot.split || panel.y.ticks.length === 0
              ? undefined
              : (plot.unit ?? undefined)
          }
          unitOn="last"
          valueFormat={
            plot.format
              ? (model.form.design.valueFormat as ChartSpec["valueFormat"])
              : undefined
          }
        />
        <XLabels plot={plot} title={titles?.x} />
        <EndDots panel={panel} xType={plot.x.type} zeros={nulls === "zero"} />
        <PointDots
          panel={panel}
          xType={plot.x.type}
          marks={plot.emphasis.marks}
        />
        <HoverSurface model={model} panel={panel}>
          <MarksOver
            {...under}
            phone={model.width === "phone"}
            onKeyed={onKeyed}
          />
        </HoverSurface>
        <PlotProbe panel={panel} plot={plot} />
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

/** The library drawings over an x axis, which mark and report a shared x value themselves. */
const HOVER_LINKED = ["line", "area", "stream"];

/**
 * The bar the pointer is over, as the number of its x value; -1 outside the bars. The library
 * reports no hovered bar: its plot is the first, unseen rectangle of the drawing's group, cut
 * into one equal column (or row, for lying bars) per x value.
 */
function barIndexAt(
  root: HTMLElement,
  event: ReactPointerEvent,
  count: number,
  lying: boolean,
): number {
  const box = root
    .querySelector('svg > g[transform] > rect[fill="transparent"]:first-child')
    ?.getBoundingClientRect();
  if (!box || box.width <= 0 || box.height <= 0 || count === 0) return -1;
  const across = (event.clientX - box.left) / box.width;
  const down = (event.clientY - box.top) / box.height;
  if (across < 0 || across >= 1 || down < 0 || down >= 1) return -1;
  return Math.floor((lying ? down : across) * count);
}

/** The gap between the bars of one x value, in pixels, where there is room for it. */
const BAR_GAP = 4;
/**
 * That gap when `length` pixels hold `count` x values of `series` bars each: never more than a
 * quarter of a bar's share. The library keeps its 4 px however little room there is, and bars
 * with less than that between them are not drawn at all.
 */
const barGap = (length: number, count: number, series: number) =>
  Math.min(BAR_GAP, length / Math.max(1, count) / (4 * Math.max(1, series)));

/**
 * The height lying bars need, in pixels: each row has room for its name and for a bar per series
 * that can be seen, however low the chart would be otherwise. Past `most` a list is too long to
 * read as a drawing; its rows share that height, and names without room are left out.
 */
const LYING = { name: 22, bar: 10, axis: 60, most: 1200 } as const;
const lyingHeight = (usual: number, rows: number, series: number) =>
  Math.max(
    usual,
    Math.min(
      LYING.most,
      LYING.axis + rows * Math.max(LYING.name, series * LYING.bar),
    ),
  );

/** How many groups the rows of a drawing stand in, each with a row of its own. */
const groupsOf = ({ data, groupBy }: Pick<ChartSpec, "data" | "groupBy">) =>
  groupBy ? new Set(data.map((row) => row[groupBy])).size : 0;

/**
 * Which bars of a series "Values on the chart" writes a value on, by the rule the library has
 * for lines: the first, the last or the highest value in the data, or every one.
 */
function labelledRow(
  rows: ChartSpec["data"],
  key: string,
  placement: string,
): (row: Record<string, unknown>) => boolean {
  if (placement === "all") return () => true;
  const filled = rows.filter((row) => Number.isFinite(row[key]));
  const picked =
    placement === "first"
      ? filled[0]
      : placement === "last"
        ? filled.at(-1)
        : filled.reduce<(typeof filled)[number] | undefined>(
            (top, row) =>
              top && Number(top[key]) >= Number(row[key]) ? top : row,
            undefined,
          );
  return (row) => picked !== undefined && row.x === picked.x;
}

/**
 * The range of lying bars' values: the library reads it off a child named `YAxis`, also where the
 * axis itself is the one along x.
 */
function LyingRange(_props: { domain: [number, number] }) {
  return null;
}
LyingRange.displayName = "YAxis";

/**
 * DG-557: the value axis of lying bars that grow from a middle line. A number on either side of
 * the line is an amount, so none has a minus sign; the library's own axis writes them signed and
 * takes no other text. Its ticks stand where the library's grid lines are.
 */
function AmountAxis({
  title,
  valueFormat,
}: {
  title?: string;
  valueFormat: ChartSpec["valueFormat"];
}) {
  const { containerRef } = useChartStable();
  const { yScale, margin, innerWidth, innerHeight } = useChart();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const ticks = useMemo(
    () => yScale.ticks(innerWidth < 320 ? 3 : 5),
    [innerWidth, yScale],
  );
  const format = useChartValueSetFormatter(ticks.map(Math.abs), valueFormat);
  const container = containerRef.current;
  if (!mounted || !container || innerWidth <= 0) return null;
  return createPortal(
    <div
      aria-hidden="true"
      data-slot="bar-value-axis"
      className="pointer-events-none absolute"
      style={{
        left: margin.left,
        width: innerWidth,
        top: margin.top + innerHeight + 6,
      }}
    >
      {ticks.map((tick) => (
        <span
          key={tick}
          className="absolute -translate-x-1/2 text-meta whitespace-nowrap tabular-nums"
          style={{ left: yScale(tick), color: "var(--chart-label)" }}
        >
          {format(Math.abs(tick))}
          {title && tick === ticks.at(-1) ? ` ${title}` : null}
        </span>
      ))}
    </div>,
    container,
  );
}

/** DG-557: writes into the drawing what its bars stand for (`chart-parts.ts`). */
function BarParts({
  series,
  nameOf,
}: {
  series: readonly ChartSeriesSpec[];
  /** The name a comment knows an x value by; undefined where it has none. */
  nameOf: (x: unknown) => string | undefined;
}) {
  // The rows as they stand: sorted, and between the groups' own rows.
  const { data } = useChartStable();
  const parts = useMemo(
    () =>
      writeChartParts({
        categories: data.map((row) => nameOf(row.x)),
        series: series.map(({ key, label }) => ({
          name: label ?? key,
          values: data.map((row) => {
            const value = row[key];
            return typeof value === "number" ? value : null;
          }),
        })),
      }),
    [data, series, nameOf],
  );
  return parts === null ? null : <g {...{ [CHART_PARTS]: parts }} />;
}

/** Tells the bars how many pixels long their value axis is, which only the drawing knows. */
function AxisLength({
  lying,
  onLength,
}: {
  lying: boolean;
  onLength: (length: number) => void;
}) {
  const { innerWidth, innerHeight } = useChart();
  const length = lying ? innerWidth : innerHeight;
  useEffect(() => onLength(length), [length, onLength]);
  return null;
}

/**
 * The room a value needs inside its part of a stack, in pixels: a line standing, its own width
 * lying. The library writes it into a part of any size, over the parts beside it.
 */
const valueRoom = (text: string, lying: boolean) =>
  lying ? text.length * 7 + 12 : 22;

/** How stacked bars stand: their amounts on each other, filling 100 %, or from a middle line. */
type BarStack = "amounts" | "shares" | "middle";

/**
 * Around standing bars, as around the lines beside them: the library's own 40 pixels on every side
 * leave a low chart almost no height.
 */
const STANDING_MARGIN = { top: 16, right: 12, bottom: 32, left: 40 };

/**
 * Bars beside each other or on each other, standing or lying, from the same parts and the same
 * spec as the general drawing's bars. Lying, their values run along x and their names along y.
 */
function Bars({
  spec,
  lying,
  dates,
  range,
  plotHeight: usualHeight,
  unit,
  write,
  stack,
  selectionStates,
  onDatapointClick,
  atOnce,
  nameOf,
  overlays,
  noValue,
  leftOut,
  beside,
}: {
  spec: ChartSpec;
  /** DG-557: what the tooltip says for a missing value, in the chart's language. */
  noValue: string;
  /** DG-557: series keys a step leaves out, handed over only to keep the others in place. */
  leftOut: ReadonlySet<string>;
  /** DG-557: by field, how a comparison or target not written like the axis writes its values. */
  beside: Record<string, (value: number) => string>;
  /** DG-563: the targets, ticked over each bar. */
  overlays: NonNullable<ComponentProps<typeof BarChart>["overlays"]>;
  lying: boolean;
  /** The bars stand over dates. */
  dates: boolean;
  /** DG-558: the value range that stays at every step; null where the library chooses it. */
  range: [number, number] | null;
  plotHeight: number;
  /** The values' unit, which the tooltip writes after each. */
  unit: string | null;
  /** Given, how each series writes its values: in its own unit and format. */
  write?: ((value: number, x: unknown) => string)[];
  /** DG-557: how the bars of one x value stand on each other; null for bars beside each other. */
  stack: BarStack | null;
  /** Given, the bars of the other x values are marked as left out (`AutoDrawing`). */
  selectionStates?: ChartSelectionStatesResolver;
  /** DG-556: given while the chart is edited, which bar was clicked. */
  onDatapointClick?: ComponentProps<typeof BarChart>["onDatapointClick"];
  /** The bars stand there at once. */
  atOnce: boolean;
  /** DG-557: the name a comment knows an x value by; null where its bars take none. */
  nameOf: ((x: unknown) => string | undefined) | null;
}) {
  // Standing bars share the width, which only the place the chart stands in knows.
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    // Not the bounding box: a scaled slide would report its scaled width.
    const measure = () => setWidth(element.offsetWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const series = spec.series as ChartSeriesSpec[];
  const palette = resolvePalette("categorical", series.length, {
    explicit: true,
  });
  const { annotations, axes, comparison, currency } = spec;
  // Grouped, the library writes each group's name in a row of its own.
  const groups = groupsOf(spec);
  const abreast = stack ? 1 : series.length;
  const plotHeight = lying
    ? lyingHeight(usualHeight, spec.data.length + groups, abreast)
    : usualHeight;
  const groupGap = barGap(
    lying ? plotHeight : width,
    spec.data.length,
    abreast,
  );
  const valueFormat =
    spec.valueFormat === "currency" && currency
      ? ({ style: "currency", abbreviate: "auto", currency } as const)
      : spec.valueFormat;
  const placement = spec.labels?.values?.placement;
  const middleTicks = useMemo(
    () =>
      stack === "middle" && range ? niceScale(range[0], range[1]).ticks : [],
    [stack, range],
  );
  const amountOf = useChartValueSetFormatter(
    middleTicks.map(Math.abs),
    valueFormat,
  );
  const ticks =
    stack === "shares" && range?.[1] === 100
      ? SHARE_TICKS
      : middleTicks.length > 0
        ? middleTicks
        : undefined;
  const [axisLength, setAxisLength] = useState(0);
  const labelText = useChartValueSetFormatter(
    spec.data
      .flatMap((row) => series.map((item) => row[item.key]))
      .filter((value) => typeof value === "number"),
    valueFormat,
  );
  /** Whether a value fits in its part of a stack. */
  const fits = (value: unknown) =>
    !stack ||
    (typeof value === "number" &&
      range !== null &&
      (Math.abs(value) / (range[1] - range[0])) * axisLength >=
        valueRoom(labelText(value), lying));
  // The library's own tooltip writes 0 for a missing value. Where one is missing, or the series
  // write their values apart, the rows are made here, with the comparison and targets it adds.
  const ownRows =
    write !== undefined ||
    Object.keys(beside).length > 0 ||
    spec.data.some((row) =>
      [...series, ...(comparison ? [comparison] : [])].some(
        (item) => typeof row[item.key] !== "number",
      ),
    );
  const tooltipUnit =
    spec.valueFormat === "currency" || spec.valueFormat === "percent"
      ? undefined
      : (unit ?? undefined);
  /** The value of a comparison or a target: in its own column's unit where that differs. */
  const besideValue = (key: string, value: number) => {
    const own = beside[key];
    return own
      ? { value: own(value), unit: undefined }
      : { value, unit: tooltipUnit };
  };
  const tooltipRows = (point: Record<string, unknown>) => [
    ...series.flatMap((item, at) => {
      if (leftOut.has(item.key)) return [];
      const value = point[item.key];
      return {
        color: item.color ?? palette[at] ?? "currentColor",
        label: item.label ?? item.key,
        value:
          typeof value === "number"
            ? (write?.[at]?.(value, point.x) ?? value)
            : // A period without shares still has its amounts: 0 is one (`writeShare`).
              (stack === "shares" && write?.[at]?.(Number.NaN, point.x)) ||
              noValue,
        unit: write ? undefined : tooltipUnit,
      };
    }),
    ...(comparison
      ? [
          {
            color: "var(--chart-mono-3)",
            label: comparison.label ?? comparison.key,
            ...(typeof point[comparison.key] === "number"
              ? besideValue(comparison.key, point[comparison.key] as number)
              : { value: noValue }),
          },
        ]
      : []),
    // An x value without a target has none: that is no missing value.
    ...overlays.flatMap((overlay) => {
      if (overlay.kind === "range") return [];
      const value = point[overlay.key];
      return typeof value === "number"
        ? {
            color: chartCssVars.foreground,
            label: overlay.label ?? overlay.key,
            ...besideValue(overlay.key, value),
          }
        : [];
    }),
  ];
  const labelFilter = (key: string, at: string) => {
    const picked = labelledRow(spec.data, key, at);
    return (row: Record<string, unknown>) => picked(row) && fits(row[key]);
  };
  return (
    <div ref={box}>
      <BarChart
        data={spec.data}
        xDataKey={spec.x}
        // Shares are worked out before (`sharesChart`), so they stand on each other like amounts.
        stacked={stack === "middle" ? "diverging" : stack !== null}
        orientation={lying ? "horizontal" : "vertical"}
        plotHeight={plotHeight}
        margin={
          // Stacked amounts keep the library's own room around them, as they always had.
          lying || stack === "amounts" || stack === "middle"
            ? undefined
            : // The title of the axis stands under dates in two lines.
              { ...STANDING_MARGIN, ...(axes?.x?.title ? { bottom: 56 } : {}) }
        }
        legend={spec.legend ?? series.length > 1}
        accessibleDescription={withAnnotationDescription(
          spec.description,
          annotations as ChartAnnotation[] | undefined,
        )}
        onDatapointClick={onDatapointClick}
        animationDuration={atOnce ? 0 : undefined}
        selectionStates={selectionStates}
        dimExcluded={selectionStates ? false : undefined}
        sort={spec.sort as ComponentProps<typeof BarChart>["sort"]}
        groupBy={spec.groupBy}
        colorBy={spec.colorBy}
        comparison={
          comparison && { key: comparison.key, label: comparison.label }
        }
        comparisonLabel={spec.labels?.comparison}
        overlays={overlays.length > 0 ? overlays : undefined}
      >
        <Grid
          horizontal={!lying}
          vertical={lying}
          mode={axes?.y?.gridMode}
          rowTickValues={ticks}
        />
        {series.map((item, index) => (
          <Bar
            key={item.key}
            dataKey={item.key}
            name={item.label}
            fill={item.color ?? palette[index]}
            groupGap={groupGap}
            lineCap="round"
            valueFormat={valueFormat}
            labels={
              placement && {
                placement: stack ? "inside" : "outside",
                filter: labelFilter(item.key, placement),
              }
            }
          />
        ))}
        {lying ? (
          <BarYAxis title={axes?.x?.title} />
        ) : (
          <BarXAxis
            title={axes?.x?.title}
            // Dates are written upright, in two lines or every second one.
            fit={dates ? "wrap" : undefined}
          />
        )}
        {lying && stack === "middle" ? (
          <AmountAxis title={axes?.y?.title} valueFormat={valueFormat} />
        ) : lying ? (
          <BarValueAxis title={axes?.y?.title} valueFormat={valueFormat} />
        ) : (
          <YAxis
            title={axes?.y?.title}
            valueFormat={valueFormat}
            formatValue={
              stack === "middle"
                ? (tick) => amountOf(Math.abs(tick))
                : undefined
            }
            domain={range ?? undefined}
            ticks={ticks}
          />
        )}
        {lying && range ? <LyingRange domain={range} /> : null}
        {nameOf ? <BarParts series={series} nameOf={nameOf} /> : null}
        {stack && placement ? (
          <AxisLength lying={lying} onLength={setAxisLength} />
        ) : null}
        {annotations?.length ? (
          <ChartAnnotations annotations={annotations as ChartAnnotation[]} />
        ) : null}
        {/* DG-559: the value pointed at is written out, also where the axis shortens it. */}
        <ChartTooltip
          rows={ownRows ? tooltipRows : undefined}
          // The library colours a dot by the place of its row: a series left out has none.
          showDots={!(ownRows && leftOut.size > 0)}
          valueFormat={
            typeof spec.valueFormat === "object"
              ? { ...spec.valueFormat, optionalDecimals: false }
              : undefined
          }
          unit={tooltipUnit}
        />
      </BarChart>
    </div>
  );
}

/**
 * DG-563: the marks of a library drawing that are not set apart take the context grey. Their
 * shapes only: a value written on a mark keeps its ink.
 */
const GREYS_EXCLUDED =
  "[&_[data-slot=chart-selection-mark][data-selection=excluded]_:is(rect,path,circle)]:[fill:var(--chart-900)]";

/**
 * DG-557: the writers of the comparison and targets of a panel's bars, by their field, for those
 * whose column is not written like the axis: another unit or format, or series written apart. On
 * shares a target stands on the percent axis as it is, so it is written like its ticks.
 */
function besideWriters(
  plot: ChartSheetModel["plot"],
  panel: SheetPanel,
  comparison: string | undefined,
  shares: boolean,
) {
  const apart = writesApart(panel.series);
  const fields = [
    ...Object.keys(plot.columnUnits)
      .filter((column) => designColumnField(column) === comparison)
      .map((column) => [comparison as string, column]),
    ...panel.marks.targets.map((target) => [
      targetKey(target.id),
      target.column,
    ]),
  ] as [string, string][];
  return Object.fromEntries(
    fields.flatMap(([field, column]) => {
      if (shares) {
        const write = (value: number) =>
          sheetValueText(plot, { unit: plot.unit }, value);
        return [[field, write] as const];
      }
      const own = plot.columnUnits[column];
      if (
        !own ||
        (!apart &&
          own.unit === plot.unit &&
          JSON.stringify(own.writing.format) === JSON.stringify(plot.format))
      )
        return [];
      const write = (value: number) =>
        sheetValueText({ ...plot, decimals: decimalsOf(value) }, own, value);
      return [[field, write] as const];
    }),
  );
}

/** The chart through the library's general drawing: one chart, every series. */
function AutoDrawing({
  model,
  panel,
  shares,
  editing,
}: {
  model: ChartSheetModel;
  panel: SheetPanel;
  /** DG-562: the hovered x value is shared with the other parts. */
  shares: boolean;
  /** DG-556: given while the chart is edited. */
  editing: PlotEditing | null;
}) {
  const { plot } = model;
  const { hover, setHover, setDragging, atOnce } = useContext(PlotContext);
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
  // DG-559: bars stand over their dates as the chart writes them.
  const xTexts = useMemo(
    () => (model.form.draws === "bar" ? sheetXTexts(plot) : null),
    [model.form.draws, plot],
  );
  // DG-556: while the chart is edited, unseen annotations tell where its values are.
  const isEdited = editing !== null;
  const kinds = markKinds(model.form.id);
  const probes = useMemo(() => {
    const { draws, lying, stacked, design } = model.form;
    if (!isEdited || markKinds(model.form.id).length === 0) return null;
    const { axes }: Pick<ChartSpec, "axes"> = design;
    const scale = panel.range || stacked ? "linear" : axes?.y?.scale;
    return planProbes({
      panel,
      type: plot.x.type,
      values: plot.x.values,
      written: (x) => xTexts?.[sheetXIndex(plot, x)] ?? x,
      lying,
      banded: draws === "bar",
      valueAxis: draws !== "stream",
      stacked: stacked || draws === "stream",
      scale: scale === "log" || scale === "sqrt" ? scale : "linear",
      range: model.form.middle ? panel.range : null,
    });
  }, [isEdited, model.form, panel, plot, xTexts]);
  const spec = useMemo<ChartSpec>(() => {
    const written = <T,>(x: T): T | string =>
      xTexts?.[sheetXIndex(plot, x)] ?? x;
    const design: Pick<ChartSpec, "axes" | "labels" | "legend" | "nulls"> =
      model.form.design;
    const filled =
      design.nulls === "zero"
        ? zeroFilled(
            library.data,
            library.series.map(({ key }) => key),
          )
        : library.data;
    // DG-563: a target's ticks are fields of the bars' rows, which the library draws over them.
    const data =
      model.form.draws === "bar" && panel.marks.targets.length > 0
        ? filled.map((row) => {
            const out: Record<string, unknown> = { ...row };
            for (const target of panel.marks.targets)
              out[targetKey(target.id)] =
                target.points.find((point) => point.x === row.x)?.value ?? null;
            return out;
          })
        : filled;
    // Lying bars have their values along x and their names along y.
    const across = (axis: "x" | "y") => (axis === "y") !== model.form.lying;
    const endOf = (axis: "x" | "y", end: string | number) =>
      axis === "x" ? written(end) : end;
    const annotations: ChartSpecAnnotation[] = [
      ...((probes?.annotations ?? []) as ChartSpecAnnotation[]),
      ...panel.marks.referenceLines.map((line): ChartSpecAnnotation => ({
        kind: "line",
        ...(across("y") ? { y: line.value } : { x: line.value }),
        label: line.text || undefined,
        style: "dashed",
      })),
      ...panel.marks.ranges.map((range): ChartSpecAnnotation => ({
        kind: "range",
        ...(across(range.axis)
          ? {
              y1: endOf(range.axis, range.from),
              y2: endOf(range.axis, range.to),
            }
          : {
              x1: endOf(range.axis, range.from),
              x2: endOf(range.axis, range.to),
            }),
        label: range.label || undefined,
      })),
    ];
    return withoutValueAxis({
      // The drawing options first: what the chart format itself says always wins.
      ...model.form.design,
      // The fields the encoding sets in the library's shape (y2, group, hierarchy, ...).
      ...library.fields,
      type: (model.form.draws ?? undefined) as ChartType | undefined,
      // DG-557: the library writes the total of the slices in the hole.
      donut:
        (model.form.id === "donut" &&
          drawnHeight(model) >= DONUT_LEAST_HEIGHT) ||
        undefined,
      data: xTexts ? data.map((row) => ({ ...row, x: written(row.x) })) : data,
      x: "x",
      xType: xTexts
        ? "category"
        : model.plot.x.type === "date"
          ? "time"
          : model.plot.x.type === "number"
            ? "number"
            : "category",
      series: library.series,
      // DG-562: the sheet writes one colour key for every part that shares the colours.
      // DG-563: a panel with a baseline has no legend; the key over the panels names it once.
      ...(model.plot.linked || panel.series.some((item) => item.baseline)
        ? { legend: false }
        : // DG-558: the one series a step draws is named like the several it is one of.
          // Areas side by side have their names at their ends, every other form a legend.
          // A ranking has the name of each line at both ends; its one series is only the values.
          panel.named &&
            library.series.length === 1 &&
            model.form.draws !== "bump"
          ? model.form.draws === "area" && !model.form.stacked
            ? { labels: { series: "end", ...design.labels } }
            : { legend: design.legend ?? true }
          : {}),
      ...(panel.range
        ? {
            axes: {
              ...design.axes,
              y: {
                ...design.axes?.y,
                domain: panel.range,
                // The range is worked out for a linear axis, the only one a stack can have.
                scale: "linear" as const,
              },
            },
          }
        : {}),
      stacked: model.form.stacked || undefined,
      description: panel.description,
      annotations: annotations.length > 0 ? annotations : undefined,
    });
  }, [model, plot, panel, library, xTexts, probes]);
  const draws = model.form.draws ?? "";
  const linksHover = shares && HOVER_LINKED.includes(draws);
  // Bars grouped into blocks have rows of their own between the x values.
  const linksBars = shares && draws === "bar" && spec.groupBy === undefined;
  const { key: panelKey } = panel;
  const onHoverCategory = useCallback(
    (category: ChartHoverCategory) => {
      const index = sheetXIndex(plot, category);
      setHover(index < 0 ? null : { index, panelKey, by: "pointer" });
    },
    [plot, panelKey, setHover],
  );
  const linkedIndex = hover?.by === "link" ? hover.index : -1;
  const linkedValue = linkedIndex < 0 ? null : plot.x.values[linkedIndex];
  const hoverCategory: ChartHoverCategory =
    linkedValue === null || linkedValue === undefined
      ? null
      : plot.x.type === "date"
        ? new Date(linkedValue)
        : linkedValue;
  // DG-557: a comment names a bar by the text in the chart's data, not as the axis writes it. Two
  // rows of one name are two bars of which neither is meant, as are the panels of a split chart.
  const nameOf = useMemo(() => {
    if (plot.split) return null;
    const names = plot.x.values.map((x) => plainName(String(x)));
    return (x: unknown) => {
      const name =
        names[
          xTexts
            ? xTexts.indexOf(String(x))
            : sheetXIndex(plot, x as ChartHoverCategory)
        ];
      return name && names.indexOf(name) === names.lastIndexOf(name)
        ? name
        : undefined;
    };
  }, [plot, xTexts]);
  // DG-563: single values set apart grey every other mark; a part pointing at an x value wins.
  const setsApart = plot.emphasis.marks.length > 0;
  const fades = linkedIndex >= 0 || !setsApart;
  const selectionStates = useCallback(
    (category: unknown, series?: string, row?: Record<string, unknown>) => {
      const x = row?.x ?? category;
      const index = xTexts ? xTexts.indexOf(String(x)) : sheetXIndex(plot, x);
      if (fades)
        return linkedIndex < 0 || index === linkedIndex
          ? ("associated" as const)
          : ("excluded" as const);
      const named = panel.series.find(
        (item) =>
          item.dataKey === series ||
          item.key === series ||
          (series !== undefined && item.name === series),
      );
      return (
        sheetMarkState(
          plot,
          index,
          named?.key ??
            (panel.series.length === 1 ? (panel.series[0]?.key ?? null) : null),
        ) ?? ("associated" as const)
      );
    },
    [plot, panel, fades, linkedIndex, xTexts],
  );
  const resolves = linksBars || setsApart;
  // DG-557: a share is read out with the amount behind it. A period with no amount above 0 has no
  // share: its amount is read alone, and null says there is no amount either.
  const writeShare = (at: number, x: unknown) => {
    const index = xTexts
      ? xTexts.indexOf(String(x))
      : sheetXIndex(plot, x as ChartHoverCategory);
    const item = panel.series[at];
    const share = item && panel.data[index]?.[item.dataKey];
    if (!item) return null;
    return typeof share === "number"
      ? shareText(plot, item, share, index)
      : (item.amountTexts?.[index] ?? null);
  };
  // The library names the datum of a click before the click reaches the stage around it:
  // its series, and its x value (DG-563: a second click selects that one value).
  const picked = useRef<PickedDatum | null>(null);
  const pick = isEdited
    ? (point: {
        seriesKey?: string;
        seriesLabel?: string;
        category?: unknown;
      }) => {
        const named = panel.series.find(
          (item) =>
            item.dataKey === point.seriesKey ||
            item.key === point.seriesKey ||
            (point.seriesLabel !== undefined &&
              item.name === point.seriesLabel),
        );
        const index = xTexts
          ? xTexts.indexOf(String(point.category))
          : sheetXIndex(plot, point.category as ChartHoverCategory);
        picked.current = {
          series:
            named?.key ??
            (panel.series.length === 1 ? (panel.series[0]?.key ?? null) : null),
          x: plot.x.values[index] ?? null,
        };
      }
    : undefined;
  // Sorted bars do not stand in the order of the x values.
  const readsBars = linksBars && spec.sort === undefined;
  const readBar = (event: ReactPointerEvent<HTMLDivElement>) => {
    const index = barIndexAt(
      event.currentTarget,
      event,
      plot.x.values.length,
      model.form.lying,
    );
    setHover(
      index < 0
        ? null
        : {
            index,
            panelKey,
            by: event.pointerType === "touch" ? "touch" : "pointer",
          },
    );
  };
  // A new encoding draws a new chart: the library keeps an axis across data changes. Stacked bars
  // keep their drawing while they are edited: their axis comes from the sheet, and a new drawing
  // would grow its bars again at every step of a dragged period.
  const keepsBars = atOnce && draws === "bar" && model.form.stacked;
  const drawingKey = `${model.form.id}|${model.plot.x.key}|${keepsBars ? "" : endsOf(plot)}|${writingOf(plot)}|${panel.range?.join(":") ?? ""}|${library.series.map((item) => `${item.key}:${item.label}`).join(",")}`;
  const placement = spec.labels?.values?.placement;
  const palette = resolvePalette("categorical", library.series.length, {
    explicit: true,
  });
  const shareColors = (spec.series as ChartSeriesSpec[]).map(
    (item, at) => item.color ?? palette[at] ?? "currentColor",
  );
  // The general drawing writes a title it is given above the chart, where the
  // sheet's headline already stands: the name goes on a group around it.
  const chart = (
    <ChartConfigProvider value={WIDE_FURNITURE}>
      {draws === "area" && model.form.shares ? (
        <SharesArea
          key={drawingKey}
          spec={spec}
          colors={shareColors}
          plotHeight={drawnHeight(model)}
          write={(at, share) => {
            const item = panel.series[at];
            return item ? sheetValueText(plot, item, share) : "";
          }}
          writeAt={writeShare}
          noValue={chartWords(plot.language).noValue}
          labelled={
            placement
              ? (seriesKey) => labelledRow(spec.data, seriesKey, placement)
              : null
          }
          onDatapointClick={pick}
          {...(linksHover ? { hoverCategory, onHoverCategory } : {})}
        />
      ) : draws === "bar" ? (
        <Bars
          key={drawingKey}
          overlays={panel.marks.targets.map((target) => ({
            kind: "value" as const,
            key: targetKey(target.id),
            label: target.text,
            marker: "tick" as const,
          }))}
          atOnce={atOnce}
          noValue={chartWords(plot.language).noValue}
          leftOut={
            new Set(
              library.series
                .map(({ key }) => key)
                .filter(
                  (key) =>
                    !panel.series.some(
                      (one) => one.name === key || one.dataKey === key,
                    ),
                ),
            )
          }
          beside={besideWriters(
            plot,
            panel,
            spec.comparison?.key,
            model.form.shares,
          )}
          spec={spec}
          lying={model.form.lying}
          dates={xTexts !== null}
          range={panel.range}
          plotHeight={drawnHeight(model)}
          unit={plot.unit}
          stack={
            !model.form.stacked
              ? null
              : model.form.shares
                ? "shares"
                : model.form.middle
                  ? "middle"
                  : "amounts"
          }
          write={
            model.form.shares
              ? panel.series.map(
                  (_item, at) => (_value, x) => writeShare(at, x) ?? "",
                )
              : writesApart(panel.series) &&
                  typeof spec.valueFormat !== "string"
                ? library.series.map(({ key }) => {
                    // A step can leave series out of the panel that the drawing still knows.
                    const item = panel.series.find(
                      (one) => one.name === key || one.dataKey === key,
                    );
                    return (value) =>
                      item ? sheetValueText(plot, item, value) : "";
                  })
                : undefined
          }
          selectionStates={resolves ? selectionStates : undefined}
          onDatapointClick={pick}
          nameOf={nameOf}
        />
      ) : (
        <AutoChart
          onDatapointClick={pick}
          {...(linksHover ? { hoverCategory, onHoverCategory } : {})}
          {...(resolves ? { selectionStates, dimExcluded: false } : {})}
          key={drawingKey}
          className={draws === "stream" ? NO_VALUE_AXIS : undefined}
          spec={spec}
          plotHeight={
            // DG-557: a lying waterfall has a row per change, and one per subtotal of a group.
            model.form.lying
              ? lyingHeight(
                  drawnHeight(model),
                  spec.data.length + groupsOf(spec),
                  1,
                )
              : drawnHeight(model)
          }
        />
      )}
    </ChartConfigProvider>
  );
  return (
    <div
      role="group"
      aria-label={plot.title ?? model.name}
      data-part="chart-auto"
      data-linked-x={linkedValue ?? undefined}
      // The bars of the x values another part does not point at fade; the marks not set apart
      // take the grey of the context.
      className={
        linksBars && fades
          ? "[&_[data-selection=excluded]]:opacity-30"
          : setsApart
            ? GREYS_EXCLUDED
            : undefined
      }
      data-sets-apart={setsApart || undefined}
      style={
        {
          [LIBRARY_CONTEXT_VARIABLE]: SHEET_INK.context,
          [LIBRARY_EMPHASIS_VARIABLE]: SHEET_INK.emphasis,
        } as CSSProperties
      }
      onPointerMove={readsBars ? readBar : undefined}
      onPointerDown={readsBars ? readBar : undefined}
      onPointerLeave={
        readsBars
          ? (event) => {
              if (event.pointerType !== "touch") setHover(null);
            }
          : undefined
      }
    >
      <p className="sr-only">{panel.description}</p>
      {editing ? (
        <PlotStage
          {...editing}
          panel={panel}
          axes={model.form.axes}
          kinds={kinds}
          // Dumbbells lie unless their direction says otherwise.
          lying={
            model.form.lying ||
            (draws === "dumbbell" && spec.orientation !== "vertical")
          }
          probes={probes}
          barsFirst={draws === "bar"}
          picked={picked}
          selectsValues={VALUE_DRAWS.includes(draws)}
          onDragChange={setDragging}
        >
          {chart}
        </PlotStage>
      ) : (
        chart
      )}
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

/** The marks of a drawing as buttons that select one, like the series' buttons. */
function MarkButtons({
  panel,
  selected,
  onSelect,
}: Pick<ChartSheetPlotProps, "selected" | "onSelect"> & {
  panel: SheetPanel;
}) {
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
    ...panel.marks.targets.map((mark) => ({
      id: mark.id,
      name: mark.text || "Target",
    })),
  ];
  if (!onSelect || marks.length === 0) return null;
  return (
    <div className="sr-only focus-within:not-sr-only focus-within:flex focus-within:flex-wrap focus-within:gap-2 focus-within:text-xs">
      {marks.map((mark) => (
        <button
          key={mark.id}
          type="button"
          data-part="chart-mark-button"
          data-mark={mark.id}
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
  );
}

/**
 * DG-563: the one series drawn grey behind every library panel, named once over the panels, so
 * the panels keep one height and no legend of their own.
 */
function BaselineKey({ panel }: { panel: SheetPanel | undefined }) {
  const baseline = panel?.series.find((item) => item.baseline);
  if (!baseline) return null;
  return (
    <p
      data-part="chart-panels-baseline"
      className="mb-2 flex items-center gap-2 text-xs leading-4"
      style={{ color: SHEET_INK.muted }}
    >
      <span
        aria-hidden="true"
        className="inline-block h-2 w-3 shrink-0 rounded-sm"
        style={{ background: SHEET_INK.context }}
      />
      {baseline.name}
    </p>
  );
}

/**
 * DG-556: the notes drawn as numbers, written out under the chart. While the chart is edited an
 * entry selects its note.
 */
function NoteKey({
  panel,
  keyed,
  selected,
  onSelect,
}: Pick<ChartSheetPlotProps, "selected" | "onSelect"> & {
  panel: SheetPanel;
  keyed: readonly string[];
}) {
  const notes = keyed.flatMap(
    (id) => panel.marks.notes.find((note) => note.id === id) ?? [],
  );
  if (notes.length === 0) return null;
  return (
    <ol
      data-part="chart-note-key"
      className="mt-1 flex flex-col gap-1 text-xs leading-4"
      style={{ color: SHEET_INK.mark }}
    >
      {notes.map((note, index) => (
        <li key={note.id} data-mark={note.id} className="flex gap-2">
          <span
            aria-hidden="true"
            className="flex size-4 shrink-0 items-center justify-center rounded-full text-xs font-bold"
            style={{
              background: SHEET_INK.mark,
              color: "var(--card, var(--background))",
            }}
          >
            {index + 1}
          </span>
          {onSelect ? (
            <button
              type="button"
              aria-pressed={isSelected(selected, "mark", note.id)}
              className="min-w-0 rounded-sm text-start focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              style={{
                boxShadow: isSelected(selected, "mark", note.id)
                  ? SHEET_SELECTED_RING
                  : undefined,
              }}
              onClick={(event) => {
                event.stopPropagation();
                onSelect({ kind: "mark", id: note.id });
              }}
            >
              {note.text}
            </button>
          ) : (
            <span className="min-w-0">{note.text}</span>
          )}
        </li>
      ))}
    </ol>
  );
}

/** The axes of a drawing as buttons that select one, like the series' buttons. */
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

/**
 * The line over a small chart: what it shows, and its last value; while a point is hovered, its
 * value there. A panel is named by its value of the panel column, a chart part that draws one
 * series by that series (DG-562). Without an order on x there is no last value to write.
 */
function PanelHeader({
  id,
  model,
  panel,
  here,
  on = false,
  onSelect,
}: {
  id?: string;
  model: ChartSheetModel;
  panel: SheetPanel;
  here: SheetHoverPanel | null;
  on?: boolean;
  /** Given, the title is a button that selects the panel. */
  onSelect?: () => void;
}) {
  const { plot } = model;
  const title = plot.split ? panel.title : plot.title;
  // With shared colours the key and the marks carry the series' colour; the title stays plain ink,
  // and its weight says which panel is emphasised.
  const titleInk =
    panel.emphasised && !plot.linked ? SHEET_INK.emphasis : undefined;
  // A panel's last value is the end of its line; bars and slices over names have no last one.
  const resting =
    (plot.split && model.form.mode === "line") || plot.x.type !== "text"
      ? panel.lastText
      : null;
  const value = here?.valueText ?? resting;
  return (
    <div className="flex items-baseline justify-between gap-2 text-[13px] leading-[18px]">
      <h3
        id={id}
        data-part="chart-panel-title"
        className="min-w-0 truncate"
        style={{
          // Never by colour alone: the emphasised panel's title is also the heavier one.
          fontWeight: panel.emphasised
            ? 700
            : plot.emphasis.key !== null
              ? 500
              : 600,
          color: titleInk,
        }}
      >
        {onSelect ? (
          <button
            type="button"
            aria-pressed={on}
            className="rounded-sm font-[inherit] text-inherit focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            onClick={(event) => {
              event.stopPropagation();
              onSelect();
            }}
          >
            {title}
          </button>
        ) : (
          title
        )}
      </h3>
      {value ? (
        <span
          data-part="chart-panel-last"
          // While a point is hovered, the panel's value there stands in for its last value.
          data-hover={here?.valueText ? "" : undefined}
          className="shrink-0 tabular-nums"
          style={{
            color: panel.emphasised ? titleInk : SHEET_INK.muted,
            fontWeight: panel.emphasised ? 600 : 400,
          }}
        >
          {value}
        </span>
      ) : null}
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
  const { split, language } = model.plot;
  const noValue = sayChart(chartWords(language).hasNoValue, {
    name: "",
  }).trim();
  const titled = split || model.plot.title !== null;
  const { hover, setHover, setDragging } = useContext(PlotContext);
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
    else if (event.key === "Escape" && hover && hover.by !== "link") {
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
  const [keyed, setKeyed] = useState<readonly string[]>([]);
  const onKeyed = useCallback(
    (ids: readonly string[]) =>
      setKeyed((now) => (now.join("\n") === ids.join("\n") ? now : ids)),
    [],
  );
  const editing = editingOf(props);
  const drawing = (
    <div
      data-part="chart-panel-values"
      role="group"
      tabIndex={0}
      aria-label={`${panel.title}: values. Left and right arrow keys move along the points.`}
      className="rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      onKeyDown={onKeyDown}
      onBlur={() => {
        if (hover?.by === "key" && hover.panelKey === panel.key) setHover(null);
      }}
    >
      <PanelChart {...props} onKeyed={onKeyed} />
    </div>
  );
  return (
    <section
      data-part="chart-panel"
      data-panel={panel.key}
      data-emphasised={panel.emphasised ? "" : undefined}
      data-selected={on ? "" : undefined}
      aria-labelledby={titled ? titleId : undefined}
      aria-label={titled ? undefined : panel.title}
      className={`relative min-w-0 rounded-sm ${props.still ? "" : LINES_MOVE}`}
      style={{
        boxShadow: on ? SHEET_SELECTED_RING : undefined,
        cursor: selectPanel ? "pointer" : undefined,
      }}
      onClick={selectPanel}
    >
      {titled ? (
        <PanelHeader
          id={titleId}
          model={model}
          panel={panel}
          here={here}
          on={on}
          onSelect={selectPanel}
        />
      ) : null}
      {editing ? (
        <PlotStage
          {...editing}
          panel={panel}
          axes={model.form.axes}
          kinds={markKinds(model.form.id)}
          lying={false}
          ownLines
          selectsValues
          keyed={keyed}
          onDragChange={setDragging}
        >
          {drawing}
        </PlotStage>
      ) : props.interactive === false ? (
        <PanelChart {...props} onKeyed={onKeyed} />
      ) : (
        drawing
      )}
      <NoteKey
        panel={panel}
        keyed={keyed}
        selected={selected}
        onSelect={onSelect}
      />
      {told &&
      here &&
      hover?.panelKey === panel.key &&
      anchor?.panelKey === panel.key ? (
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
              <span className="tabular-nums">{row.text ?? noValue}</span>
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
      <MarkButtons panel={panel} selected={selected} onSelect={onSelect} />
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
    partId = "",
    linkedX = null,
    onHoverX,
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
  const shares = interactive && onHoverX !== undefined && !dragging;
  const hovers = interactive && form.mode === "line" && !dragging;
  // A point the data no longer has is no hover.
  const own =
    (hovers || shares) && hoverState && hoverState.index < plot.x.values.length
      ? hoverState
      : null;
  // The part's own hover wins over the one of another part (DG-562).
  const linkedIndex = shares && !own ? sheetXIndex(plot, linkedX) : -1;
  const hover = useMemo<HoverState | null>(
    () =>
      own ??
      (linkedIndex < 0
        ? null
        : { index: linkedIndex, panelKey: null, by: "link" }),
    [own, linkedIndex],
  );
  const told = useMemo(
    () => (hover ? sheetHover(model, hover.index, hover.panelKey) : null),
    [model, hover],
  );
  const ownX = own ? (plot.x.values[own.index] ?? null) : null;
  useEffect(() => {
    onHoverX?.(partId, ownX);
  }, [onHoverX, partId, ownX]);
  useEffect(() => () => onHoverX?.(partId, null), [onHoverX, partId]);

  // A touch has no "leave": a tap outside the plot ends the hover.
  const byTouch = hover?.by === "touch";
  useEffect(() => {
    if (!byTouch) return;
    const end = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(
          '[data-part="chart-hover-surface"], [data-part="chart-auto"]',
        ) &&
        // A tap in another part of the sheet is that part's.
        (partId === "" ||
          target
            .closest('[data-part="chart-plot"]')
            ?.getAttribute("data-part-id") === partId)
      )
        return;
      setHoverState(null);
    };
    document.addEventListener("pointerdown", end);
    return () => document.removeEventListener("pointerdown", end);
  }, [byTouch, partId]);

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
      // Inside the axis the drag started on; whole units, unless the axis is a narrow one.
      const value = roundToSpan(
        Math.max(Math.min(low, high), Math.min(Math.max(low, high), raw)),
        high - low,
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
  const holdHover = useCallback((next: boolean) => {
    if (next) setHoverState(null);
    setDragging(next);
  }, []);
  const atOnce = still || editingOf(props) !== null;
  const state = useMemo<PlotState>(
    () => ({
      hovers,
      hover,
      setHover,
      setAnchor,
      beginDrag: canDrag ? beginDrag : undefined,
      setDragging: holdHover,
      atOnce,
    }),
    [hovers, hover, setHover, setAnchor, canDrag, beginDrag, holdHover, atOnce],
  );
  const panelProps = { ...props, told, anchor };

  const notDrawn = (
    <NotDrawn>{`The form “${form.label}” is not drawn yet.`}</NotDrawn>
  );
  if (form.mode === "none" || !only) return notDrawn;
  const drawing =
    form.mode === "tiles" ? (
      <FigureTiles {...figureTiles(plot, only)} label={only.description} />
    ) : plot.map ? (
      <DrawingBoundary key={form.id} fallback={notDrawn}>
        <MapView drawing={plot.map} />
      </DrawingBoundary>
    ) : plot.tree ? (
      <DrawingBoundary key={form.id} fallback={notDrawn}>
        <TreeView drawing={plot.tree} onOpen={props.onTreeOpen} />
      </DrawingBoundary>
    ) : plot.links ? (
      <DrawingBoundary key={form.id} fallback={notDrawn}>
        <LinksView drawing={plot.links} />
      </DrawingBoundary>
    ) : plot.table ? (
      <TableView
        drawing={plot.table}
        selected={props.selected}
        onSelect={props.onSelect}
      />
    ) : plot.scale ? (
      <>
        <ScaleBar
          drawing={plot.scale}
          still={atOnce}
          selected={props.selected}
          onSelect={props.onSelect}
        />
        <AxisButtons
          model={model}
          selected={props.selected}
          onSelect={props.onSelect}
        />
        <MarkButtons
          panel={only}
          selected={props.selected}
          onSelect={props.onSelect}
        />
      </>
    ) : form.mode === "auto" && plot.split ? (
      <>
        {/* DG-563: areas, bars and pies split into panels, each a library drawing of its own. */}
        <BaselineKey panel={plot.panels[0]} />
        <div
          data-part="chart-panels"
          className="grid"
          style={{
            gridTemplateColumns: `repeat(${plot.columns}, minmax(0, 1fr))`,
            gap: "20px 24px",
          }}
        >
          {plot.panels.map((panel) => (
            <section
              key={panel.key}
              data-part="chart-panel"
              data-panel={panel.key}
              className="min-w-0"
            >
              <PanelHeader model={model} panel={panel} here={null} />
              <DrawingBoundary key={form.id} fallback={notDrawn}>
                <AutoDrawing
                  model={model}
                  panel={panel}
                  shares={false}
                  editing={editingOf(props)}
                />
              </DrawingBoundary>
            </section>
          ))}
        </div>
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
        <MarkButtons
          panel={only}
          selected={props.selected}
          onSelect={props.onSelect}
        />
      </>
    ) : form.mode === "auto" ? (
      <>
        {plot.title !== null ? (
          <PanelHeader
            model={model}
            panel={only}
            here={told?.panels[0] ?? null}
          />
        ) : null}
        <DrawingBoundary key={form.id} fallback={notDrawn}>
          <AutoDrawing
            model={model}
            panel={only}
            shares={shares}
            editing={editingOf(props)}
          />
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
        <MarkButtons
          panel={only}
          selected={props.selected}
          onSelect={props.onSelect}
        />
      </>
    ) : (
      <>
        {plot.split ? (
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
        )}
        <AxisButtons
          model={model}
          selected={props.selected}
          onSelect={props.onSelect}
        />
      </>
    );
  // DG-559: the library writes its own numbers and dates in the chart's language.
  const localised = plot.language ? (
    <LocaleProvider locale={chartLocale(plot.language)}>
      {drawing}
    </LocaleProvider>
  ) : (
    drawing
  );
  return (
    <PlotContext.Provider value={state}>
      {atOnce ? (
        <StaticChartPreviewProvider>{localised}</StaticChartPreviewProvider>
      ) : (
        localised
      )}
      {hovers ? (
        <div
          data-part="chart-hover-status"
          role="status"
          aria-live="polite"
          className="sr-only"
        >
          {hover?.by === "link" ? "" : (told?.sentence ?? "")}
        </div>
      ) : null}
    </PlotContext.Provider>
  );
}
