/**
 * DG-557: stacked areas as shares of 100 %, put together from the chart library's parts. The
 * library's own stacked area reads a missing value as zero, so it draws through a period without
 * any data, and draws nothing for a period that stands alone.
 *
 * The bands are drawn here from the edges of each share; the library's areas stay unseen at each
 * band's upper edge, for the colour key, the pointer and the keyboard.
 *
 * A period without any share is a gap. A series without a share in a period that has others has no
 * height there. A period with a gap on both sides is a line as high as its shares.
 */
import type { ComponentProps } from "react";
import {
  Area,
  AreaBand,
  AreaChart,
  ChartAnnotations,
  ChartTooltip,
  Grid,
  HaloText,
  useChartStable,
  useYScale,
  withAnnotationDescription,
  XAxis,
  YAxis,
  type ChartAnnotation,
  type ChartSeriesSpec,
  type ChartSpec,
} from "@elabs-ai/components-charts";
import { SHEET_INK } from "./chart-sheet-shared";

/** The ticks of an axis that ends at 100 %. */
export const SHARE_TICKS = [0, 25, 50, 75, 100];
/** The line a period that stands alone is drawn as, in pixels. */
const LONE_WIDTH = 4;

type Row = Record<string, unknown>;
const lowOf = (key: string) => `${key}:low`;
const isNumber = (value: unknown): value is number => typeof value === "number";

/**
 * The rows the drawing reads: `key` the upper and `key:low` the lower edge of each share, neither
 * in a period without any share. Days become dates, as the library's own area chart reads them.
 */
function edgeRows(data: Row[], x: string, keys: string[]): Row[] {
  return data.map((row) => {
    const at = row[x];
    const day =
      typeof at === "string" && /^\d{4}-\d{2}-\d{2}/.test(at)
        ? new Date(at)
        : null;
    const out: Row = {
      [x]: day && !Number.isNaN(day.getTime()) ? day : at,
    };
    if (!keys.some((key) => isNumber(row[key]))) return out;
    let edge = 0;
    for (const key of keys) {
      const share = row[key];
      out[lowOf(key)] = edge;
      edge += isNumber(share) ? share : 0;
      out[key] = edge;
    }
    return out;
  });
}

function ShareBand({
  series,
  color,
  curve,
  label,
}: {
  series: string;
  color: string;
  curve: ComponentProps<typeof AreaBand>["curve"];
  /** Given, what is written on the band in the period with this index; null for nothing. */
  label: ((index: number) => string | null) | null;
}) {
  const { renderData, xScale, xAccessor } = useChartStable();
  const yScale = useYScale();
  const low = lowOf(series);
  const filled = (row: Row | undefined) => isNumber(row?.[series]);
  return (
    <g data-part="share-band" data-series={series}>
      <AreaBand
        lowKey={low}
        highKey={series}
        fill={color}
        // Given, a period without edges is a gap and not a band on the axis.
        negativeFill="none"
        curve={curve}
      />
      {renderData.map((row, index) => {
        const from = row[low];
        const to = row[series];
        if (!isNumber(from) || !isNumber(to) || from === to) return null;
        const x = xScale(xAccessor(row)) ?? 0;
        const alone =
          !filled(renderData[index - 1]) && !filled(renderData[index + 1]);
        const text = label?.(index) ?? null;
        return (
          <g key={index}>
            {alone ? (
              <line
                data-part="lone-share"
                x1={x}
                x2={x}
                y1={yScale(from)}
                y2={yScale(to)}
                stroke={color}
                strokeWidth={LONE_WIDTH}
              />
            ) : null}
            {text === null ? null : (
              <HaloText
                data-part="share-label"
                // Beside the point, on the side that has room in the plot.
                x={x + (x < 32 ? 4 : -4)}
                y={yScale((from + to) / 2)}
                textAnchor={x < 32 ? "start" : "end"}
                dominantBaseline="central"
                fontSize={12}
                fill={SHEET_INK.mark}
              >
                {text}
              </HaloText>
            )}
          </g>
        );
      })}
    </g>
  );
}

export function SharesArea({
  spec,
  colors,
  plotHeight,
  write,
  writeAt,
  noValue,
  labelled,
  ...linked
}: {
  spec: ChartSpec;
  /** The colour of each series. */
  colors: string[];
  plotHeight: number;
  /** A share of a series as its label has it. */
  write: (series: number, share: number) => string;
  /** The same in the tooltip, with the amount behind it; null at an x value without a share. */
  writeAt: (series: number, x: unknown) => string | null;
  /** What the tooltip says for a series without a share, in the chart's language. */
  noValue: string;
  /** Given, whether a series' share in a row is written on the chart. */
  labelled: ((key: string) => (row: Row) => boolean) | null;
} & Pick<
  ComponentProps<typeof AreaChart>,
  "hoverCategory" | "onHoverCategory" | "onDatapointClick"
>) {
  const series = spec.series as ChartSeriesSpec[];
  const keys = series.map((item) => item.key);
  const { axes } = spec;
  const annotations = spec.annotations as ChartAnnotation[] | undefined;
  const domain = axes?.y?.domain as [number, number] | undefined;
  const x = spec.x ?? "x";
  return (
    <AreaChart
      {...linked}
      data={edgeRows(spec.data, x, keys)}
      xDataKey={x}
      plotHeight={plotHeight}
      legend={spec.legend ?? series.length > 1}
      accessibleDescription={withAnnotationDescription(
        spec.description,
        annotations,
      )}
      datapointLabel={({ seriesKey, datum }) => {
        const index = keys.indexOf(seriesKey ?? "");
        const text = index < 0 ? null : writeAt(index, datum[x]);
        return text === null
          ? ""
          : `${series[index]?.label ?? seriesKey}: ${text}`;
      }}
    >
      <Grid
        horizontal
        mode={axes?.y?.gridMode}
        rowTickValues={domain?.[1] === 100 ? SHARE_TICKS : undefined}
      />
      {series.map((item, index) => (
        <Area
          key={item.key}
          dataKey={item.key}
          name={item.label}
          fill={colors[index]}
          stroke={colors[index]}
          showLine={false}
          seriesLabel="none"
          fillOpacity={0}
          gradientToOpacity={0}
          animate={false}
        />
      ))}
      {series.map((item, index) => {
        const picked = labelled?.(item.key);
        return (
          <ShareBand
            // The library lays out its areas and these bands as one list.
            key={lowOf(item.key)}
            series={item.key}
            color={colors[index] ?? "currentColor"}
            curve={(spec.curve ?? "monotone") as "monotone"}
            label={
              picked
                ? (at) => {
                    const row = spec.data[at];
                    const share = row?.[item.key];
                    return row && isNumber(share) && picked(row)
                      ? write(index, share)
                      : null;
                  }
                : null
            }
          />
        );
      })}
      <XAxis title={axes?.x?.title} dateFormat={spec.dateFormat} />
      <YAxis
        title={axes?.y?.title}
        domain={domain}
        ticks={domain?.[1] === 100 ? SHARE_TICKS : undefined}
        valueFormat={spec.valueFormat}
      />
      {annotations?.length ? (
        <ChartAnnotations annotations={annotations} />
      ) : null}
      <ChartTooltip
        showDots={false}
        rows={(point) =>
          series.map((item, index) => ({
            label: item.label ?? item.key,
            color: colors[index] ?? "currentColor",
            // `point` holds the stacked edges, never read as a share.
            value: writeAt(index, point[x]) ?? noValue,
          }))
        }
      />
    </AreaChart>
  );
}
