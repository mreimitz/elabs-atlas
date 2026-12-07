/**
 * DG-562: the small drawing of each key-figure card form. Everything drawn here comes from the
 * card's model (`chart-card-model.mjs`): this file only lays it out, with the chart package's
 * own bullet, gauge, sparkline, line, box and unit charts where one exists and plain markup
 * for the strips and tracks the package has no part for.
 *
 * Every drawing carries a text alternative and none takes keyboard focus: a card states its
 * numbers in text beside the drawing, so there is nothing to act on inside it. A miss, a
 * projection and a held zone are told by shape, dash or weight as well as by colour.
 */
import { useLayoutEffect, useRef, useState } from "react";
import {
  AreaBand,
  BulletChart,
  DistributionChart,
  Gauge,
  Grid,
  Line,
  LineChart,
  Sparkline,
  UnitChart,
  XAxis,
  YAxis,
} from "@elabs-ai/components-charts";
import { cn, Progress } from "@elabs-ai/components-ui";
import type {
  BoxVisual,
  BulletVisual,
  CardCompact,
  CardStatusTone,
  CardVisual,
  DaysVisual,
  DotsVisual,
  GaugeVisual,
  MoversVisual,
  ProgressVisual,
  ProjectionVisual,
  SharesVisual,
  TrackVisual,
  TrendVisual,
  WaffleVisual,
} from "./chart-card-model.mjs";
import { clampLabel, placeZoneLabels } from "./chart-card-labels.mjs";
import { CardArrowIcon, HIDE_COMPACT, SHOW_COMPACT } from "./chart-card-parts";
import { SHEET_INK } from "./chart-sheet-shared";

interface VisualProps<T> {
  visual: T;
  /** The card's title: the drawing's name. */
  title: string;
  /** The card is narrower than `CARD_COMPACT_BELOW`. */
  compact: boolean;
  /** What the compact arrangement keeps. */
  keeps: CardCompact;
  /** Nothing animates. */
  still: boolean;
}

const CAPTION = "m-0 text-xs leading-4";
const muted = { color: SHEET_INK.muted } as const;

/** The fill of a status zone: the tone's own colour, thinned; the held zone is stronger. */
const TONE_VAR: Record<CardStatusTone, string> = {
  success: "var(--success)",
  warning: "var(--warning)",
  destructive: "var(--destructive)",
  neutral: "var(--muted-foreground)",
};
const zoneFill = (tone: CardStatusTone, holds: boolean) =>
  `color-mix(in oklab, ${TONE_VAR[tone]} ${holds ? 70 : 26}%, transparent)`;

function Bullet({ visual, title }: VisualProps<BulletVisual>) {
  // The library's own axis writes the target's tick beside the last one, and the two collide
  // when the target is near the end of the scale: the ends of the scale are written here, and
  // the comparison below names the target.
  return (
    <div className="grid gap-1">
      <BulletChart
        value={visual.value}
        target={visual.target ?? undefined}
        bands={visual.bands}
        min={visual.min}
        max={visual.max}
        size="sm"
        showAxis={false}
        higherIsBetter={visual.higherIsBetter}
        valueFormat={visual.format}
        messages={{ value: visual.labels.value, target: visual.labels.target }}
        accessibleLabel={title}
      />
      <div
        aria-hidden="true"
        data-part="card-scale"
        className={`${HIDE_COMPACT} flex justify-between text-xs leading-4 tabular-nums`}
        style={{ color: SHEET_INK.muted }}
      >
        <span>{visual.scale.min}</span>
        <span>{visual.scale.max}</span>
      </div>
    </div>
  );
}

function Dots({ visual }: VisualProps<DotsVisual>) {
  return (
    <div className={HIDE_COMPACT}>
      <div
        role="img"
        aria-label={visual.alt}
        className="relative"
        style={{ height: 56 }}
      >
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-1/2 border-t"
        />
        {visual.dots.map((dot) => (
          <span
            key={dot.id}
            aria-hidden="true"
            data-dot={dot.value ? "value" : "baseline"}
            className="absolute top-1/2"
            style={{ left: `${dot.at * 100}%` }}
          >
            <span
              className="absolute block rounded-full"
              style={
                dot.value
                  ? {
                      width: 12,
                      height: 12,
                      left: -6,
                      top: -6,
                      background: SHEET_INK.emphasis,
                    }
                  : {
                      width: 10,
                      height: 10,
                      left: -5,
                      top: -5,
                      background: "var(--card)",
                      border: `1.5px solid ${SHEET_INK.mark}`,
                    }
              }
            />
            {dot.side === "none" ? null : (
              <span
                className="absolute text-xs leading-4 whitespace-nowrap"
                style={{
                  ...muted,
                  // Kept inside the strip: a name near an end leans inwards.
                  transform: `translateX(-${dot.at * 100}%)`,
                  ...(dot.side === "below" ? { top: 9 } : { bottom: 9 }),
                }}
              >
                {dot.label}
              </span>
            )}
          </span>
        ))}
      </div>
      <p className={CAPTION} style={muted}>
        {visual.lowText} to {visual.highText}
      </p>
    </div>
  );
}

