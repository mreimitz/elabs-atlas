/**
 * DG-176: the brand-ui drawing of a chart block. Loaded lazily by `chart-block.tsx` (the chart
 * library is large; a document without charts never loads it). One component, `ChartSpecView`,
 * on every surface: the editor's live drawing, the page preview, the published view and the
 * paged print view.
 *
 * Most types draw through brand-ui's `AutoChart` from the block's `ChartSpec` (`chart-head.ts`).
 * Bars use the same parts `AutoChart` uses: the spec has
 * no field for a bar's value labels, its hero bar or a hatched fill, and those are the three
 * things an editorial bar chart needs most (the sample whitepaper's "highlighted columns" and
 * "ranked bars" recipes). The composition mirrors `AutoChart`'s bar branch (grid across the
 * value axis, category axis per orientation, the value axis upright only, annotations, tooltip).
 */
import { useMemo } from "react";
import {
  Area,
  AreaBand,
  AreaChart,
  AutoChart,
  Bar,
  BarChart,
  BarValueAxis,
  BarXAxis,
  BarYAxis,
  ChartAnnotations,
  ChartConfigProvider,
  ChartMultiples,
  ChartTooltip,
  Grid,
  HaloText,
  StaticChartPreviewProvider,
  XAxis,
  YAxis,
  type ChartAnnotation,
  type ChartDatapointClickHandler,
  type ChartSelectionStatesResolver,
  type ChartSpec,
  useChart,
  useChartStable,
  useChartValueSetFormatter,
  useYScale,
  withAnnotationDescription,
} from "@elabs-ai/components-charts";
import {
  chartLegendOf,
  percentAreaOf,
  scaleDisplay,
  scaleToneColor,
  type ChartHead,
  type ScaleSegment,
} from "./chart-head";
import { NO_VALUE_AXIS } from "../../chart/chart-value-scale.mjs";
import { BRAND_BLOCK_PROBLEMS } from "./brand-blocks";

export interface ChartSpecViewProps {
  spec: ChartSpec;
  head: ChartHead;
  /** The title already drawn by the surrounding figure. */
  chartTitle?: string;
  /** The plot's height in pixels; unset: the library's default aspect. */
  plotHeight?: number;
  /** The editor's selection: a click on a bar, slice or point. */
  onDatapointClick?: ChartDatapointClickHandler;
  selectionStates?: ChartSelectionStatesResolver;
  /** The category (first column value) of the hero bar, when the head names one. */
  heroCategory?: string;
  /** Drawn for paper (print, PDF): no reveal or entry animation. */
  paper?: boolean;
  /** A `scale` chart's segments (the spec is its one stacked row). */
  segments?: ScaleSegment[];
}

const INK = "var(--chart-foreground)";
const MUTED = "var(--chart-foreground-muted)";

/** Text cut to what fits a width at about 7 px per character. */
const fit = (text: string, width: number, px = 7) => {
  const chars = Math.max(3, Math.floor(width / px));
  return text.length > chars ? `${text.slice(0, chars - 1)}…` : text;
};

/** Text on up to `max` lines of a width (about `px` per character), the rest cut. */
function wrap(text: string, width: number, px: number, max = 2): string[] {
  const chars = Math.max(3, Math.floor(width / px));
  const lines: string[] = [];
  let words = text.split(/\s+/).filter(Boolean);
  while (words.length && lines.length < max - 1) {
    const line: string[] = [];
    let length = 0;
    for (const word of words) {
      const next = length + word.length + (line.length ? 1 : 0);
      if (next > chars) break;
      line.push(word);
      length = next;
    }
    if (!line.length) break;
    lines.push(line.join(" "));
    words = words.slice(line.length);
  }
  if (words.length) lines.push(fit(words.join(" "), width, px));
  return lines;
}

const SCALE_MARGIN = { top: 92, bottom: 34, left: 10, right: 10 };
const SCALE_PLOT_HEIGHT = 52;

