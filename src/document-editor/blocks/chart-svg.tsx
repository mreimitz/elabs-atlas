/**
 * DG-162: a `:::chart` block drawn as one deterministic SVG. The editor's live drawing, the page
 * preview, the published view, the paged print view and the PDF all draw this same markup: no
 * measuring, no animation, no ids, coordinates rounded to two decimals and numbers formatted
 * without the reader's locale, so one model always gives the same bytes.
 *
 * Colours are the brand chart tokens (`--chart-1` … `--chart-12`, `--chart-foreground`,
 * `--chart-foreground-muted`, `--chart-grid`, `--chart-background`), set through `style` so the
 * app's dark theme and the light paper theme both apply. The brand-ui chart components are not
 * used here: they measure their container and animate, so they cannot give print-stable SVG.
 */
import type { ReactElement } from "react";
import type { ChartModel, ChartType } from "./brand-blocks";

export const CHART_WIDTH = 640;
const CARTESIAN_HEIGHT = 320;
const PIE_HEIGHT = 280;
const FONT = 12;
/** A rough width of one character at the axis font size (no measuring, so print matches). */
const CHAR = 6.6;
const LABEL_CHARS = 14;
const MAX_X_LABELS = 12;

const r2 = (value: number) => Math.round(value * 100) / 100;
const color = (index: number) => `var(--chart-${(index % 12) + 1})`;
const MUTED = "var(--chart-foreground-muted)";
const FOREGROUND = "var(--chart-foreground)";
const GRID = "var(--chart-grid)";

function trimNumber(value: number, decimals: number): string {
  const fixed = value.toFixed(decimals);
  return fixed.includes(".") ? fixed.replace(/\.?0+$/, "") : fixed;
}

/** An axis number: 1.2k, 3.4M, 5B, 0.25; the same in every locale. */
export function formatAxisNumber(value: number): string {
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${sign}${trimNumber(abs / 1e9, 1)}B`;
  if (abs >= 1e6) return `${sign}${trimNumber(abs / 1e6, 1)}M`;
  if (abs >= 1e4) return `${sign}${trimNumber(abs / 1e3, 1)}k`;
  return `${sign}${trimNumber(abs, 2)}`;
}

/** A value as read out: digits grouped with commas, at most two decimals. */
export function formatValue(value: number): string {
  const sign = value < 0 ? "-" : "";
  const [whole = "0", fraction] = trimNumber(Math.abs(value), 2).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${grouped}${fraction ? `.${fraction}` : ""}`;
}

/** Round tick values covering `[min, max]`, about `count` steps. */
export function niceTicks(min: number, max: number, count = 5): number[] {
  let low = min;
  let high = max;
  if (!Number.isFinite(low) || !Number.isFinite(high)) return [0, 1];
  if (low === high) {
    if (low === 0) high = 1;
    else if (low > 0) low = 0;
    else high = 0;
  }
  const rough = (high - low) / count;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / magnitude;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * magnitude;
  const start = Math.floor(low / step) * step;
  const end = Math.ceil(high / step) * step;
  const ticks: number[] = [];
  for (let k = 0; start + k * step <= end + step / 2; k += 1)
    ticks.push(Number((start + k * step).toPrecision(12)));
  return ticks;
}

function shorten(label: string, chars = LABEL_CHARS): string {
  return label.length > chars ? `${label.slice(0, chars - 1)}…` : label;
}

/** The types this drawing knows (DG-162); DG-176 draws every other type with brand-ui. */
export const SVG_CHART_TYPES = [
  "bar",
  "line",
  "area",
  "pie",
  "donut",
  "scatter",
  "kpi",
] as const satisfies readonly ChartType[];
export type SvgChartType = (typeof SVG_CHART_TYPES)[number];
export const isSvgChartType = (type: ChartType | null): type is SvgChartType =>
  type !== null && (SVG_CHART_TYPES as readonly string[]).includes(type);