function GaugeDial({ visual, compact, keeps }: VisualProps<GaugeVisual>) {
  const width = compact ? (keeps.width ?? 160) : 200;
  // The dial is an open arc in a square box: the box is held at one width, and the empty
  // band under the arc's opening is taken back so the comparison sits close to the dial.
  return (
    <div className="flex justify-center">
      <div style={{ width, marginBottom: Math.round(width * -0.2) }}>
        <Gauge
          value={visual.value}
          centerValue={visual.centerValue}
          // The small dial has no room for the label inside the arc; the card's title says it.
          defaultLabel={compact ? "" : visual.label}
          suffix={visual.suffix}
          target={visual.target ?? undefined}
          thresholds={visual.thresholds}
          width={width}
          height={width}
          accessibleLabel={visual.alt}
        />
      </div>
    </div>
  );
}

const PROGRESS_VARIANT = {
  success: "success",
  warning: "warning",
  destructive: "destructive",
  neutral: "default",
} as const;

function ProgressBar({ visual }: VisualProps<ProgressVisual>) {
  return (
    <Progress
      aria-label={visual.label}
      value={visual.value}
      marker={visual.marker ?? undefined}
      markerLabel={visual.markerLabel}
      variant={PROGRESS_VARIANT[visual.tone]}
    />
  );
}

/** The measured track and the widths of its drawn labels, in pixels. */
interface TrackMeasure {
  width: number;
  zones: number[];
  ticks: number[];
}

/**
 * An element's width in its own layout, where `left` applies. Not its box on the screen: a story
 * slide scales the whole chart, and the paged view zooms it. Fractional, unlike `offsetWidth`.
 */
const widthOf = (element: Element | null | undefined) =>
  element ? parseFloat(getComputedStyle(element).width) || 0 : 0;

/**
 * Measures the track and its labels, again whenever any of them changes size (a web font
 * arriving, a card resized). Null until measured: a render without layout places the labels
 * by their share of the track alone.
 */
function useTrackMeasure(zoneCount: number, tickCount: number) {
  const row = useRef<HTMLDivElement>(null);
  const zoneLabels = useRef<(HTMLSpanElement | null)[]>([]);
  const tickLabels = useRef<(HTMLSpanElement | null)[]>([]);
  const [measure, setMeasure] = useState<TrackMeasure | null>(null);
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    const read = () => {
      const next: TrackMeasure = {
        width: widthOf(element),
        zones: Array.from({ length: zoneCount }, (_, index) =>
          widthOf(zoneLabels.current[index]),
        ),
        ticks: Array.from({ length: tickCount }, (_, index) =>
          widthOf(tickLabels.current[index]),
        ),
      };
      setMeasure((previous) =>
        previous &&
        previous.width === next.width &&
        previous.zones.join() === next.zones.join() &&
        previous.ticks.join() === next.ticks.join()
          ? previous
          : next,
      );
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(element);
    for (const label of [...zoneLabels.current, ...tickLabels.current])
      if (label) observer.observe(label);
    return () => observer.disconnect();
  }, [zoneCount, tickCount]);
  return { row, zoneLabels, tickLabels, measure };
}

/** Unmeasured, a label leans inwards by its share of the track, so it stays inside it. */
const inwards = (at: number) => ({
  left: `${at * 100}%`,
  transform: `translateX(-${at * 100}%)`,
});