/**
 * brand-ui keeps a 40 px margin on every side of a bar chart, which left a wide empty band
 * between the legend row and the bars (owner report 2026-10-19). The top keeps only room for
 * half the top value tick; an outside value label sits in the 10% headroom brand-ui leaves
 * above the tallest bar. The other sides stay brand-ui's.
 */
const BAR_MARGIN = { top: 8 };

/**
 * The scale's furniture, drawn into the bar chart's own plot with its value scale: the
 * segment texts, the markers with their labels and callouts, the bracket, the stop bar, the
 * axis break and the ticks. Everything beyond the break sits at its display position
 * (`scaleDisplay`); the labels show the true values.
 */
function ScaleOverlay({
  head,
  segments,
}: {
  head: ChartHead;
  segments: ScaleSegment[];
}) {
  const { yScale, innerHeight, innerWidth } = useChart();
  const max = Math.max(...segments.map((s) => s.to), head.stop?.at ?? 0);
  const display = scaleDisplay(head, max);
  // The row is a percent stack (brand-ui's horizontal plain stack misplaces its segments), so
  // the value scale is in fraction space: a value's position is its display share of the whole.
  const total = display(max) || 1;
  const px = (value: number) => yScale(display(value) / total) ?? 0;
  const unit = head.unit ?? "";
  const number = (value: number) => `${value}${unit}`;
  const ticks: { at: number; label?: string }[] =
    head.ticks ??
    [...new Set(segments.flatMap((s) => [s.from, s.to]))]
      .sort((a, b) => a - b)
      .map((at) => ({ at }));
  const mid = innerHeight / 2;
  const breakAt =
    head.break && head.break.after < max
      ? px(head.break.after) + (px(max) - px(head.break.after)) * 0.82
      : null;
  return (
    <g data-part="scale-overlay" style={{ fontFamily: "inherit" }}>
      {segments.map((s, i) => {
        const x1 = px(s.from);
        // A segment the break runs through keeps its text left of the break.
        const x2 =
          breakAt !== null && breakAt > px(s.from) && breakAt < px(s.to)
            ? breakAt - 10
            : px(s.to);
        // A third line before a cut: a narrow page column still shows the whole text.
        const lines = wrap(s.label, x2 - x1 - 14, 7.2, 3);
        if (!lines.length || x2 - x1 < 24) return null;
        const gap = lines.length > 2 ? 13 : 15;
        // Dark text on stripes reads only with the plot's ground around each letter.
        const Label = s.fill === "hatch" ? HaloText : "text";
        return (
          <Label
            key={i}
            x={(x1 + x2) / 2}
            y={mid - ((lines.length - 1) * gap) / 2}
            textAnchor="middle"
            fontSize={lines.length > 2 ? 11 : lines.length > 1 ? 12 : 13}
            fontWeight={600}
            fill={
              s.tone === "neutral" || s.fill === "hatch"
                ? INK
                : "var(--chart-ink-on-dark)"
            }
            data-segment={i}
            style={{ pointerEvents: "none" }}
          >
            {lines.map((line, k) => (
              <tspan key={k} x={(x1 + x2) / 2} dy={k === 0 ? "0.35em" : gap}>
                {line}
              </tspan>
            ))}
          </Label>
        );
      })}
      {head.bracket ? (
        <g
          data-part="bracket"
          fill="none"
          stroke="var(--chart-1)"
          strokeWidth={1}
        >
          <path
            d={`M${px(head.bracket.from)} -58 v-6 H${px(head.bracket.to)} v6`}
          />
          {head.bracket.label ? (
            <text
              x={(px(head.bracket.from) + px(head.bracket.to)) / 2}
              y={-70}
              textAnchor="middle"
              fontSize={13}
              fontWeight={600}
              fill="var(--chart-1)"
              stroke="none"
            >
              {head.bracket.label}
            </text>
          ) : null}
        </g>
      ) : null}
      {(head.markers ?? []).map((m, i) => {
        const x = px(m.at);
        return (
          <g key={i} data-marker={i} transform={`translate(${x},0)`}>
            <line y1={-4} y2={-30} stroke={INK} strokeWidth={1} />
            <path d="M-4 -6 L4 -6 L0 0 Z" fill={INK} />
            <text
              y={-36}
              textAnchor="middle"
              fontSize={13}
              fontWeight={700}
              fill={INK}
            >
              {m.label ?? number(m.at)}
            </text>
            {m.callout ? (
              <text y={-52} textAnchor="middle" fontSize={11} fill={MUTED}>
                {m.callout}
              </text>
            ) : null}
          </g>
        );
      })}
      {breakAt !== null ? (
        <g data-part="break" transform={`translate(${breakAt},0)`}>
          <path
            d={`M-6 -4 L-6 ${innerHeight + 4} L10 ${innerHeight + 4} L10 -4 Z`}
            fill="var(--chart-background)"
          />
          <path
            d={`M-6 -4 l4 ${innerHeight * 0.25} l-6 ${innerHeight * 0.25} l6 ${innerHeight * 0.25} l-4 ${innerHeight * 0.25 + 4}`}
            fill="none"
            stroke={MUTED}
            strokeWidth={1}
          />
          <path
            d={`M10 -4 l4 ${innerHeight * 0.25} l-6 ${innerHeight * 0.25} l6 ${innerHeight * 0.25} l-4 ${innerHeight * 0.25 + 4}`}
            fill="none"
            stroke={MUTED}
            strokeWidth={1}
          />
        </g>
      ) : null}
      {head.stop ? (
        <g data-part="stop" transform={`translate(${px(head.stop.at)},0)`}>
          <rect
            x={-3}
            y={-8}
            width={6}
            height={innerHeight + 16}
            rx={2}
            fill="var(--warning)"
          />
          {head.stop.label ? (
            <text
              x={-8}
              y={-36}
              textAnchor="end"
              fontSize={14}
              fontWeight={700}
              fill="var(--warning-text)"
            >
              {head.stop.label}
            </text>
          ) : null}
        </g>
      ) : null}
      <g data-part="ticks" fontSize={12} fill={MUTED}>
        {ticks.map((t, i) => {
          const x = px(t.at);
          const anchor =
            x < 20 ? "start" : x > innerWidth - 20 ? "end" : "middle";
          return (
            <text key={i} x={x} y={innerHeight + 20} textAnchor={anchor}>
              {t.label ?? number(t.at)}
            </text>
          );
        })}
      </g>
    </g>
  );
}

