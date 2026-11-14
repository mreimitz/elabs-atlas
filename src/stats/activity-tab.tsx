/**
 * DG-217: the Details panel's Activity tab (`managed/details-panel.tsx`, in the docked panel of
 * an open document and in the Explorer's panel alike). For the last 30 days:
 *
 * - a stacked sparkline of daily views, people's views under MCP reads, with an All / Users /
 *   MCP toggle (MCP shows MCP reads only; `activitySeries`);
 * - totals: views (as the toggle counts them), unique readers, comments and resolved comments
 *   (the comment rows only when the server sends those counts: not to a reader of the
 *   publication alone);
 * - the readers list, only when the server sends one (owners, co-owners and administrators;
 *   everyone else gets no `readers` key, so a Reader never sees names);
 * - "Download CSV" of the daily table, the same rows the chart draws (without the comment and
 *   revision columns when those counts were not sent).
 *
 * Loads while the tab is shown, with the panel's 8-second deadline and Retry (DG-190).
 */
import { lazy, Suspense, useEffect, useId, useMemo, useState } from "react";
import { Text, ToggleGroup, ToggleGroupItem } from "@elabs-ai/components-ui";
import { formatWhen } from "../managed/session";
import { createTimedLoader, useTimedLoader } from "../managed/timed-loader";
import { statsClient, type StatsClient } from "./stats-client";
import { downloadCsv } from "./stats-download";
import {
  ACTIVITY_MODES,
  activitySeries,
  assetActivityCsvColumns,
  csvFileName,
  csvText,
  numberLabel,
  STATS_LABELS,
  viewsIn,
  type ActivityMode,
  type ActivityReader,
  type AssetActivity,
} from "./stats-model";
import {
  CsvButton,
  StatsLoaded,
  StatsTotals,
  type TotalsRow,
} from "./stats-parts";

const ActivityChart = lazy(() => import("./activity-chart"));

/** The tab's words, in one place (`conventions/i18n-strings`). */
export const ACTIVITY_LABELS = {
  tab: "Activity",
  modes: {
    all: "All",
    users: "Users",
    mcp: "MCP",
  } satisfies Record<ActivityMode, string>,
  modeGroup: "Views shown",
  chart: (mode: ActivityMode) =>
    mode === "mcp"
      ? "Reads through MCP per day, last 30 days"
      : mode === "users"
        ? "Views by people per day, last 30 days"
        : "Views per day, last 30 days, people and MCP stacked",
  totals: "Activity in the last 30 days",
  readers: "Readers",
  readersEmpty: "Nobody has read this yet.",
  reader: (reader: ActivityReader) =>
    `${numberLabel(reader.count)} ${reader.count === 1 ? "view" : "views"} · last ${formatWhen(reader.lastViewedAt)}`,
} as const;

/**
 * The totals the tab shows for a mode, in order. The comment rows only when the server sent
 * those counts (a reader of the publication alone gets none): no row, no placeholder.
 */
export function activityTotals(
  activity: AssetActivity,
  mode: ActivityMode,
): TotalsRow[] {
  const { totals } = activity;
  const rows: TotalsRow[] = [
    { id: "views", label: STATS_LABELS.views, value: viewsIn(mode, totals) },
    {
      id: "uniqueViewers",
      label: STATS_LABELS.uniqueViewers,
      value: totals.uniqueViewers,
    },
  ];
  if (
    totals.commentsCreated !== undefined &&
    totals.commentsResolved !== undefined
  )
    rows.push(
      {
        id: "commentsCreated",
        label: STATS_LABELS.commentsCreated,
        value: totals.commentsCreated,
      },
      {
        id: "commentsResolved",
        label: STATS_LABELS.commentsResolved,
        value: totals.commentsResolved,
      },
    );
  return rows;
}

/** The tab's body for one answer; pure, so the Node tests render it. */
export function ActivityView({
  activity,
  mode,
  onMode,
  onDownload,
}: {
  activity: AssetActivity;
  mode: ActivityMode;
  onMode: (mode: ActivityMode) => void;
  onDownload: () => void;
}) {
  const series = activitySeries(mode);
  const readersId = `${useId()}-readers`;
  return (
    <div data-slot="activity-tab" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Text variant="meta" tone="muted">
          {STATS_LABELS.window}
        </Text>
        <ToggleGroup
          type="single"
          size="sm"
          variant="segmented"
          aria-label={ACTIVITY_LABELS.modeGroup}
          value={mode}
          onValueChange={(value) => {
            if (value) onMode(value as ActivityMode);
          }}
        >
          {ACTIVITY_MODES.map((id) => (
            <ToggleGroupItem key={id} value={id} data-activity-mode={id}>
              {ACTIVITY_LABELS.modes[id]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div
        data-slot="activity-sparkline"
        data-mode={mode}
        data-series={series.join(" ")}
        className="min-h-16"
      >
        <Suspense fallback={null}>
          <ActivityChart
            days={activity.days}
            mode={mode}
            label={ACTIVITY_LABELS.chart(mode)}
          />
        </Suspense>
      </div>
      <StatsTotals
        label={ACTIVITY_LABELS.totals}
        rows={activityTotals(activity, mode)}
        slot="activity-totals"
      />
      {activity.readers ? (
        <section
          aria-labelledby={readersId}
          data-slot="activity-readers"
          className="flex flex-col gap-2"
        >
          <h3 id={readersId} className="font-medium">
            {ACTIVITY_LABELS.readers}
          </h3>
          {activity.readers.length === 0 ? (
            <Text tone="muted">{ACTIVITY_LABELS.readersEmpty}</Text>
          ) : (
            <ol className="flex flex-col gap-2">
              {activity.readers.map((reader, index) => (
                <li
                  key={`${reader.name}-${index}`}
                  data-slot="activity-reader"
                  className="flex flex-col gap-0.5"
                >
                  <span className="font-medium [overflow-wrap:anywhere]">
                    {reader.name}
                  </span>
                  <Text variant="meta" tone="muted">
                    {ACTIVITY_LABELS.reader(reader)}
                  </Text>
                </li>
              ))}
            </ol>
          )}
        </section>
      ) : null}
      <CsvButton onDownload={onDownload} slot="activity-csv" />
    </div>
  );
}

/** The Details panel's Activity tab: loads while `open`. */
export function ActivitySection({
  open,
  documentId,
  client = statsClient(),
}: {
  /** The tab is shown: (re)load. */
  open: boolean;
  documentId: string;
  client?: StatsClient;
}) {
  const loader = useMemo(
    () =>
      createTimedLoader((signal) => client.assetActivity(documentId, signal)),
    [client, documentId],
  );
  const state = useTimedLoader(loader);
  const [mode, setMode] = useState<ActivityMode>("all");
  useEffect(() => {
    if (!open) return;
    void loader.load();
    return () => loader.abort();
  }, [open, loader]);
  return (
    <StatsLoaded state={state} onRetry={() => void loader.retry()}>
      {(activity) => (
        <ActivityView
          activity={activity}
          mode={mode}
          onMode={setMode}
          onDownload={() =>
            downloadCsv(
              csvFileName(`activity-${activity.documentId}`, activity.window),
              csvText(assetActivityCsvColumns(activity), activity.days),
            )
          }
        />
      )}
    </StatsLoaded>
  );
}