function Track({ visual, title }: VisualProps<TrackVisual>) {
  const { marker, series } = visual;
  const { row, zoneLabels, tickLabels, measure } = useTrackMeasure(
    visual.zones.length,
    visual.ticks.length,
  );
  // DG-554: a label is written whole or not at all, and always inside the card
  // (chart-card-labels.mjs).
  const placed = measure
    ? placeZoneLabels(visual.zones, measure.zones, measure.width)
    : null;
  return (
    <div className="grid gap-2">
      <div role="img" aria-label={visual.alt}>
        {/* The marker reaches 4 px above the track; the value ends 2 px above the marker. */}
        <div aria-hidden="true" className="relative" style={{ height: 24 }}>
          <span
            data-part="card-track-value"
            className="absolute bottom-1.5 flex flex-col items-center text-xs leading-4 font-semibold whitespace-nowrap tabular-nums"
            style={inwards(marker.at)}
          >
            {marker.text}
          </span>
        </div>
        <div aria-hidden="true" className="relative" ref={row}>
          <div className="flex h-2.5 overflow-hidden rounded-sm">
            {visual.zones.map((zone) => (
              <span
                key={zone.key}
                data-zone={zone.key}
                data-holds={zone.holds ? "" : undefined}
                style={{
                  width: `${(zone.to - zone.from) * 100}%`,
                  background: zoneFill(zone.tone, zone.holds),
                }}
              />
            ))}
          </div>
          <span
            data-part="card-track-marker"
            className="absolute -top-1 -bottom-1 w-0.5 rounded-full"
            style={{
              left: `calc(${marker.at * 100}% - 1px)`,
              background: SHEET_INK.mark,
            }}
          />
        </div>
        <div aria-hidden="true" className="relative" style={{ height: 16 }}>
          {visual.ticks.map((tick, index) => {
            const size = measure?.ticks[index] ?? 0;
            return (
              <span
                key={tick.at}
                ref={(element) => {
                  tickLabels.current[index] = element;
                }}
                className="absolute top-0.5 text-xs leading-4 whitespace-nowrap tabular-nums"
                style={{
                  ...muted,
                  ...(measure
                    ? {
                        left: clampLabel(
                          tick.at * measure.width - size / 2,
                          size,
                          measure.width,
                        ),
                      }
                    : inwards(tick.at)),
                }}
              >
                {tick.text}
              </span>
            );
          })}
        </div>
        <div aria-hidden="true" className="relative" style={{ height: 16 }}>
          {visual.zones.map((zone, index) => {
            const place = placed?.[index];
            return (
              <span
                key={zone.key}
                ref={(element) => {
                  zoneLabels.current[index] = element;
                }}
                data-zone-label={zone.key}
                data-dropped={place && !place.shown ? "" : undefined}
                className={`absolute top-0 text-xs leading-4 whitespace-nowrap ${zone.holds ? "font-semibold" : ""}`}
                style={{
                  color: zone.holds ? undefined : SHEET_INK.muted,
                  ...(place
                    ? {
                        left: place.left,
                        // Kept in the layout, so it is measured again on a wider card.
                        visibility: place.shown ? undefined : "hidden",
                      }
                    : inwards((zone.from + zone.to) / 2)),
                }}
              >
                {zone.label}
              </span>
            );
          })}
        </div>
      </div>
      {series ? (
        <div className={HIDE_COMPACT}>
          <Sparkline
            values={series.values}
            pointLabels={series.labels}
            target={series.target ?? undefined}
            variant="line"
            fit="fill"
            width={240}
            height={36}
            interactive={false}
            className="w-full"
            style={muted}
            accessibleLabel={`${title}: ${series.caption}`}
          />
          <p className={CAPTION} style={muted}>
            {series.caption}
          </p>
        </div>
      ) : null}
    </div>
  );
}

function Days({ visual }: VisualProps<DaysVisual>) {
  return (
    <div>
      <div
        role="img"
        aria-label={visual.alt}
        className="flex flex-wrap"
        style={{ gap: 3 }}
      >
        {visual.cells.map((cell) => (
          <svg
            key={cell.label}
            aria-hidden="true"
            data-day={cell.hit ? "hit" : "miss"}
            width={12}
            height={12}
            viewBox="0 0 12 12"
          >
            {cell.hit ? (
              <rect
                x={0.5}
                y={0.5}
                width={11}
                height={11}
                rx={2}
                fill={SHEET_INK.context}
              />
            ) : (
              // A miss is an empty box with a cross: told by its shape, not by a colour.
              <g fill="none" stroke={SHEET_INK.mark} strokeWidth={1.25}>
                <rect x={0.75} y={0.75} width={10.5} height={10.5} rx={2} />
                <path d="M3.5 3.5 8.5 8.5M8.5 3.5 3.5 8.5" />
              </g>
            )}
          </svg>
        ))}
      </div>
      <p className={`${CAPTION} mt-1 flex justify-between`} style={muted}>
        <span>{visual.first}</span>
        <span>{visual.last}</span>
      </p>
    </div>
  );
}