function ScaleComposition({
  spec,
  head,
  segments,
  onDatapointClick,
  selectionStates,
  paper,
}: ChartSpecViewProps & { segments: ScaleSegment[] }) {
  const series = spec.series as {
    key: string;
    label?: string;
    color?: string;
  }[];
  return (
    <BarChart
      data={spec.data as Record<string, unknown>[]}
      xDataKey={spec.x}
      stacked="percent"
      orientation="horizontal"
      legend={false}
      margin={SCALE_MARGIN}
      // The box holds the margins: the bar itself is SCALE_PLOT_HEIGHT tall.
      plotHeight={SCALE_PLOT_HEIGHT + SCALE_MARGIN.top + SCALE_MARGIN.bottom}
      barGap={0}
      accessibleLabel={spec.description}
      onDatapointClick={onDatapointClick}
      selectionStates={selectionStates}
    >
      {series.map((s) => {
        const segment = segments.find((g) => `s${g.index}` === s.key);
        return (
          <Bar
            key={s.key}
            dataKey={s.key}
            name={s.label}
            animate={!paper}
            fill={s.color ?? scaleToneColor(segment?.tone ?? "neutral")}
            lineCap={4}
            fillStyle={
              segment && (head.patterns || segment.fill === "hatch")
                ? "hatch"
                : "solid"
            }
          />
        );
      })}
      <ScaleOverlay head={head} segments={segments} />
    </BarChart>
  );
}

