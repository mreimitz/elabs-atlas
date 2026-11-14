/**
 * DG-217: Administration › Statistics, beside Users (administrators only; the server answers
 * everyone else 404 `not-found`, so hiding the tab is presentation). Platform totals over the
 * last 30 days, views split into people and MCP reads, as a table with "Download CSV" of the
 * daily rows. Read from `GET /api/v1/admin/statistics`, with the Settings loader rule (DG-190).
 */
import { useEffect, useMemo } from "react";
import { DialogSection } from "@elabs-ai/components-ui";
import { createTimedLoader, useTimedLoader } from "../managed/timed-loader";
import { statsClient, type StatsClient } from "./stats-client";
import { downloadCsv } from "./stats-download";
import {
  csvFileName,
  csvText,
  PLATFORM_STATISTICS_CSV,
  STATS_LABELS,
  type PlatformStatistics,
} from "./stats-model";
import {
  CsvButton,
  StatsLoaded,
  StatsTotals,
  type TotalsRow,
} from "./stats-parts";

export const STATISTICS_LABELS = {
  title: "Statistics",
  description:
    "How Atlas is used across the platform in the last 30 days: views by people and reads through MCP clients, active people, comments and revisions. Owners' views of their own drafts are not counted.",
  totals: "Platform totals in the last 30 days",
} as const;

/** The rows Administration › Statistics shows, in order. */
export function platformTotals(statistics: PlatformStatistics): TotalsRow[] {
  const { totals } = statistics;
  return [
    { id: "viewsUser", label: STATS_LABELS.viewsUser, value: totals.viewsUser },
    { id: "viewsMcp", label: STATS_LABELS.viewsMcp, value: totals.viewsMcp },
    {
      id: "uniqueViewers",
      label: STATS_LABELS.uniqueViewers,
      value: totals.uniqueViewers,
    },
    {
      id: "activeUsers",
      label: STATS_LABELS.activeUsers,
      value: totals.activeUsers,
    },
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
    { id: "revisions", label: STATS_LABELS.revisions, value: totals.revisions },
  ];
}

export function StatisticsView({
  statistics,
  onDownload,
}: {
  statistics: PlatformStatistics;
  onDownload: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <StatsTotals
        label={STATISTICS_LABELS.totals}
        rows={platformTotals(statistics)}
        slot="admin-statistics-totals"
      />
      <CsvButton onDownload={onDownload} slot="admin-statistics-csv" />
    </div>
  );
}

/** Administration › Statistics. Radix mounts it only while it is the shown section. */
export function StatisticsTab({
  client = statsClient(),
}: {
  client?: StatsClient;
}) {
  const loader = useMemo(
    () => createTimedLoader((signal) => client.platformStatistics(signal)),
    [client],
  );
  const state = useTimedLoader(loader);
  useEffect(() => {
    void loader.load();
    return () => loader.abort();
  }, [loader]);
  return (
    <DialogSection
      data-settings-section="admin-statistics"
      title={STATISTICS_LABELS.title}
      description={STATISTICS_LABELS.description}
    >
      <StatsLoaded state={state} onRetry={() => void loader.retry()} neutral>
        {(statistics) => (
          <StatisticsView
            statistics={statistics}
            onDownload={() =>
              downloadCsv(
                csvFileName("platform-statistics", statistics.window),
                csvText(PLATFORM_STATISTICS_CSV, statistics.days),
              )
            }
          />
        )}
      </StatsLoaded>
    </DialogSection>
  );
}
