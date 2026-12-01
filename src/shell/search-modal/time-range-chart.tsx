/**
 * DG-483 (owner decision 2026-12-01, "Handles below bars"): the search window's timeline. A
 * `BarChart` of the buckets, the bars outside the range dimmed through `selectionStates`, and a
 * `ChartNavigator` strip directly beneath whose two handles are the range's edges (each a
 * keyboard-steppable slider). The strip reports while dragging (`move`) and on release or a key
 * (`commit`). Everything is drawn by the charts package; nothing here is a brush or hand-drawn
 * SVG. Loaded on demand by `time-range-popover.tsx`, so the chart library stays out of the
 * window's first bundle (as the Activity chart does).
 */
import {
  Bar,
  BarChart,
  BarXAxis,
  ChartNavigator,
  ChartTooltip,
} from "@elabs-ai/components-charts";
import { SEARCH_LABELS } from "./labels";
import type { TimelineBucket } from "./model";

export interface TimeWindow {
  start: number;
  end: number;
}

const DATE_UTC = { timeZone: "UTC" } as const;

/** One bar's name: unique across the whole timeline, so the axis can tell the bars apart. */
function barName(
  bucket: TimelineBucket,
  unit: "week" | "month" | "quarter",
): string {
  const date = new Date(bucket.from);
  if (unit === "quarter")
    return `Q${Math.floor(date.getUTCMonth() / 3) + 1} ${date.getUTCFullYear()}`;
  return date.toLocaleDateString("en-GB", {
    ...(unit === "week" ? { day: "numeric" } : {}),
    month: "short",
    year: "numeric",
    ...DATE_UTC,
  });
}

/** The plot's height; the strip adds its own under it. */
const PLOT_HEIGHT = 108;
/** The strip's thickness, tall enough to grab. */
const STRIP_THICKNESS = 24;

export default function TimeRangeChart({
  buckets,
  unit,
  window,
  onWindow,
}: {
  buckets: readonly TimelineBucket[];
  unit: "week" | "month" | "quarter";
  /** The bars the range covers (`end` exclusive). */
  window: TimeWindow;
  /** The strip moved (`move`, while dragging) or settled (`commit`, a release or a key). */
  onWindow: (window: TimeWindow, phase: "move" | "commit") => void;
}) {
  const data = buckets.map((bucket, index) => ({
    name: barName(bucket, unit),
    count: bucket.count,
    index,
  }));
  return (
    <div data-slot="time-range-chart" className="flex flex-col">
      <BarChart
        data={data}
        xDataKey="name"
        margin={{ top: 4, right: 0, bottom: 0, left: 0 }}
        plotHeight={PLOT_HEIGHT}
        accessibleLabel={SEARCH_LABELS.time.chart}
        selectionStates={(_category, _series, datum) =>
          (datum as { index: number } | undefined)?.index !== undefined &&
          (datum as { index: number }).index >= window.start &&
          (datum as { index: number }).index < window.end
            ? "associated"
            : "excluded"
        }
        onDatapointClick={(point) =>
          onWindow({ start: point.index, end: point.index + 1 }, "commit")
        }
      >
        <Bar dataKey="count" name={SEARCH_LABELS.time.series} />
        <BarXAxis />
        <ChartTooltip />
      </BarChart>
      <ChartNavigator
        kind="index"
        extent={[0, buckets.length]}
        window={{ kind: "index", start: window.start, end: window.end }}
        minSpan={1}
        step={1}
        scrollbar="bar"
        thickness={STRIP_THICKNESS}
        aria-label={SEARCH_LABELS.time.strip}
        onWindowChange={(next, meta) => {
          if (next.kind === "index")
            onWindow({ start: next.start, end: next.end }, meta.phase);
        }}
      />
    </div>
  );
}