function BarComposition({
  spec,
  head,
  plotHeight,
  onDatapointClick,
  selectionStates,
  heroCategory,
  paper,
}: ChartSpecViewProps) {
  const horizontal = spec.orientation === "horizontal";
  const stacked =
    spec.stacked === undefined
      ? false
      : spec.stacked === "diverging"
        ? "diverging"
        : spec.stacked;
  const styleOf = new Map(head.series.map((s) => [s.key, s]));
  const series = (
    spec.series as { key: string; label?: string; color?: string }[]
  ).map((s) => ({
    key: s.key,
    label: s.label,
    color: s.color,
    labels: styleOf.get(s.key)?.labels,
  }));
  const annotations = spec.annotations as ChartAnnotation[] | undefined;
  // The hero bar (the "highlighted columns" recipe): with one series, the hero in ink and every
  // other bar one quiet neutral (a row colour by category). With several, every series keeps its
  // own colour, so the colour key still matches the bars, and the other categories are faded:
  // they resolve as `excluded` with brand-ui's dim (and its dashed frame) off, and the block's
  // stylesheet fades them (`[data-chart-hero-fade]`). An editor selection still wins.
  const data = spec.data as Record<string, unknown>[];
  const heroRows =
    heroCategory !== undefined && series.length === 1
      ? {
          key: spec.x,
          colors: Object.fromEntries(
            data.map((row) => [
              String(row[spec.x]),
              String(row[spec.x]) === heroCategory
                ? "var(--chart-foreground)"
                : "var(--chart-mono-4)",
            ]),
          ),
        }
      : undefined;
  const heroFade =
    heroCategory !== undefined && !heroRows
      ? (((category, seriesKey, datum) =>
          selectionStates?.(category, seriesKey, datum) === "selected"
            ? "selected"
            : String(category) === heroCategory
              ? "associated"
              : "excluded") satisfies ChartSelectionStatesResolver)
      : undefined;
  return (
    <BarChart
      data={data}
      xDataKey={spec.x}
      stacked={stacked}
      orientation={horizontal ? "horizontal" : "vertical"}
      legend={chartLegendOf(head, "bar")}
      margin={BAR_MARGIN}
      plotHeight={plotHeight}
      accessibleLabel={spec.title}
      accessibleDescription={spec.description}
      onDatapointClick={onDatapointClick}
      selectionStates={heroFade ?? selectionStates}
      dimExcluded={heroFade ? false : undefined}
      sort={spec.sort as never}
      colorBy={heroRows}
    >
      <Grid horizontal={!horizontal} vertical={horizontal} />
      {series.map((s) => (
        <Bar
          key={s.key}
          dataKey={s.key}
          name={s.label}
          // A page is copied once drawn: a bar growing in would be copied part grown.
          animate={!paper}
          fill={s.color}
          lineCap="round"
          fillStyle={head.patterns ? "hatch" : "solid"}
          labels={
            s.labels === "inside"
              ? { placement: "inside" }
              : s.labels === "outside"
                ? "outside"
                : undefined
          }
        />
      ))}
      {horizontal ? <BarYAxis /> : <BarXAxis />}
      {horizontal ? (
        <BarValueAxis
          title={head.axes.y.title}
          tickCount={head.axes.y.ticks ?? "auto"}
        />
      ) : (
        <YAxis
          title={head.axes.y.title}
          tickCount={head.axes.y.ticks ?? "auto"}
          domain={spec.axes?.y?.domain}
        />
      )}
      {annotations?.length ? (
        <ChartAnnotations annotations={annotations} />
      ) : null}
      <ChartTooltip />
    </BarChart>
  );
}

const PERCENT_TICKS = [0, 0.25, 0.5, 0.75, 1];
// Keep the scale on narrow document columns. The library normally hides it there.
const PERCENT_AREA_DENSITY = { density: { base: "md", narrow: "md" } } as const;

type PercentAreaSeries = NonNullable<
  ReturnType<typeof percentAreaOf>
>["series"][number];