const CHART_NAMES: Record<SvgChartType, string> = {
  bar: "Bar chart",
  line: "Line chart",
  area: "Area chart",
  pie: "Pie chart",
  donut: "Donut chart",
  scatter: "Scatter chart",
  kpi: "Key figures",
};

/** The chart's data in words, for screen readers (the first 20 records). */
export function chartDescription(model: ChartModel): string {
  const names = model.series.map((s) => s.name).join(", ");
  const records = model.categories.slice(0, 20).map((category, i) => {
    const values = model.series
      .map((s) =>
        s.values[i] == null ? "no value" : formatValue(s.values[i]!),
      )
      .join(", ");
    return `${category} ${values}`;
  });
  const more =
    model.categories.length > 20
      ? `; ${model.categories.length - 20} more`
      : "";
  return `${model.label} by ${names}: ${records.join("; ")}${more}.`;
}

interface Legend {
  height: number;
  element: ReactElement | null;
}

/** One row (or several) of swatches with series names, wrapped at the chart's width. */
function legend(names: string[], top: number): Legend {
  if (names.length < 2) return { height: 0, element: null };
  let x = 0;
  let row = 0;
  const items = names.map((name, i) => {
    const label = shorten(name, 24);
    const width = 16 + label.length * CHAR + 16;
    if (x > 0 && x + width > CHART_WIDTH) {
      x = 0;
      row += 1;
    }
    const item = (
      <g key={i} transform={`translate(${r2(x)},${top + row * 18})`}>
        <rect width={10} height={10} y={1} rx={2} style={{ fill: color(i) }} />
        <text x={16} y={10} fontSize={FONT} style={{ fill: MUTED }}>
          {label}
        </text>
      </g>
    );
    x += width;
    return item;
  });
  return {
    height: (row + 1) * 18 + 8,
    element: <g data-part="legend">{items}</g>,
  };
}

