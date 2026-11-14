/**
 * DG-217: Settings › Activity, for everyone: the person's own views (in Atlas and through MCP),
 * the items they viewed, the comments they wrote and resolved and the revisions they saved over
 * the last 30 days, as a totals table with "Download CSV" of the daily rows. Read from
 * `GET /api/v1/me/activity`, with the Settings loader rule (DG-190: 8 seconds, then a neutral
 * "Could not load" with Retry). The retiring local mode has no accounts and so no activity: it
 * says so instead of hiding the tab (`.claude/rules/one-hosted-ui.md`).
 */
import { useEffect, useMemo } from "react";
import { DialogSection, Text } from "@elabs-ai/components-ui";
import { createTimedLoader, useTimedLoader } from "../managed/timed-loader";
import { statsClient, type StatsClient } from "./stats-client";
import { downloadCsv } from "./stats-download";
import {
  csvFileName,
  csvText,
  PERSONAL_ACTIVITY_CSV,
  STATS_LABELS,
  type PersonalActivity,
} from "./stats-model";
import {
  CsvButton,
  StatsLoaded,
  StatsTotals,
  type TotalsRow,
} from "./stats-parts";

export const PERSONAL_ACTIVITY_LABELS = {
  title: "Activity",
  description:
    "What you did in Atlas in the last 30 days: the items you viewed, the comments you wrote and resolved, and the revisions you saved. Views of your own drafts are not counted.",
  totals: "Your activity in the last 30 days",
  local:
    "Activity is counted by the hosted Atlas, for each signed-in person. This local workspace has no accounts, so it keeps no activity.",
} as const;

/** The rows Settings › Activity shows, in order. */
export function personalTotals(activity: PersonalActivity): TotalsRow[] {
  const { totals } = activity;
  return [
    { id: "viewsUser", label: STATS_LABELS.viewsUser, value: totals.viewsUser },
    { id: "viewsMcp", label: STATS_LABELS.viewsMcp, value: totals.viewsMcp },
    {
      id: "assetsViewed",
      label: STATS_LABELS.assetsViewed,
      value: totals.assetsViewed,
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

export function PersonalActivityView({
  activity,
  onDownload,
}: {
  activity: PersonalActivity;
  onDownload: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <StatsTotals
        label={PERSONAL_ACTIVITY_LABELS.totals}
        rows={personalTotals(activity)}
        slot="personal-activity-totals"
      />
      <CsvButton onDownload={onDownload} slot="personal-activity-csv" />
    </div>
  );
}

function PersonalActivityLoaded({ client }: { client: StatsClient }) {
  const loader = useMemo(
    () => createTimedLoader((signal) => client.personalActivity(signal)),
    [client],
  );
  const state = useTimedLoader(loader);
  useEffect(() => {
    void loader.load();
    return () => loader.abort();
  }, [loader]);
  return (
    <StatsLoaded state={state} onRetry={() => void loader.retry()} neutral>
      {(activity) => (
        <PersonalActivityView
          activity={activity}
          onDownload={() =>
            downloadCsv(
              csvFileName("my-activity", activity.window),
              csvText(PERSONAL_ACTIVITY_CSV, activity.days),
            )
          }
        />
      )}
    </StatsLoaded>
  );
}

/** Settings › Activity. Radix mounts it only while it is the shown section. */
export function PersonalActivityTab({
  managed,
  client = statsClient(),
}: {
  /** A managed (version 2) session: the server counts this person's activity. */
  managed: boolean;
  client?: StatsClient;
}) {
  return (
    <DialogSection
      data-settings-section="personal-activity"
      title={PERSONAL_ACTIVITY_LABELS.title}
      description={PERSONAL_ACTIVITY_LABELS.description}
    >
      {managed ? (
        <PersonalActivityLoaded client={client} />
      ) : (
        <Text tone="muted">{PERSONAL_ACTIVITY_LABELS.local}</Text>
      )}
    </DialogSection>
  );
}