function PercentAreaBand({
  lowKey,
  highKey,
  shareKey,
  color,
  formatLabel,
}: Pick<PercentAreaSeries, "lowKey" | "highKey" | "shareKey" | "color"> & {
  formatLabel?: (share: number) => string;
}) {
  const { renderData, xScale, xAccessor } = useChartStable();
  const yScale = useYScale();
  const last =
    formatLabel &&
    [...renderData]
      .reverse()
      .find(
        (row) =>
          typeof row[lowKey] === "number" &&
          typeof row[highKey] === "number" &&
          row[lowKey] !== row[highKey],
      );
  const labelX = last ? xScale(xAccessor(last)) : undefined;
  return (
    <>
      {/* The defined-segment variant leaves a gap when a row has no edges. */}
      <AreaBand
        lowKey={lowKey}
        highKey={highKey}
        fill={color}
        negativeFill="none"
        curve="linear"
      />
      {renderData.map((row, index) => {
        const low = row[lowKey];
        const high = row[highKey];
        if (
          typeof low !== "number" ||
          typeof high !== "number" ||
          low === high ||
          renderData[index - 1]?.[highKey] !== undefined ||
          renderData[index + 1]?.[highKey] !== undefined
        )
          return null;
        // A lone period has no neighboring point to form a polygon with.
        const x = xScale(xAccessor(row));
        return (
          <line
            key={index}
            x1={x}
            x2={x}
            y1={yScale(low)}
            y2={yScale(high)}
            stroke={color}
            strokeWidth={4}
          />
        );
      })}
      {last && typeof labelX === "number" && formatLabel ? (
        <HaloText
          data-part="percent-area-value-label"
          x={labelX + (labelX < 32 ? 4 : -4)}
          y={yScale(((last[lowKey] as number) + (last[highKey] as number)) / 2)}
          textAnchor={labelX < 32 ? "start" : "end"}
          dominantBaseline="central"
          fontSize={12}
          fill={INK}
        >
          {formatLabel(last[shareKey] as number)}
        </HaloText>
      ) : null}
    </>
  );
}

function PercentAreaComposition({
  spec,
  head,
  chartTitle,
  plotHeight,
  onDatapointClick,
  selectionStates,
}: ChartSpecViewProps) {
  const drawing = useMemo(() => percentAreaOf(spec), [spec]);
  const formatShare = useChartValueSetFormatter(
    PERCENT_TICKS,
    "percent",
    undefined,
    1,
  );
  const formatAmount = useChartValueSetFormatter([], "number");
  if (!drawing) {
    return <p role="status">{BRAND_BLOCK_PROBLEMS.negativeShares}</p>;
  }
  const facet = spec.facet;
  if (facet && typeof facet.by === "string") {
    return (
      <ChartMultiples
        by={facet.by}
        columns={facet.columns}
        data={spec.data}
        dataKeys={drawing.series.map(({ key }) => key)}
        xDataKey={spec.x}
        scales={{ yDomain: [0, 1] }}
      >
        {({ data, title }) => (
          <PercentAreaComposition
            spec={{ ...spec, data, facet: undefined }}
            head={head}
            chartTitle={
              chartTitle && title
                ? `${chartTitle} · ${title}`
                : (title ?? chartTitle)
            }
            plotHeight={plotHeight}
            onDatapointClick={onDatapointClick}
            selectionStates={selectionStates}
          />
        )}
      </ChartMultiples>
    );
  }
  const series = drawing.series.map((entry, index) => ({
    ...entry,
    color: entry.color ?? `var(--chart-${(index % 12) + 1})`,
  }));
  const byPlotKey = new Map(series.map((entry) => [entry.shareKey, entry]));
  const sourceOf = (row: Record<string, unknown>) =>
    row.source as Record<string, unknown>;
  const shareLabel = (
    share: number,
    source: Record<string, unknown>,
    key: string,
  ) => {
    const raw = source[key];
    const amount = formatAmount(typeof raw === "number" ? raw : 0);
    return `${formatShare(share)} (${amount}${head.unit ? ` ${head.unit}` : ""})`;
  };
  const annotations = spec.annotations as ChartAnnotation[] | undefined;
  const count = head.axes.y.ticks;
  const ticks = count
    ? Array.from({ length: count }, (_, index) => index / (count - 1))
    : PERCENT_TICKS;
  return (
    <AreaChart
      data={drawing.data}
      xDataKey="period"
      plotHeight={plotHeight}
      legend={chartLegendOf(head, "area")}
      accessibleLabel={chartTitle || spec.title}
      accessibleDescription={withAnnotationDescription(
        head.description || (chartTitle ? undefined : spec.description),
        annotations,
      )}
      onDatapointClick={
        onDatapointClick &&
        ((point, event) => {
          const entry = byPlotKey.get(point.seriesKey ?? "");
          if (!entry) return;
          const datum = sourceOf(point.datum);
          const category = String(datum[spec.x] ?? "");
          const raw = datum[entry.key];
          onDatapointClick(
            {
              ...point,
              datum,
              category,
              seriesKey: entry.key,
              value: typeof raw === "number" ? raw : 0,
            },
            event,
          );
        })
      }
      selectionStates={
        selectionStates &&
        ((category, key, row) =>
          selectionStates(
            row ? String(sourceOf(row)[spec.x] ?? "") : category,
            byPlotKey.get(key ?? "")?.key,
            row && sourceOf(row),
          ))
      }
    >
      <Grid horizontal />
      {series.map(({ shareKey, label, key, color }) => (
        <Area
          key={shareKey}
          dataKey={shareKey}
          name={label ?? key}
          fill={color}
          stroke={color}
          showLine={false}
          seriesLabel="none"
          fillOpacity={0}
          gradientToOpacity={0}
          animate={false}
        />
      ))}
      {series.map((entry) => (
        <PercentAreaBand
          key={entry.shareKey}
          lowKey={entry.lowKey}
          highKey={entry.highKey}
          shareKey={entry.shareKey}
          color={entry.color}
          formatLabel={spec.labels?.values ? formatShare : undefined}
        />
      ))}
      <XAxis title={head.axes.x.title} />
      <YAxis
        title={head.axes.y.title}
        domain={[0, 1]}
        ticks={ticks}
        valueFormat="percent"
      />
      {annotations?.length ? (
        <ChartAnnotations annotations={annotations} />
      ) : null}
      <ChartTooltip
        showDots={false}
        rows={(point) =>
          series.flatMap(({ key, label, color, shareKey }) => {
            const share = point[shareKey];
            return typeof share === "number"
              ? [
                  {
                    label: label ?? key,
                    color,
                    value: shareLabel(share, sourceOf(point), key),
                  },
                ]
              : [];
          })
        }
      />
    </AreaChart>
  );
}