interface Frame {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function yAxis(ticks: number[], frame: Frame, y: (v: number) => number) {
  return (
    <g data-part="y-axis">
      {ticks.map((tick, i) => (
        <g key={i}>
          <line
            x1={frame.left}
            x2={frame.right}
            y1={r2(y(tick))}
            y2={r2(y(tick))}
            strokeWidth={1}
            style={{ stroke: GRID }}
          />
          <text
            x={frame.left - 8}
            y={r2(y(tick) + 4)}
            fontSize={FONT}
            textAnchor="end"
            style={{ fill: MUTED }}
          >
            {formatAxisNumber(tick)}
          </text>
        </g>
      ))}
    </g>
  );
}

function categoryAxis(
  categories: string[],
  frame: Frame,
  center: (i: number) => number,
) {
  const every = Math.ceil(categories.length / MAX_X_LABELS);
  return (
    <g data-part="x-axis">
      {categories.map((category, i) =>
        i % every === 0 ? (
          <text
            key={i}
            x={r2(center(i))}
            y={frame.bottom + 20}
            fontSize={FONT}
            textAnchor="middle"
            style={{ fill: MUTED }}
          >
            {shorten(category)}
          </text>
        ) : null,
      )}
    </g>
  );
}

/** Ranges of consecutive drawable points. */
function segments(
  count: number,
  drawable: (i: number) => boolean,
): [number, number][] {
  const out: [number, number][] = [];
  let from = -1;
  for (let i = 0; i <= count; i += 1) {
    const ok = i < count && drawable(i);
    if (ok && from < 0) from = i;
    if (!ok && from >= 0) {
      out.push([from, i - 1]);
      from = -1;
    }
  }
  return out;
}

function cartesian(model: ChartModel, type: "bar" | "line" | "area") {
  const values = model.series.flatMap((s) =>
    s.values.filter((v): v is number => v !== null),
  );
  const low = Math.min(...values);
  const high = Math.max(...values);
  const ticks = niceTicks(
    type === "line" ? low : Math.min(0, low),
    type === "line" ? high : Math.max(0, high),
  );
  const legendBlock = legend(
    model.series.map((s) => s.name),
    0,
  );
  const widest = Math.max(...ticks.map((t) => formatAxisNumber(t).length));
  const frame: Frame = {
    left: Math.max(40, Math.ceil(widest * CHAR) + 16),
    right: CHART_WIDTH - 8,
    top: legendBlock.height + 8,
    bottom: CARTESIAN_HEIGHT - 32,
  };
  const min = ticks[0]!;
  const max = ticks.at(-1)!;
  const y = (v: number) =>
    frame.bottom - ((v - min) / (max - min)) * (frame.bottom - frame.top);
  const n = model.categories.length;
  const band = (frame.right - frame.left) / n;
  const center = (i: number) => frame.left + band * (i + 0.5);
  const base = y(Math.max(min, Math.min(max, 0)));
  const marks = model.series.map((s, k) => {
    if (type === "bar") {
      const width = (band * 0.8) / model.series.length;
      return (
        <g key={k} data-series={k}>
          {s.values.map((v, i) =>
            v === null ? null : (
              <rect
                key={i}
                x={r2(frame.left + band * i + band * 0.1 + width * k)}
                y={r2(Math.min(y(v), base))}
                width={r2(Math.max(width - 1, 1))}
                height={r2(Math.abs(base - y(v)))}
                style={{ fill: color(k) }}
              />
            ),
          )}
        </g>
      );
    }
    const runs = segments(n, (i) => s.values[i] !== null);
    const point = (i: number) => `${r2(center(i))} ${r2(y(s.values[i]!))}`;
    const line = (from: number, to: number) =>
      Array.from(
        { length: to - from + 1 },
        (_, j) => `${j === 0 ? "M" : "L"}${point(from + j)}`,
      ).join(" ");
    return (
      <g key={k} data-series={k}>
        {type === "area"
          ? runs.map(([from, to]) => (
              <path
                key={`a${from}`}
                d={`M${r2(center(from))} ${r2(base)} ${line(from, to).replace(/^M/, "L")} L${r2(center(to))} ${r2(base)} Z`}
                fillOpacity={0.25}
                style={{ fill: color(k) }}
              />
            ))
          : null}
        {runs.map(([from, to]) => (
          <path
            key={`l${from}`}
            d={line(from, to)}
            fill="none"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            style={{ stroke: color(k) }}
          />
        ))}
        {n <= 24
          ? s.values.map((v, i) =>
              v === null ? null : (
                <circle
                  key={i}
                  cx={r2(center(i))}
                  cy={r2(y(v))}
                  r={3}
                  style={{ fill: color(k) }}
                />
              ),
            )
          : null}
      </g>
    );
  });
  return {
    height: CARTESIAN_HEIGHT,
    body: (
      <>
        {legendBlock.element}
        {yAxis(ticks, frame, y)}
        <line
          x1={frame.left}
          x2={frame.right}
          y1={r2(base)}
          y2={r2(base)}
          strokeWidth={1}
          style={{ stroke: MUTED }}
        />
        {marks}
        {categoryAxis(model.categories, frame, center)}
      </>
    ),
  };
}

function scatter(model: ChartModel) {
  const ys = model.series.flatMap((s) =>
    s.values.filter((v, i): v is number => v !== null && model.x[i] !== null),
  );
  const xs = model.x.filter((v): v is number => v !== null);
  const yTicks = niceTicks(Math.min(...ys), Math.max(...ys));
  const xTicks = niceTicks(Math.min(...xs), Math.max(...xs));
  const legendBlock = legend(
    model.series.map((s) => s.name),
    0,
  );
  const widest = Math.max(...yTicks.map((t) => formatAxisNumber(t).length));
  const frame: Frame = {
    left: Math.max(40, Math.ceil(widest * CHAR) + 16),
    right: CHART_WIDTH - 16,
    top: legendBlock.height + 8,
    bottom: CARTESIAN_HEIGHT - 32,
  };
  const [yMin, yMax] = [yTicks[0]!, yTicks.at(-1)!];
  const [xMin, xMax] = [xTicks[0]!, xTicks.at(-1)!];
  const y = (v: number) =>
    frame.bottom - ((v - yMin) / (yMax - yMin)) * (frame.bottom - frame.top);
  const x = (v: number) =>
    frame.left + ((v - xMin) / (xMax - xMin)) * (frame.right - frame.left);
  return {
    height: CARTESIAN_HEIGHT,
    body: (
      <>
        {legendBlock.element}
        {yAxis(yTicks, frame, y)}
        <g data-part="x-axis">
          {xTicks.map((tick, i) => (
            <text
              key={i}
              x={r2(x(tick))}
              y={frame.bottom + 20}
              fontSize={FONT}
              textAnchor="middle"
              style={{ fill: MUTED }}
            >
              {formatAxisNumber(tick)}
            </text>
          ))}
        </g>
        {model.series.map((s, k) => (
          <g key={k} data-series={k}>
            {s.values.map((v, i) =>
              v === null || model.x[i] == null ? null : (
                <circle
                  key={i}
                  cx={r2(x(model.x[i]!))}
                  cy={r2(y(v))}
                  r={4}
                  fillOpacity={0.85}
                  style={{ fill: color(k) }}
                />
              ),
            )}
          </g>
        ))}
      </>
    ),
  };
}

function arcPoint(cx: number, cy: number, r: number, angle: number) {
  return `${r2(cx + r * Math.sin(angle))} ${r2(cy - r * Math.cos(angle))}`;
}

function pie(model: ChartModel, donut: boolean) {
  const series = model.series[0]!;
  const slices = model.categories
    .map((label, i) => ({ label, value: series.values[i] ?? 0, index: i }))
    .filter((slice) => slice.value > 0);
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const rows = Math.max(slices.length, 1);
  const height = Math.max(PIE_HEIGHT, 24 + rows * 22);
  const [cx, cy, r, inner] = [140, height / 2, 120, donut ? 68 : 0];
  let angle = 0;
  const shapes = slices.map((slice) => {
    const sweep = (slice.value / total) * Math.PI * 2;
    const from = angle;
    angle += sweep;
    const fill = { fill: color(slice.index) };
    if (slices.length === 1) {
      // A full circle: an arc cannot start and end at the same point.
      const ring = `M${cx - r} ${r2(cy)} a${r} ${r} 0 1 0 ${r * 2} 0 a${r} ${r} 0 1 0 ${-r * 2} 0 Z`;
      const hole = inner
        ? ` M${cx - inner} ${r2(cy)} a${inner} ${inner} 0 1 1 ${inner * 2} 0 a${inner} ${inner} 0 1 1 ${-inner * 2} 0 Z`
        : "";
      return (
        <path
          key={slice.index}
          d={ring + hole}
          fillRule="evenodd"
          style={fill}
        />
      );
    }
    const large = sweep > Math.PI ? 1 : 0;
    const d = inner
      ? `M${arcPoint(cx, cy, r, from)} A${r} ${r} 0 ${large} 1 ${arcPoint(cx, cy, r, angle)} L${arcPoint(cx, cy, inner, angle)} A${inner} ${inner} 0 ${large} 0 ${arcPoint(cx, cy, inner, from)} Z`
      : `M${r2(cx)} ${r2(cy)} L${arcPoint(cx, cy, r, from)} A${r} ${r} 0 ${large} 1 ${arcPoint(cx, cy, r, angle)} Z`;
    return (
      <path
        key={slice.index}
        d={d}
        strokeWidth={1}
        style={{ ...fill, stroke: "var(--chart-background)" }}
      />
    );
  });
  const top = cy - (slices.length * 22) / 2;
  return {
    height,
    body: (
      <>
        {total > 0 ? null : (
          <circle
            cx={cx}
            cy={r2(cy)}
            r={r}
            fill="none"
            strokeWidth={2}
            style={{ stroke: GRID }}
          />
        )}
        {shapes}
        <g data-part="legend">
          {slices.map((slice, row) => (
            <g
              key={slice.index}
              transform={`translate(300,${r2(top + row * 22)})`}
            >
              <rect
                width={10}
                height={10}
                y={4}
                rx={2}
                style={{ fill: color(slice.index) }}
              />
              <text x={18} y={13} fontSize={FONT} style={{ fill: FOREGROUND }}>
                {`${shorten(slice.label, 24)} ${formatValue(slice.value)} (${trimNumber((slice.value / total) * 100, 1)}%)`}
              </text>
            </g>
          ))}
        </g>
      </>
    ),
  };
}

function kpi(model: ChartModel) {
  const tiles = model.categories.slice(0, 12);
  const count = Math.max(tiles.length, 1);
  const cols = Math.min(count, 3);
  const gap = 16;
  const tileHeight = 96;
  const width = (CHART_WIDTH - gap * (cols - 1)) / cols;
  const rows = Math.ceil(count / cols);
  const last = model.series.length - 1;
  const previous = last - 1;
  return {
    height: rows * tileHeight + (rows - 1) * gap,
    body: (
      <>
        {tiles.map((label, i) => {
          const value = model.series[last]!.values[i] ?? null;
          const before =
            previous >= 0 ? (model.series[previous]!.values[i] ?? null) : null;
          let delta: { text: string; tone: string } | null = null;
          if (value !== null && before !== null) {
            const change = value - before;
            const amount =
              before === 0
                ? formatValue(Math.abs(change))
                : `${trimNumber(Math.abs((change / before) * 100), 1)}%`;
            delta = {
              text: `${change > 0 ? "+" : change < 0 ? "-" : "±"}${amount} vs ${shorten(model.series[previous]!.name, 16)}`,
              tone:
                change > 0
                  ? "var(--success-text)"
                  : change < 0
                    ? "var(--destructive)"
                    : MUTED,
            };
          }
          const x = r2((i % cols) * (width + gap));
          const y = Math.floor(i / cols) * (tileHeight + gap);
          return (
            <g key={i} transform={`translate(${x},${y})`}>
              <rect
                x={0.5}
                y={0.5}
                width={r2(width - 1)}
                height={tileHeight - 1}
                rx={8}
                strokeWidth={1}
                style={{ fill: "var(--chart-background)", stroke: GRID }}
              />
              <text x={16} y={26} fontSize={13} style={{ fill: MUTED }}>
                {shorten(label, Math.floor((width - 32) / 7.2))}
              </text>
              <text
                x={16}
                y={60}
                fontSize={28}
                fontWeight={600}
                style={{ fill: FOREGROUND }}
              >
                {value === null ? "–" : formatValue(value)}
              </text>
              {delta ? (
                <text
                  x={16}
                  y={82}
                  fontSize={FONT}
                  style={{ fill: delta.tone }}
                >
                  {delta.text}
                </text>
              ) : null}
            </g>
          );
        })}
      </>
    ),
  };
}

/**
 * The SVG of a drawable chart (a model without a `problem`); null for a model that has one,
 * which the view shows in words instead.
 */
export function ChartSvg({ model }: { model: ChartModel }) {
  if (!isSvgChartType(model.type) || model.problem) return null;
  const drawn =
    model.type === "pie" || model.type === "donut"
      ? pie(model, model.type === "donut")
      : model.type === "scatter"
        ? scatter(model)
        : model.type === "kpi"
          ? kpi(model)
          : cartesian(model, model.type);
  const name = model.title || CHART_NAMES[model.type];
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${CHART_WIDTH} ${r2(drawn.height)}`}
      width="100%"
      role="img"
      aria-label={name}
      data-chart-svg=""
      className="block h-auto w-full max-w-full"
      style={{ fontFamily: "inherit" }}
    >
      <title>{name}</title>
      <desc>{chartDescription(model)}</desc>
      {drawn.body}
    </svg>
  );
}