function Projection({
  visual,
  title,
  compact,
  keeps,
  still,
}: VisualProps<ProjectionVisual>) {
  const { target, today } = visual;
  return (
    <div className="grid min-w-0 gap-1">
      <div
        className="min-w-0"
        style={{ height: compact ? (keeps.height ?? 148) : 168 }}
      >
        <LineChart
          data={visual.rows}
          xDataKey="period"
          xScale="linear"
          aspectRatio={undefined}
          style={{ height: "100%" }}
          tooltip={false}
          animationDuration={still ? 0 : undefined}
          accessibleLabel={title}
          accessibleDescription={visual.alt}
        >
          <Grid
            horizontal
            highlightRowValues={target === null ? [] : [target]}
            highlightRowStrokeDasharray="2 3"
            highlightColumnValues={[today]}
            highlightColumnLabel={(value) =>
              value === today ? visual.todayLabel : undefined
            }
            highlightColumnStrokeDasharray="2 2"
          />
          <AreaBand lowKey="low" highKey="high" />
          <Line
            dataKey="value"
            dashFromIndex={visual.todayIndex}
            dashStroke={SHEET_INK.muted}
            stroke={SHEET_INK.emphasis}
            strokeWidth={2.5}
          />
          {/* A compact card has no room for the value ticks: the legend names the target
              and its value, and the facts below name the range. */}
          {compact ? null : <YAxis tickCount={4} valueFormat={visual.format} />}
          <XAxis />
        </LineChart>
      </div>
      <p className={CAPTION} style={muted}>
        {visual.axisLabel}
      </p>
      <ul className={`${CAPTION} m-0 flex list-none flex-wrap gap-x-3 p-0`}>
        {visual.legend.map((item) => (
          <li key={item} style={muted}>
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Trend({ visual }: VisualProps<TrendVisual>) {
  return (
    <div className="grid gap-1">
      <Sparkline
        values={visual.values}
        pointLabels={visual.labels}
        baseline={visual.baseline ?? undefined}
        band={visual.band ?? undefined}
        messages={visual.labelsFor}
        variant="line"
        fit="fill"
        width={240}
        height={44}
        interactive={false}
        className="w-full"
        style={muted}
        accessibleLabel={visual.alt}
      />
      <p className={CAPTION} style={muted}>
        {visual.caption}
      </p>
      <ul
        className={`${CAPTION} m-0 flex list-none flex-wrap gap-x-3 p-0 ${HIDE_COMPACT}`}
      >
        {visual.legend.map((item) => (
          <li key={item} style={muted}>
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The ink of a share: the largest in the emphasis colour, the rest in thinning neutral ink. */
const shareInk = (index: number) =>
  index === 0
    ? SHEET_INK.emphasis
    : `color-mix(in oklab, ${SHEET_INK.mark} ${Math.max(14, 58 - (index - 1) * 14)}%, transparent)`;

function Shares({ visual, keeps }: VisualProps<SharesVisual>) {
  const rows = keeps.rows ?? visual.segments.length;
  return (
    <div className="grid gap-2">
      <div
        role="img"
        aria-label={visual.alt}
        className="flex h-3 overflow-hidden rounded-sm"
        style={{ gap: 1 }}
      >
        {visual.segments.map((segment) => (
          <span
            key={segment.label}
            aria-hidden="true"
            data-share={segment.share}
            style={{
              flexGrow: segment.share,
              flexBasis: 0,
              background: shareInk(segment.index),
            }}
          />
        ))}
      </div>
      <ol className="m-0 grid list-none gap-1 p-0 text-[13px] leading-5">
        {visual.segments.map((segment) => (
          <li
            key={segment.label}
            className={`grid grid-cols-[10px_minmax(0,1fr)_auto_auto] items-baseline gap-x-2 ${segment.index >= rows ? HIDE_COMPACT : ""}`}
          >
            <span
              aria-hidden="true"
              className="block size-2.5 self-center rounded-xs"
              style={{ background: shareInk(segment.index) }}
            />
            <span className="min-w-0 truncate">
              {segment.label}{" "}
              <span className={HIDE_COMPACT} style={muted}>
                {segment.valueText}
              </span>
            </span>
            <span className="font-medium tabular-nums">
              {segment.shareText}
            </span>
            <span
              className="inline-flex min-w-14 items-center justify-end gap-0.5 text-xs tabular-nums"
              style={muted}
            >
              {segment.deltaText ? (
                <>
                  <CardArrowIcon arrow={segment.arrow} />
                  {segment.deltaText}
                </>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
      {keeps.restText ? (
        <p className={`${CAPTION} ${SHOW_COMPACT}`} style={muted}>
          {keeps.restText}
        </p>
      ) : null}
      {visual.changeLabel ? (
        <p className={CAPTION} style={muted}>
          Change in share {visual.changeLabel}
        </p>
      ) : null}
    </div>
  );
}

function Movers({ visual, keeps }: VisualProps<MoversVisual>) {
  const rows = keeps.rows ?? Infinity;
  return (
    <div className="grid gap-3">
      {visual.groups.map((group) => (
        <div key={group.id} data-movers={group.id}>
          <h4
            className="m-0 mb-1 text-xs leading-4 font-semibold"
            style={muted}
          >
            {group.label}
          </h4>
          {group.rows.length === 0 ? (
            <p className="m-0 text-[13px] leading-5" style={muted}>
              {group.empty}
            </p>
          ) : (
            <ol className="m-0 grid list-none gap-1 p-0 text-[13px] leading-5">
              {group.rows.map((row, index) => (
                <li
                  key={row.label}
                  className={`grid grid-cols-[minmax(0,1fr)_64px_auto] items-center gap-x-2 @min-[304px]:grid-cols-[minmax(0,1fr)_88px_auto_auto] ${index >= rows ? HIDE_COMPACT : ""}`}
                >
                  <span className="min-w-0 truncate">{row.label}</span>
                  <span aria-hidden="true" className="relative block h-2">
                    <span className="absolute inset-y-[-3px] left-1/2 border-l" />
                    <span
                      className="absolute inset-y-0 rounded-xs"
                      style={{
                        width: `${row.length * 50}%`,
                        background: SHEET_INK.context,
                        ...(row.arrow === "down"
                          ? { right: "50%" }
                          : { left: "50%" }),
                      }}
                    />
                  </span>
                  <span className="inline-flex items-center justify-end gap-0.5 font-medium tabular-nums">
                    <CardArrowIcon arrow={row.arrow} />
                    {row.changeText}
                  </span>
                  <span
                    className={`min-w-14 text-right text-xs ${HIDE_COMPACT}`}
                    style={muted}
                  >
                    {row.placesText}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      ))}
    </div>
  );
}

function Box({ visual, title, compact }: VisualProps<BoxVisual>) {
  // The chart fills the height of its parent, so the parent names one.
  return (
    <div
      className={cn(
        "min-w-0",
        // One box has no group to name: the library writes the value key there.
        "[&_[data-slot=distribution-chart-axis]>text]:hidden",
        // The tick texts run into each other at the compact width; the facts carry the numbers.
        compact && "[&_[data-slot=distribution-chart-axis]_text]:hidden",
      )}
      style={{ height: compact ? 72 : 104 }}
    >
      <DistributionChart
        margin={
          // The last value tick is centred on the plot's end: the right margin holds half of
          // a tick such as "30 min" (DG-554).
          compact ? { left: 8, right: 12, bottom: 4 } : { left: 24, right: 24 }
        }
        kind="box"
        orientation="horizontal"
        data={visual.values.map((value) => ({ value }))}
        valueKey="value"
        referenceLines={visual.limit ? [visual.limit] : undefined}
        valueFormat={visual.format}
        accessibleLabel={title}
        accessibleDescription={visual.alt}
      />
    </div>
  );
}

function Waffle({ visual }: VisualProps<WaffleVisual>) {
  // The squares grow with the width: a short row is held narrow, so five squares are not
  // five times the size of twelve.
  return (
    <div className="min-w-0" style={{ maxWidth: visual.columns * 36 }}>
      <UnitChart
        layout="waffle"
        mark="square"
        palette="accent"
        data={visual.data}
        total={visual.total}
        columns={visual.columns}
        unit={1}
        unitLabel={visual.unitLabel}
        accessibleLabel={visual.alt}
      />
    </div>
  );
}

/** The drawing of a card; the satellites are laid out by the card itself. */
export function CardVisualDrawing(props: VisualProps<CardVisual>) {
  const { visual, ...rest } = props;
  switch (visual.type) {
    case "bullet":
      return <Bullet visual={visual} {...rest} />;
    case "dots":
      return <Dots visual={visual} {...rest} />;
    case "gauge":
      return <GaugeDial visual={visual} {...rest} />;
    case "progress":
      return <ProgressBar visual={visual} {...rest} />;
    case "track":
      return <Track visual={visual} {...rest} />;
    case "days":
      return <Days visual={visual} {...rest} />;
    case "projection":
      return <Projection visual={visual} {...rest} />;
    case "trend":
      return <Trend visual={visual} {...rest} />;
    case "shares":
      return <Shares visual={visual} {...rest} />;
    case "movers":
      return <Movers visual={visual} {...rest} />;
    case "box":
      return <Box visual={visual} {...rest} />;
    case "waffle":
      return <Waffle visual={visual} {...rest} />;
    default:
      return null;
  }
}