/**
 * The series and the span of their values. brand-ui's line and area charts (6.0.0) set their
 * value axis when they first draw and do not follow later data: rows pasted into the editor drew
 * their line far outside an axis kept from the sample. A new span draws a new chart.
 */
function valueSpan(spec: ChartSpec): string {
  const keys = spec.series.map((s) => (typeof s === "string" ? s : s.key));
  let low = Infinity;
  let high = -Infinity;
  for (const row of spec.data)
    for (const key of keys) {
      const value = row[key];
      if (typeof value !== "number") continue;
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
  const range = spec.axes?.y?.domain?.join(":") ?? "";
  return `${keys.join("\u0000")}|${low}|${high}|${range}`;
}

export default function ChartSpecView(props: ChartSpecViewProps) {
  const { spec, plotHeight, onDatapointClick, selectionStates, paper } = props;
  // AutoChart reads the spec by reference; keep one object per change.
  const stable = useMemo(() => spec, [spec]);
  const span = useMemo(() => valueSpan(spec), [spec]);
  const drawing = props.segments ? (
    <ScaleComposition {...props} segments={props.segments} />
  ) : spec.type === "bar" ? (
    <BarComposition {...props} />
  ) : spec.type === "area" && spec.stacked === "percent" ? (
    <ChartConfigProvider value={PERCENT_AREA_DENSITY}>
      <PercentAreaComposition key={span} {...props} />
    </ChartConfigProvider>
  ) : (
    <AutoChart
      key={span}
      className={spec.type === "stream" ? NO_VALUE_AXIS : undefined}
      spec={stable}
      plotHeight={plotHeight}
      onDatapointClick={onDatapointClick}
      selectionStates={selectionStates}
    />
  );
  return paper ? (
    <StaticChartPreviewProvider>{drawing}</StaticChartPreviewProvider>
  ) : (
    drawing
  );
}
