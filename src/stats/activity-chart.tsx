/**
 * DG-217: the Activity tab's 30-day views as a stacked sparkline: one bar per day, people's
 * views under MCP reads, no axes or grid. Drawn with the design system's `BarChart`
 * (`@elabs-ai/components-charts`, which follows reduced motion itself); hovering or stepping
 * through a day reads its numbers. Loaded on demand by `activity-tab.tsx`, so the chart library
 * stays out of the page's first bundle (as the document chart block does).
 */
import { Bar, BarChart, ChartTooltip } from "@elabs-ai/components-charts";
import {
  activitySeries,
  dayLabel,
  STATS_LABELS,
  type ActivityMode,
  type AssetActivityDay,
  type ViewSeriesKey,
} from "./stats-model";

const SERIES_NAMES: Record<ViewSeriesKey, string> = {
  viewsUser: STATS_LABELS.viewsUser,
  viewsMcp: STATS_LABELS.viewsMcp,
};

/** The plot's height: a sparkline, not a chart with axes. */
const PLOT_HEIGHT = 64;

export default function ActivityChart({
  days,
  mode,
  label,
}: {
  days: readonly AssetActivityDay[];
  mode: ActivityMode;
  label: string;
}) {
  const series = activitySeries(mode);
  const data = days.map((day) => ({
    day: dayLabel(day.date),
    viewsUser: day.viewsUser,
    viewsMcp: day.viewsMcp,
  }));
  return (
    <BarChart
      data={data}
      xDataKey="day"
      stacked
      margin={{ top: 4, right: 0, bottom: 0, left: 0 }}
      plotHeight={PLOT_HEIGHT}
      legend={series.length > 1}
      accessibleLabel={label}
    >
      {series.map((key) => (
        <Bar key={key} dataKey={key} name={SERIES_NAMES[key]} />
      ))}
      <ChartTooltip />
    </BarChart>
  );
}
